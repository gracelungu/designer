// The pieces behind "Import repository": the component relay saved in the repo, and the Branches list.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listBranches, parsePulls } from '../src/server/branches';
import { ComponentCatalog, readRelay, relayFile } from '../src/server/componentCatalog';
import { git, githubLikeProject } from './fixtures/repo';

const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), name)));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('component relay', () => {
  it('opens a repo from its saved relay without a scan', async () => {
    const project = temp('designer-relay-');
    mkdirSync(join(project, 'src'), { recursive: true });
    writeFileSync(join(project, 'src', 'Card.tsx'), 'export function Card() { return null; }');
    mkdirSync(join(project, '.designer'));
    writeFileSync(relayFile(project), JSON.stringify({ version: 1, updatedAt: '2026-12-01T10:00:00.000Z', components: [
      { name: 'Card', file: 'src/Card.tsx', exportName: 'Card', framework: 'react', group: 'Surfaces', props: [{ name: 'title', optional: false, type: 'string' }], previewProps: { title: 'Hello' } },
      { name: 'Gone', file: 'src/Gone.tsx', exportName: 'Gone', framework: 'react' },
    ] }));
    const catalog = new ComponentCatalog(temp('designer-ws-'));
    expect(await catalog.open(project)).toBe(true);
    const merged = catalog.merge({ path: project, name: 'p', git: { isRepo: false, ahead: 0, behind: 0, changed: [] }, scripts: {}, stories: [], components: [] });
    expect(merged.catalog).toMatchObject({ state: 'ready', relay: true, updatedAt: Date.parse('2026-12-01T10:00:00.000Z') });
    // Entries whose source no longer exists are dropped.
    expect(merged.components.map((c) => [c.name, c.group])).toEqual([['Card', 'Surfaces']]);
  });

  it('is not a relay without a components list', async () => {
    const project = temp('designer-relay-');
    mkdirSync(join(project, '.designer'));
    writeFileSync(relayFile(project), '{"note":"nothing"}');
    expect(await readRelay(project)).toBeUndefined();
    expect(await new ComponentCatalog(temp('designer-ws-')).open(project)).toBe(false);
  });

  it('saves what Claude prepared into the repo', async () => {
    const project = temp('designer-relay-');
    mkdirSync(join(project, 'src'));
    writeFileSync(join(project, 'src', 'Tag.tsx'), 'export const Tag = () => null;');
    const fake = join(temp('designer-claude-'), 'claude.mjs');
    writeFileSync(fake, readFileSync(join(__dirname, 'fixtures', 'fake-claude.mjs')));
    chmodSync(fake, 0o755);
    const old = process.env.FAKE_CLAUDE_CATALOG;
    process.env.FAKE_CLAUDE_CATALOG = JSON.stringify({ components: [{ name: 'Tag', file: 'src/Tag.tsx', exportName: 'Tag', framework: 'react' }] });
    try {
      const catalog = new ComponentCatalog(temp('designer-ws-'));
      await catalog.open(project);
      const info = { path: project, name: 'p', git: { isRepo: false, ahead: 0, behind: 0, changed: [] }, scripts: {}, stories: [], components: [] };
      const states: string[] = [];
      await catalog.scan(info, fake, undefined, (s) => states.push(s.state));
      expect(states.at(-1)).toBe('ready');
      const saved = JSON.parse(readFileSync(relayFile(project), 'utf8'));
      expect(saved.version).toBe(1);
      expect(saved.components.map((c: { name: string }) => c.name)).toEqual(['Tag']);
      expect(catalog.merge(info).catalog?.relay).toBe(true);
    } finally {
      if (old === undefined) delete process.env.FAKE_CLAUDE_CATALOG;
      else process.env.FAKE_CLAUDE_CATALOG = old;
    }
  });
});

describe('branches', () => {
  it('reads the newest pull request per branch from gh', () => {
    const pulls = parsePulls(JSON.stringify([
      { number: 9, title: 'Newer', url: 'u9', state: 'OPEN', isDraft: true, headRefName: 'design/cards' },
      { number: 3, title: 'Older', url: 'u3', state: 'CLOSED', isDraft: false, headRefName: 'design/cards' },
      { number: 4, title: 'Done', url: 'u4', state: 'MERGED', isDraft: false, headRefName: 'fix' },
    ]));
    expect(pulls.get('design/cards')).toEqual({ number: 9, title: 'Newer', url: 'u9', state: 'draft' });
    expect(pulls.get('fix')?.state).toBe('merged');
    expect(parsePulls('not json').size).toBe(0);
  });

  it('lists local and team branches against main, with pull requests', async () => {
    const { root, dir } = githubLikeProject();
    dirs.push(root);
    git(dir, 'switch', '-q', '-c', 'design/cards');
    writeFileSync(join(dir, 'src', 'Card.css'), '.card{}\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'Denser cards');
    git(dir, 'push', '-q', '-u', 'origin', 'design/cards');
    git(dir, 'switch', '-q', 'main');
    git(dir, 'switch', '-q', '-c', 'local-only');
    git(dir, 'switch', '-q', 'main');
    writeFileSync(join(dir, 'src', 'Button.css'), '.btn { color: blue; }\n');
    const gh = join(root, 'gh-list');
    writeFileSync(gh, `#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify([{ number: 12, title: 'Denser cards', url: 'https://github.com/acme/site/pull/12', state: 'OPEN', isDraft: false, headRefName: 'design/cards' }]));\n`);
    chmodSync(gh, 0o755);
    const list = await listBranches(dir, { gh });
    expect(list).toMatchObject({ current: 'main', base: 'main', changed: 1, pullRequests: { available: true } });
    expect(list.branches[0]).toMatchObject({ name: 'main', current: true, local: true, remote: true });
    const cards = list.branches.find((b) => b.name === 'design/cards');
    expect(cards).toMatchObject({ local: true, remote: true, ahead: 1, behind: 0, title: 'Denser cards', pr: { number: 12, state: 'open' } });
    expect(list.branches.find((b) => b.name === 'local-only')).toMatchObject({ local: true, remote: false, ahead: 0 });

    const broken = await listBranches(dir, { gh: join(root, 'missing-gh') });
    expect(broken.pullRequests.available).toBe(false);
  });
});
