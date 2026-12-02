// The commands Designer tries to start a repo's Storybook with: the repo's own script through its package manager
// first, then Storybook's own CLI from the repo's dependencies with flags Designer needs (no prompts, no browser).
import { access } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { detectPackageManager, runScriptCommand } from './setup.js';

const exists = (p: string) => access(p).then(() => true, () => false);

/** `pnpm run storybook --ci`, `yarn storybook --ci`, `npm run storybook -- --ci`: the script, never waiting for input. */
export async function scriptCommand(cwd: string, script: string) {
  return runScriptCommand((await detectPackageManager(cwd, cwd)).pm, script, ['--ci']);
}

export function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const s = createServer();
    s.once('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => done(port));
    });
  });
}

/** Storybook's CLI installed in the repo, with a free port: `storybook dev` (7 and later) or `start-storybook` (6). */
export async function storybookCli(cwd: string, port?: number): Promise<string | undefined> {
  const { root } = await detectPackageManager(cwd, cwd);
  for (const dir of [...new Set([cwd, root])]) {
    const bin = join(dir, 'node_modules', '.bin');
    const p = port ?? await freePort();
    if (await exists(join(bin, 'storybook'))) return `"${join(bin, 'storybook')}" dev --ci --no-open --port ${p}`;
    if (await exists(join(bin, 'start-storybook'))) return `"${join(bin, 'start-storybook')}" --ci --port ${p}`;
  }
  return undefined;
}
