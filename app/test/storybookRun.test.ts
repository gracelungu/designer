// Import renders components through the repo's Storybook first: the one already running, its own script, then
// Storybook's CLI. These check the commands and that the fallback to the CLI works when the script fails.
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startServer } from '../src/server/index';
import { scriptCommand, storybookCli } from '../src/server/storybookRun';

const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), name)));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

// A stand-in Storybook: serves /index.json and prints its URL the way Storybook does.
const FAKE_SB = `#!/usr/bin/env node
const http = require('node:http');
const s = http.createServer((req, res) => res.writeHead(req.url === '/index.json' ? 200 : 404, { 'content-type': 'application/json' }).end('{"v":5,"entries":{}}'));
s.listen(0, '127.0.0.1', () => console.log('Storybook started\\n  Local: http://127.0.0.1:' + s.address().port + '/'));
process.on('SIGTERM', () => process.exit(0));
`;

describe('Storybook commands', () => {
  it("runs the repo's script with its own package manager, never waiting for input", async () => {
    const cases: [string | undefined, string][] = [
      [undefined, 'npm run storybook -- --ci'],
      ['yarn.lock', 'yarn storybook --ci'],
      ['pnpm-lock.yaml', 'pnpm run storybook --ci'],
    ];
    for (const [lock, command] of cases) {
      const d = temp('designer-sb-cmd-');
      writeFileSync(join(d, 'package.json'), '{}');
      if (lock) writeFileSync(join(d, lock), '');
      expect(await scriptCommand(d, 'storybook')).toBe(command);
    }
  });

  it("falls back to Storybook's own CLI from the repo's dependencies", async () => {
    const d = temp('designer-sb-cli-');
    writeFileSync(join(d, 'package.json'), '{}');
    expect(await storybookCli(d)).toBeUndefined();
    mkdirSync(join(d, 'node_modules', '.bin'), { recursive: true });
    writeFileSync(join(d, 'node_modules', '.bin', 'start-storybook'), '');
    expect(await storybookCli(d, 7001)).toBe(`"${join(d, 'node_modules', '.bin', 'start-storybook')}" --ci --port 7001`);
    writeFileSync(join(d, 'node_modules', '.bin', 'storybook'), '');
    expect(await storybookCli(d, 7001)).toBe(`"${join(d, 'node_modules', '.bin', 'storybook')}" dev --ci --no-open --port 7001`);
  });
});

describe('preparing Storybook on import', () => {
  const setup = async (scripts: Record<string, string>, withCli: boolean) => {
    const dir = temp('designer-sb-plan-');
    const project = join(dir, 'project');
    mkdirSync(join(project, 'src'), { recursive: true });
    writeFileSync(join(project, 'package.json'), JSON.stringify({ scripts }));
    writeFileSync(join(project, 'src', 'Button.tsx'), 'export function Button() { return null; }');
    writeFileSync(join(project, 'src', 'Button.stories.tsx'), "import { Button } from './Button'; export default { component: Button }; export const Primary = {};");
    writeFileSync(join(project, 'sb.cjs'), FAKE_SB);
    if (withCli) {
      mkdirSync(join(project, 'node_modules', '.bin'), { recursive: true });
      writeFileSync(join(project, 'node_modules', '.bin', 'storybook'), FAKE_SB);
      chmodSync(join(project, 'node_modules', '.bin', 'storybook'), 0o755);
    }
    const srv = await startServer({ workspace: join(dir, 'Designer') });
    const call = async (path: string, body?: unknown) => {
      const r = await fetch(`${srv.url}${path}`, { method: body ? 'POST' : 'GET', headers: { 'x-designer-token': srv.token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      if (!r.ok) throw new Error(await r.text());
      return r.json();
    };
    await call('/api/project', { path: project, setup: false });
    return { srv, call };
  };

  it("starts the repo's Storybook with its own script", async () => {
    const { srv, call } = await setup({ storybook: 'node sb.cjs' }, false);
    try {
      const plan = await call('/api/storybook/prepare', {});
      expect(plan).toMatchObject({ state: 'running', how: 'script', command: 'npm run storybook -- --ci', stories: 1 });
      expect(plan.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect(await call('/api/storybook/plan')).toEqual(plan);
    } finally {
      srv.close();
    }
  }, 30000);

  it("uses Storybook's CLI when the repo's script fails", async () => {
    const { srv, call } = await setup({ storybook: 'node -e "process.exit(1)"' }, true);
    try {
      const plan = await call('/api/storybook/prepare', {});
      expect(plan).toMatchObject({ state: 'running', how: 'designer', stories: 1 });
      expect(plan.command).toContain('storybook" dev --ci --no-open --port');
    } finally {
      srv.close();
    }
  }, 30000);

  it('renders through the relay when nothing starts', async () => {
    const { srv, call } = await setup({ storybook: 'node -e "process.exit(1)"' }, false);
    try {
      const plan = await call('/api/storybook/prepare', {});
      expect(plan).toMatchObject({ state: 'failed', stories: 1 });
      expect(plan.detail).toContain('npm run storybook -- --ci');
    } finally {
      srv.close();
    }
  }, 30000);
});
