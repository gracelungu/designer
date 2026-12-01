// The home screen's model: Git hosts give the organizations, repos are projects, design files live in the repo.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDesignFile, designFilePath, homeData, listDesignFiles, parseRemote, renameDesignFile, sketchDoc, trashDesignFile } from '../src/server/home';

const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), name)));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const repo = (root: string, remote?: string) => {
  mkdirSync(root, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
  if (remote) execFileSync('git', ['remote', 'add', 'origin', remote], { cwd: root });
};

describe('parseRemote', () => {
  it('finds the organization on each Git host', () => {
    expect(parseRemote('git@github.com:acme/web-app.git')).toMatchObject({ host: 'github', owner: 'acme', repo: 'web-app' });
    expect(parseRemote('https://github.com/acme/web-app')).toMatchObject({ host: 'github', owner: 'acme', repo: 'web-app' });
    expect(parseRemote('https://contoso@dev.azure.com/contoso/Payments/_git/billing')).toMatchObject({ host: 'azure', owner: 'contoso', repo: 'billing' });
    expect(parseRemote('git@ssh.dev.azure.com:v3/contoso/Payments/billing')).toMatchObject({ host: 'azure', owner: 'contoso', repo: 'billing' });
    expect(parseRemote('https://contoso.visualstudio.com/Payments/_git/billing')).toMatchObject({ host: 'azure', owner: 'contoso', repo: 'billing' });
    expect(parseRemote('git@gitlab.com:team/site.git')).toMatchObject({ host: 'gitlab', owner: 'team', repo: 'site' });
    expect(parseRemote(undefined)).toBeUndefined();
  });
});

describe('design files', () => {
  it('keeps the first canvas as the main file and adds named files beside it', async () => {
    const root = temp('designer-home-');
    const dir = join(root, '.designer');
    mkdirSync(dir);
    writeFileSync(join(dir, 'canvas.json'), JSON.stringify({ version: 1, doc: { nodes: {}, root: [] } }));
    const id = await createDesignFile(dir, 'Checkout v2');
    expect(id).toBe('checkout-v2');
    expect(await createDesignFile(dir, 'Checkout v2')).toBe('checkout-v2-2');
    expect(await createDesignFile(dir, 'canvas')).toBe('canvas-file');
    await renameDesignFile(dir, id, 'Checkout, final');
    const files = await listDesignFiles(root, dir);
    expect(files.map((f) => [f.id, f.name]).sort()).toEqual([['canvas', root.split('/').pop()], ['canvas-file', 'canvas'], ['checkout-v2', 'Checkout, final'], ['checkout-v2-2', 'Checkout v2']].sort());
    expect(() => designFilePath(dir, '../escape')).toThrow();
    const ws = temp('designer-ws-');
    await trashDesignFile(ws, dir, id);
    expect(existsSync(designFilePath(dir, id))).toBe(false);
    await expect(trashDesignFile(ws, dir, 'canvas')).rejects.toThrow();
  });

  it('sketches the first frames for a card', () => {
    const { sketch, pages } = sketchDoc({
      nodes: {
        f: { type: 'frame', x: 100, y: 0, w: 400, h: 300, fills: [{ type: 'solid', color: '#FFFFFF' }], children: ['r'] },
        r: { type: 'rect', x: 120, y: 20, w: 50, h: 50, fills: [{ type: 'solid', color: '#111111' }] },
      },
      root: ['f'],
      pages: [{ id: 'a', name: 'Old' }, { id: 'b', name: 'Other' }],
      pageId: 'a',
      page: { name: 'Screens', background: '#EEEEEE' },
    });
    expect(pages).toEqual(['Screens', 'Other']);
    expect(sketch).toMatchObject({ x: 100, y: 0, w: 400, h: 300, background: '#EEEEEE' });
    expect(sketch.shapes.map((s) => [s.x, s.fill, s.depth])).toEqual([[100, '#FFFFFF', 0], [120, '#111111', 1]]);
  });
});

describe('homeData', () => {
  it('groups the repos on this computer by organization, with drafts apart', async () => {
    const home = temp('designer-home-');
    repo(join(home, 'dev', 'web-app'), 'git@github.com:acme/web-app.git');
    repo(join(home, 'dev', 'design-system'), 'https://github.com/acme/design-system');
    repo(join(home, 'dev', 'billing'), 'https://dev.azure.com/contoso/Pay/_git/billing');
    repo(join(home, 'code', 'sandbox'));
    mkdirSync(join(home, 'dev', 'web-app', '.designer', 'files'), { recursive: true });
    writeFileSync(join(home, 'dev', 'web-app', '.designer', 'files', 'onboarding.json'), JSON.stringify({ version: 1, name: 'Onboarding', doc: null }));
    execFileSync('git', ['add', '.designer/files/onboarding.json'], { cwd: join(home, 'dev', 'web-app') });
    const ws = join(home, 'Designer');
    mkdirSync(join(ws, 'files'), { recursive: true });
    writeFileSync(join(ws, 'files', 'idea.json'), JSON.stringify({ version: 1, name: 'Idea', doc: null }));

    const data = await homeData({ workspace: ws, recent: [], home });
    expect(data.orgs.map((o) => [o.id, o.projects])).toEqual([['github:acme', 2], ['azure:contoso', 1], ['local', 1]]);
    const web = data.projects.find((p) => p.name === 'web-app')!;
    expect(web).toMatchObject({ org: 'github:acme', branch: 'main', remote: 'https://github.com/acme/web-app' });
    expect(web.files).toMatchObject([{ id: 'onboarding', name: 'Onboarding', shared: true }]);
    expect(data.drafts.map((d) => d.name)).toEqual(['Idea']);
    expect(readFileSync(join(ws, 'files', 'idea.json'), 'utf8')).toContain('Idea');
  });
});
