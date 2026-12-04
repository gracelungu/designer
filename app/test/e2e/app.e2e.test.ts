// Drives the built Designer UI in Chromium, like a designer would, from first launch
// through the demo project, chat, tokens, canvas, Figma and versions.
// Claude Code is the stand-in at test/fixtures/fake-claude.mjs.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer } from '../../src/server/index';

const APP = join(__dirname, '..', '..');
const STATIC = join(APP, 'dist', 'web');
const SHOTS = process.env.SHOTS;

let browser: Browser;
let page: Page;
let srv: Awaited<ReturnType<typeof startServer>>;
let workspace: string;
const errors: string[] = [];
const shot = async (name: string) => SHOTS && (await page.screenshot({ path: join(SHOTS, `${name}.png`) }));

async function openPage(url: string, init?: () => void) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  if (init) await ctx.addInitScript(init);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${url}#canvas`);
  return p;
}


const toCode = async (p: Page) => { if (!(await p.locator('.side.right.dev').count())) await p.getByRole('switch', { name: 'Code', exact: true }).click(); await p.locator('.side.right.dev').waitFor(); };
const toDesign = async (p: Page) => { if (await p.locator('.side.right.dev').count()) await p.getByRole('switch', { name: 'Code', exact: true }).click(); await p.locator('.side.right:not(.dev)').waitFor(); };
const fileMenu = async (p: Page, label: string | RegExp) => { await p.locator('.file-name').first().click(); await p.locator('.dz-menu-item', { hasText: label }).first().click(); };
const leftTab = (p: Page, name: string) => p.locator('.navbar').getByRole('button', { name, exact: true }).click();

beforeAll(async () => {
  if (!existsSync(join(STATIC, 'index.html'))) throw new Error('Build the UI first: npm run build');
  process.env.DESIGNER_CLAUDE_PATH = join(APP, 'test', 'fixtures', 'fake-claude.mjs');
  workspace = join(realpathSync(mkdtempSync(join(tmpdir(), 'designer-e2e-'))), 'Designer');
  srv = await startServer({ workspace, staticDir: STATIC, demoDir: join(APP, 'demo') });
  browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  page = await openPage(srv.url);
});

afterAll(async () => {
  await browser?.close();
  srv?.close();
});

describe('first open', () => {
  it('opens straight onto the canvas, with import and projects tucked into the file menu', async () => {
    await page.locator('.navbar').waitFor();
    expect(await page.getByRole('heading', { name: 'Welcome to Designer' }).count()).toBe(0);
    expect(await page.locator('.stage-host').count()).toBe(1);
    await shot('01-first-open');
    await page.locator('.file-name').first().click();
    await page.locator('.dz-menu-item', { hasText: 'Import from Figma' }).waitFor();
    await page.keyboard.press('Escape');
    await page.mouse.click(700, 400);
  });

  it('opens a copy of the demo with its components', async () => {
    await fileMenu(page, 'Projects…');
    await page.getByRole('dialog', { name: 'Projects' }).getByRole('button', { name: 'Import repository' }).waitFor();
    await page.getByRole('button', { name: 'Open the demo project' }).click();
    await page.locator('.file-name-text', { hasText: 'Lumen demo' }).waitFor();
    expect(existsSync(join(workspace, 'Lumen demo', 'src', 'tokens.css'))).toBe(true);
    for (const name of ['Badge', 'Button', 'PriceCard']) await page.getByRole('button', { name, exact: true }).waitFor();
    await shot('04-demo-open');
  });

  it('walks through the app from Help, and can be skipped', async () => {
    await page.locator('.nav-logo').first().click();
    await page.locator('.dz-menu-item', { hasText: 'Help and account' }).hover();
    await page.locator('.dz-menu-item', { hasText: 'Getting started tour' }).click();
    const tour = page.getByRole('dialog', { name: 'Getting started' });
    await tour.getByRole('heading', { name: 'Welcome to Designer' }).waitFor();
    await shot('tour-1-welcome');
    await tour.getByRole('button', { name: 'Show me around' }).click();
    await tour.getByRole('heading', { name: 'Your file' }).waitFor();
    await tour.getByRole('button', { name: 'Next' }).click();
    await tour.getByRole('button', { name: 'Next' }).click();
    await tour.getByRole('heading', { name: 'Library' }).waitFor();
    await page.waitForTimeout(800);
    await shot('tour-4-library');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await tour.getByRole('heading', { name: 'Canvas' }).waitFor();
    await page.keyboard.press('ArrowRight');
    await tour.getByRole('heading', { name: 'The dock' }).waitFor();
    await page.waitForTimeout(800);
    await shot('tour-7-dock');
    await tour.getByRole('button', { name: 'Back' }).click();
    await tour.getByRole('heading', { name: 'Canvas' }).waitFor();
    await tour.getByRole('button', { name: 'Skip tour' }).click();
    await tour.waitFor({ state: 'detached' });
    expect(await page.evaluate(() => localStorage.getItem('designer.tour'))).toBe('done');
  });

  it('does not show a welcome screen on the next launch either', async () => {
    const second = await openPage(srv.url);
    await second.locator('.navbar').waitFor();
    expect(await second.getByTestId('onboarding').count()).toBe(0);
    await second.context().close();
  });
});

describe('chat with Claude Code', () => {
  it('lists Claude Code’s commands and MCP servers', async () => {
    await page.getByRole('button', { name: 'Claude', exact: true }).click();
    // The chat began before the demo was opened; a new chat starts in the open project.
    await page.getByRole('button', { name: 'New chat' }).click();
    await page.getByRole('button', { name: 'Claude Code settings' }).click();
    await page.getByText('MCP servers (1)').waitFor();
    await page.getByText('my-skill').first().waitFor();
    await page.getByRole('button', { name: /Back to chat/ }).click();
  });

  it('sends a prompt, asks permission, and shows the edit', async () => {
    const box = page.getByPlaceholder(/Ask Claude to design/);
    await box.fill('goodbye');
    await page.getByRole('button', { name: 'Send' }).click();
    await page.getByText(/Allow Claude to edit hello\.txt\?/i).waitFor();
    await shot('05-permission');
    await page.locator('.perm-actions').getByRole('button', { name: 'Allow' }).click();
    await page.locator('.perm-state', { hasText: 'Allowed' }).waitFor();
    await expect.poll(() => readFileSync(join(workspace, 'Lumen demo', 'hello.txt'), 'utf8')).toBe('goodbye world\n');
  });

  it('shows what Claude changed under Code', async () => {
    await toCode(page);
    await page.locator('.file-change', { hasText: 'hello.txt' }).waitFor();
    await shot('06-changes');
  });

  it('denies an edit when asked to', async () => {
    await page.getByPlaceholder('Reply to Claude…').fill('farewell');
    await page.getByRole('button', { name: 'Send' }).click();
    await page.locator('.perm-actions').getByRole('button', { name: 'Deny' }).click();
    await page.locator('.perm-state', { hasText: 'Denied' }).waitFor();
    expect(readFileSync(join(workspace, 'Lumen demo', 'hello.txt'), 'utf8')).toBe('goodbye world\n');
  });

  it('starts a new chat', async () => {
    await page.getByRole('button', { name: 'New chat' }).click();
    await page.getByPlaceholder(/Ask Claude to design/).waitFor();
  });
});

describe('design tokens', () => {
  it('edits a token and writes it to the stylesheet', async () => {
    await toCode(page);
    await page.locator('.tabs.sub button', { hasText: 'Variables' }).click();
    const row = page.locator('.tok-row', { hasText: '--radius-md' });
    await row.waitFor();
    const input = row.locator('input.tok-input');
    await input.fill('14px');
    await input.press('Enter');
    await expect.poll(() => readFileSync(join(workspace, 'Lumen demo', 'src', 'tokens.css'), 'utf8')).toContain('--radius-md: 14px;');
    await shot('07-tokens');
  });
});

describe('canvas', () => {
  it('draws a rectangle and shows it as a layer, with its code', async () => {
    const stage = page.locator('.stage-host');
    const b = (await stage.boundingBox())!;
    await page.mouse.click(b.x + b.width / 2, b.y + 40);
    await page.keyboard.press('r');
    await page.mouse.move(b.x + 300, b.y + 200);
    await page.mouse.down();
    await page.mouse.move(b.x + 420, b.y + 300, { steps: 6 });
    await page.mouse.up();
    await leftTab(page, 'Layers');
    await expect.poll(() => page.locator('.side.left').innerText()).toMatch(/Rectangle/);
    await toDesign(page);
    await shot('08-rectangle');
    await toCode(page);
    await expect.poll(() => page.locator('.side.right').innerText()).toContain('width: 120px');
    await shot('09-rectangle-code');
  });

  it('saves the canvas into the project', async () => {
    await expect.poll(() => existsSync(join(workspace, 'Lumen demo', '.designer', 'canvas.json')), { timeout: 10000 }).toBe(true);
  });
});

describe('Figma import', () => {
  it('opens and explains how to connect Figma', async () => {
    await fileMenu(page, 'Import from Figma');
    await expect.poll(() => page.locator('.modal').innerText(), { timeout: 15000 }).toMatch(/Figma/);
    await shot('10-figma');
    await page.keyboard.press('Escape');
    if (await page.locator('.modal-back').count()) await page.locator('.modal-back').click({ position: { x: 5, y: 5 } });
  });
});

describe('versions', () => {
  it('saves a version of the demo', async () => {
    await fileMenu(page, 'Save version');
    await page.getByPlaceholder(/Title, e.g./).fill('Rounder cards');
    await page.locator('.modal').getByRole('button', { name: 'Save version' }).click();
    await page.locator('.toast', { hasText: /Saved “Rounder cards”/ }).waitFor();
  });

  it('opens the demo again from Add a project', async () => {
    await fileMenu(page, 'Projects…');
    await page.getByRole('list', { name: 'Recent projects' }).getByText('Lumen demo', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Open the demo project' }).click();
    await page.locator('.import-repo').waitFor({ state: 'detached' });
    await page.locator('.file-name-text', { hasText: 'Lumen demo' }).waitFor();
  });
});

describe('Mac app updates', () => {
  it('shows Restart to update when a new version is downloaded', async () => {
    const p = await openPage(srv.url, () => {
      const w = window as unknown as Record<string, unknown>;
      w.__installs = 0;
      w.designerNative = {
        isElectron: true,
        pickFolder: async () => null,
        openExternal: () => undefined,
        getUpdate: async () => ({ state: 'ready', version: '0.2.0' }),
        onUpdate: () => () => undefined,
        installUpdate: () => (w.__installs = (w.__installs as number) + 1),
      };
    });
    await p.getByTestId('update-pill').filter({ hasText: 'Restart to update' }).click();
    expect(await p.evaluate(() => (window as unknown as { __installs: number }).__installs)).toBe(1);
    await p.context().close();
  });

  it('links to the download for unsigned builds', async () => {
    const p = await openPage(srv.url, () => {
      const w = window as unknown as Record<string, unknown>;
      w.__opened = '';
      w.designerNative = {
        isElectron: true,
        pickFolder: async () => null,
        openExternal: (u: string) => (w.__opened = u),
        getUpdate: async () => ({ state: 'available', version: '0.3.0', url: 'https://github.com/gracelungu/designer/releases/tag/v0.3.0' }),
        onUpdate: () => () => undefined,
      };
    });
    await p.getByTestId('update-pill').filter({ hasText: 'Designer 0.3.0 is out' }).click();
    expect(await p.evaluate(() => (window as unknown as { __opened: string }).__opened)).toContain('/releases/tag/v0.3.0');
    await p.context().close();
  });

  it('shows nothing in the browser version', async () => {
    expect(await page.getByTestId('update-pill').count()).toBe(0);
  });
});

describe('project independent proposal review', () => {
  it('previews and verifies a plain HTTP project before applying a component change', async () => {
    const { Camera } = await import('../../src/server/visual');
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'designer-plain-preview-')));
    const source = join(dir, 'badge.html');
    writeFileSync(source, '<span style="background:red">Badge</span>');
    writeFileSync(join(dir, 'serve.cjs'), `
      const { createServer } = require('node:http');
      const { readFileSync } = require('node:fs');
      createServer((_req, res) => {
        res.setHeader('content-type', 'text/html');
        res.end(readFileSync('badge.html'));
      }).listen(Number(process.env.PORT), '127.0.0.1');
    `);
    writeFileSync(join(dir, 'check.cjs'), `if (!require('node:fs').readFileSync('badge.html', 'utf8').includes('background:blue')) process.exit(1)`);
    const oldEdits = process.env.FAKE_CLAUDE_EDITS;
    const oldSummary = process.env.FAKE_CLAUDE_SUMMARY;
    process.env.FAKE_CLAUDE_EDITS = JSON.stringify([{ file: 'badge.html', old: 'background:red', new: 'background:blue' }]);
    process.env.FAKE_CLAUDE_SUMMARY = 'Badge background updated.\n```designer-review\n' + JSON.stringify({
      preview: { command: 'node serve.cjs' }, routes: ['/badge'], checks: [{ command: 'node check.cjs' }],
    }) + '\n```';
    const bare = await startServer({
      workspace: join(dir, 'Designer'), initialProject: dir, staticDir: STATIC,
      shooter: new Camera(process.env.PW_CHROMIUM ?? chromium.executablePath()),
    });
    let p: Page | undefined;
    try {
      await fetch(`${bare.url}/api/onboarding`, {
        method: 'POST', headers: { 'x-designer-token': bare.token, 'content-type': 'application/json' },
        body: JSON.stringify({ startedWith: 'project' }),
      });
      p = await openPage(bare.url);
      p.setDefaultTimeout(15_000);
      await p.locator('.file-name-text', { hasText: /designer-plain-preview/ }).waitFor();
      // The canvas loads from disk after the project opens; editing before that would be replaced by the load.
      await p.waitForFunction(() => (window as unknown as { __designer: { host: { canSync(): boolean } } }).__designer.host.canSync());
      await p.evaluate(async () => {
        const { host } = (window as unknown as { __designer: { host: import('../../src/web/canvas/host').CanvasHost } }).__designer;
        await host.apply({ kind: 'add-nodes', nodes: [{ type: 'frame', name: 'Badge', fill: '#FF0000', codeLink: { file: 'badge.html' } }] });
        host.editor.store.flush();
        host.editor.store.transact(() => { host.editor.store.selected()[0].radius = 10; });
      });
      await p.getByTestId('sync-bar').click();
      await p.getByLabel('Change scope').selectOption('component');
      await p.getByRole('button', { name: 'Propose code change' }).click();
      await p.getByText('Badge · Component default').waitFor();
      await p.getByRole('button', { name: 'Run preview and checks' }).click();
      await p.getByText('Passed ·', { exact: false }).waitFor();
      await p.getByRole('img', { name: '/badge before' }).waitFor();
      await p.getByRole('img', { name: '/badge after' }).waitFor();
      expect(await p.getByRole('img', { name: '/badge after' }).evaluate((img: HTMLImageElement) => img.decode().then(() => img.naturalWidth))).toBeGreaterThan(0);
      await p.getByRole('button', { name: 'Open visual comparison' }).click();
      const visual = p.getByRole('dialog', { name: 'Visual review' });
      await visual.getByRole('button', { name: 'Highlight' }).click();
      await visual.getByRole('img', { name: '/badge changes highlighted' }).waitFor();
      await visual.getByRole('button', { name: 'Close', exact: true }).click();
      expect(readFileSync(source, 'utf8')).toContain('background:red');
      await p.getByRole('button', { name: 'Apply to checkout' }).click();
      await expect.poll(() => readFileSync(source, 'utf8')).toContain('background:blue');
    } finally {
      if (oldEdits === undefined) delete process.env.FAKE_CLAUDE_EDITS;
      else process.env.FAKE_CLAUDE_EDITS = oldEdits;
      if (oldSummary === undefined) delete process.env.FAKE_CLAUDE_SUMMARY;
      else process.env.FAKE_CLAUDE_SUMMARY = oldSummary;
      await p?.context().close();
      bare.close();
    }
  });
});

describe('without Claude Code', () => {
  it('opens a custom component project and prepares a manual handoff without Claude or Storybook', async () => {
    const saved = process.env.DESIGNER_CLAUDE_PATH;
    const savedPath = process.env.PATH;
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'designer-custom-')));
    mkdirSync(join(dir, 'components', 'Primitives'), { recursive: true });
    writeFileSync(join(dir, 'components', 'Primitives', 'Badge.html'), '<span class="badge">Original badge markup</span>');
    process.env.DESIGNER_CLAUDE_PATH = '/nonexistent/claude';
    process.env.PATH = '/nonexistent';
    const bare = await startServer({ workspace: join(dir, 'Designer'), staticDir: STATIC });
    process.env.DESIGNER_CLAUDE_PATH = saved;
    process.env.PATH = savedPath;
    try {
      const p = await openPage(bare.url, () => {
        Object.defineProperty(window, 'designerNative', { value: {
          isElectron: true,
          pickFolder: async () => window.localStorage.getItem('test-project'),
          openExternal: () => undefined,
        } });
      });
      await p.evaluate((path) => localStorage.setItem('test-project', path), dir);
      // Import repository goes straight to the system folder window (the desktop app's, here).
      await fileMenu(p, 'Import repository…');
      await p.getByRole('button', { name: 'Pick them myself later' }).click();
      await p.getByRole('textbox', { name: 'Search components' }).fill('badge.html');
      await p.getByRole('heading', { name: 'Primitives' }).waitFor();
      expect(await p.getByRole('region', { name: 'Primitives' }).getByText('components/Primitives/Badge.html', { exact: true }).count()).toBe(0);
      await p.getByRole('button', { name: 'Badge', exact: true }).click();
      await p.frameLocator('.dz-live-node iframe').getByText('Original badge markup').waitFor();
      const session = await fetch(`${bare.url}/api/project/setup`, { headers: { 'x-designer-token': bare.token } });
      expect(await session.json()).toBeNull();
      await p.getByRole('button', { name: 'Details for Badge' }).click();
      await p.getByRole('region', { name: 'Primitives' }).getByText('components/Primitives/Badge.html', { exact: true }).waitFor();
      await p.getByRole('button', { name: 'Add empty linked frame' }).click();
      await toCode(p);
      await p.getByText('Design layer linked to source').waitFor();
      await p.evaluate(() => {
        const { store } = (window as unknown as { __designer: { host: { editor: { store: import('../../../editor/src/index.js').Store } } } }).__designer.host.editor;
        store.transact(() => { store.selected()[0].radius = 12; });
      });
      await p.getByRole('button', { name: 'Review design changes' }).click();
      await p.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      await p.getByRole('button', { name: 'Copy changes' }).click();
      await p.getByRole('button', { name: 'Copied' }).waitFor();
      expect(await p.evaluate(() => navigator.clipboard.readText())).toContain('Badge.html');
      expect(await p.getByRole('button', { name: 'Propose code change' }).count()).toBe(0);
      await p.getByRole('button', { name: 'Mark implemented' }).click();
      await p.getByTestId('sync-pending').waitFor({ state: 'detached' });
      await p.getByRole('button', { name: 'Claude', exact: true }).click();
      await p.getByRole('heading', { name: 'Claude Code is not installed' }).waitFor();
      await p.context().close();
    } finally {
      bare.close();
    }
  });
});

describe('page health', () => {
  it('had no uncaught errors', () => {
    expect(errors).toEqual([]);
  });
});

describe('isolated source previews', () => {
  it('puts every component on the canvas, checks they render, and turns one into an editable design', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'designer-render-check-')));
    const project = join(dir, 'project');
    const oldCatalog = process.env.FAKE_CLAUDE_CATALOG;
    process.env.FAKE_CLAUDE_CATALOG = JSON.stringify({ components: [{
      name: 'Metrics', file: 'widgets/metrics.el', exportName: '', framework: 'custom', group: 'Instruments',
      renderer: "import source from './metrics.el?raw'; export function mount(root) { root.innerHTML = '<div style=\"padding:12px;background:rgb(240, 240, 240);border-radius:8px\"><span>' + source + '</span></div>'; }",
    }] });
    mkdirSync(join(project, 'src', 'components'), { recursive: true });
    mkdirSync(join(project, 'widgets'));
    symlinkSync(join(APP, 'node_modules'), join(project, 'node_modules'), 'junction');
    writeFileSync(join(project, 'package.json'), JSON.stringify({ dependencies: { react: '*', 'react-dom': '*' } }));
    writeFileSync(join(project, 'src', 'components', 'Tag.tsx'), "export function Tag({ label = 'New' }: { label?: string }) { return <span style={{ padding: 4, background: 'rgb(8, 92, 81)', color: 'white' }}>{label}</span>; }");
    writeFileSync(join(project, 'src', 'components', 'Broken.tsx'), "export function Broken({ title = 'x' }: { title?: string }) { if (title) throw new Error('Broken needs a ThemeProvider around it. ' + title.repeat(400)); return <b>{title}</b>; }");
    writeFileSync(join(project, 'widgets', 'metrics.el'), 'Weekly visitors');
    const server = await startServer({ workspace: join(dir, 'Designer'), staticDir: STATIC, pickFolder: async () => ({ path: project, available: true }) });
    let p: Page | undefined;
    try {
      p = await openPage(server.url);
      await p.locator('.navbar').waitFor();
      await fileMenu(p, 'Import repository…');
      const dialog = p.getByRole('dialog', { name: 'Import repository' });
      // No Storybook here, so there is nothing to choose: the relay renders everything.
      await dialog.getByText('No Storybook in this repo', { exact: false }).waitFor();
      expect(await dialog.getByRole('button', { name: /Let Claude handle everything/ }).count()).toBe(0);
      // Setup check: one simple component goes on the board in the background, and stays there.
      await dialog.getByRole('status', { name: 'Setup check' }).getByText('Setup works', { exact: false }).waitFor({ timeout: 30000 });
      await dialog.getByRole('status', { name: 'Setup check' }).getByText('Tag', { exact: true }).waitFor();
      if (SHOTS) await p.screenshot({ path: join(SHOTS, 'setup-check.png') });
      await expect.poll(() => p!.locator('.dz-live-node iframe[title="Tag"]').count()).toBe(1);
      await dialog.getByRole('button', { name: /^Put 3 on the canvas$/ }).click({ timeout: 30000 });
      await dialog.getByText('2 of 3', { exact: true }).waitFor({ timeout: 60000 });
      // The one that throws shows a short note, never its long error; the full error goes to Claude.
      const failures = dialog.getByRole('list', { name: 'Components that did not render' });
      await failures.getByText('There’s an error', { exact: true }).waitFor();
      expect(await failures.getByText('ThemeProvider', { exact: false }).count()).toBe(0);
      expect(await p.locator('.dz-live-node iframe[title="Tag"]').count()).toBe(1);
      if (SHOTS) await p.screenshot({ path: join(SHOTS, 'render-check.png') });
      await dialog.getByRole('button', { name: 'Send to Claude' }).click();
      await p.locator('.chat').getByText('Broken needs a ThemeProvider', { exact: false }).first().waitFor();
      await p.locator('.navbar').getByRole('button', { name: 'Layers', exact: true }).click();

      // Right-click a live component: Edit as design makes editable layers from what it rendered.
      await p.frameLocator('iframe[title="Metrics"]').getByText('Weekly visitors').waitFor();
      const box = await p.locator('.dz-live-node', { has: p.locator('iframe[title="Metrics"]') }).boundingBox();
      await p.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
      await p.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2, { button: 'right' });
      await p.locator('.dz-menu-item', { hasText: 'Edit as design' }).click();
      await expect.poll(() => p!.evaluate(() => {
        const { store } = (window as unknown as { __designer: { host: { editor: { store: import('../../../editor/src/index.js').Store } } } }).__designer.host.editor;
        const frame = store.doc.root.map((id: string) => store.get(id)).find((n) => n?.name === 'Metrics (design)');
        if (!frame) return null;
        const texts: string[] = [];
        const walk = (id: string) => { const n = store.get(id); if (!n) return; if (n.type === 'text') texts.push(n.text.content); (n.children ?? []).forEach(walk); };
        walk(frame.id);
        return { linked: frame.codeLink?.file, texts };
      }), { timeout: 15000 }).toEqual({ linked: 'widgets/metrics.el', texts: ['Weekly visitors'] });
      if (SHOTS) await p.screenshot({ path: join(SHOTS, 'edit-as-design.png') });

      // Drag a component from the Library onto the canvas: another one lands where it was dropped.
      await leftTab(p, 'Library');
      const stage = await p.locator('.stage-host').boundingBox();
      await p.getByRole('button', { name: 'Tag', exact: true }).dragTo(p.locator('.stage-host'), { targetPosition: { x: stage!.width / 2, y: stage!.height - 160 } });
      await expect.poll(() => p!.locator('.dz-live-node iframe[title="Tag"]').count(), { timeout: 15000 }).toBe(2);
      if (SHOTS) await p.screenshot({ path: join(SHOTS, 'dropped.png') });

      // Clicking one that breaks: a short note with a button that sends the error to Claude.
      await p.getByRole('button', { name: 'Broken', exact: true }).click();
      const note = p.locator('.toast', { hasText: 'There’s an error with Broken.' });
      await note.waitFor({ timeout: 15000 });
      expect(await note.textContent()).not.toContain('ThemeProvider');
      if (SHOTS) await p.screenshot({ path: join(SHOTS, 'component-error.png') });
      await note.getByRole('button', { name: 'Send to Claude' }).click();
      await note.waitFor({ state: 'detached' });
    } finally {
      if (oldCatalog === undefined) delete process.env.FAKE_CLAUDE_CATALOG;
      else process.env.FAKE_CLAUDE_CATALOG = oldCatalog;
      await p?.context().close();
      server.close();
    }
  });

  it('recommends Storybook when the repo has stories, and lets Claude handle everything instead', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'designer-how-')));
    const project = join(dir, 'project');
    mkdirSync(join(project, 'src'), { recursive: true });
    symlinkSync(join(APP, 'node_modules'), join(project, 'node_modules'), 'junction');
    writeFileSync(join(project, 'package.json'), JSON.stringify({ dependencies: { react: '*', 'react-dom': '*' }, scripts: { storybook: 'storybook dev -p 6006' } }));
    writeFileSync(join(project, 'src', 'Button.tsx'), "export function Button({ label = 'Save' }: { label?: string }) { return <button>{label}</button>; }");
    writeFileSync(join(project, 'src', 'Button.stories.tsx'), "import { Button } from './Button'; export default { title: 'Forms/Button', component: Button }; export const Primary = { args: { label: 'Save' } };");
    const server = await startServer({ workspace: join(dir, 'Designer'), staticDir: STATIC, pickFolder: async () => ({ path: project, available: true }) });
    let p: Page | undefined;
    try {
      p = await openPage(server.url);
      await p.locator('.navbar').waitFor();
      await fileMenu(p, 'Import repository…');
      const dialog = p.getByRole('dialog', { name: 'Import repository' });
      const choices = dialog.getByRole('group', { name: 'How components render' });
      await choices.getByRole('button', { name: /Use Storybook\s*Recommended/ }).waitFor();
      await dialog.getByRole('list', { name: 'Import steps' }).getByText('Storybook or Claude').waitFor();
      if (SHOTS) await p.screenshot({ path: join(SHOTS, 'storybook-or-claude.png') });
      await choices.getByRole('button', { name: /Let Claude handle everything/ }).click();
      await dialog.getByText('Claude is handling everything', { exact: false }).waitFor();
      // Storybook is never started on this path.
      expect((await (await fetch(`${server.url}/api/run`, { headers: { 'x-designer-token': server.token } })).json())).toEqual({ app: null, storybook: null });
      await dialog.getByRole('status', { name: 'Setup check' }).getByText('Setup works', { exact: false }).waitFor({ timeout: 30000 });
    } finally {
      await p?.context().close();
      server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('runs the discovery skill when a folder is selected and mounts the discovered components', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'designer-source-preview-')));
    const project = join(dir, 'project');
    const custom = join(project, 'widgets', 'metrics.el');
    const oldCatalog = process.env.FAKE_CLAUDE_CATALOG;
    const gate = join(dir, 'finish-catalog');
    process.env.FAKE_CLAUDE_CATALOG_GATE = gate;
    process.env.FAKE_CLAUDE_CATALOG = JSON.stringify({ components: [{
      name: 'Metrics', file: 'widgets/metrics.el', exportName: '', framework: 'custom',
      group: 'Instruments',
      renderer: "import source from './metrics.el?raw'; export function mount(root) { root.textContent = source; }",
    }] });
    mkdirSync(join(project, 'src', 'components', 'Forms'), { recursive: true });
    mkdirSync(join(project, 'widgets'));
    symlinkSync(join(APP, 'node_modules'), join(project, 'node_modules'), 'junction');
    writeFileSync(join(project, 'package.json'), JSON.stringify({ dependencies: { react: '*', 'react-dom': '*' } }));
    writeFileSync(join(project, 'tsconfig.json'), JSON.stringify({ compilerOptions: { paths: { '@ui/*': ['./src/*'] } } }));
    writeFileSync(join(project, 'src', 'main.tsx'), "import './theme.css'; throw new Error('The app entry must never run');");
    writeFileSync(join(project, 'src', 'theme.css'), 'button{background-color:rgb(8, 92, 81)}');
    writeFileSync(join(project, 'src', 'label.ts'), "export const prefix = 'Submit';");
    writeFileSync(join(project, 'src', 'components', 'Forms', 'SubmitButton.tsx'),
      "import { useState } from 'react'; import { prefix } from '@ui/label'; export function SubmitButton({ label }: { label: string }) { const [count, setCount] = useState(0); return <button onClick={() => setCount(count + 1)}>{prefix}: {label} {count}</button>; }");
    writeFileSync(custom, 'Content from a custom format');
    // Stands in for the system folder window the server opens: cancelled once, then a folder is chosen.
    const picks: string[] = [];
    const server = await startServer({ workspace: join(dir, 'Designer'), staticDir: STATIC, pickFolder: async () => {
      picks.push('asked');
      return { path: picks.length === 1 ? null : project, available: true };
    } });
    let p: Page | undefined;
    try {
      p = await openPage(server.url);
      await p.locator('.navbar').waitFor();
      await fileMenu(p, 'Import repository…');
      await p.locator('.import-repo').waitFor({ state: 'detached' });
      expect(picks).toHaveLength(1);
      await fileMenu(p, 'Import repository…');
      const dialog = p.getByRole('dialog', { name: 'Import repository' });
      await dialog.getByText('Reading package.json', { exact: true }).waitFor();
      await dialog.locator('.scan-steps [aria-current="step"]').filter({ hasText: 'Prepare component previews' }).waitFor({ timeout: 5000 });
      await dialog.getByRole('button', { name: 'Finish in the background' }).click();
      writeFileSync(gate, '');
      await p.getByRole('button', { name: /2 components.*Relay ready/ }).click();
      await p.getByText('Check the catalog', { exact: true }).waitFor();
      await p.getByRole('heading', { name: 'Forms' }).waitFor();
      await p.getByRole('button', { name: 'SubmitButton', exact: true }).click();
      const iframe = p.locator('.dz-live-node iframe').first();
      const button = p.frameLocator('.dz-live-node iframe').first().getByRole('button', { name: 'Submit: SubmitButton 0' });
      await button.waitFor({ timeout: 10000 });
      expect(await button.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe('rgb(8, 92, 81)');
      expect(await iframe.getAttribute('sandbox')).toBe('allow-scripts');
      await button.evaluate((element: HTMLButtonElement) => element.click());
      await p.frameLocator('.dz-live-node iframe').first().getByRole('button', { name: 'Submit: SubmitButton 1' }).waitFor();
      await p.getByRole('button', { name: 'SubmitButton', exact: true }).click();
      await expect.poll(() => p!.locator('.dz-live-node iframe').count()).toBe(1);

      await p.getByRole('heading', { name: 'Instruments' }).waitFor();
      await p.getByRole('button', { name: 'Metrics', exact: true }).click();
      await p.frameLocator('.dz-live-node iframe').nth(1).getByText('Content from a custom format').waitFor();
      await expect.poll(() => existsSync(join(project, '.designer', 'canvas.json')) && readFileSync(join(project, '.designer', 'canvas.json'), 'utf8').includes('widgets/metrics.el')).toBe(true);
      await p.reload();
      await p.frameLocator('.dz-live-node iframe').nth(1).getByText('Content from a custom format').waitFor();
      expect((await (await fetch(`${server.url}/api/run`, { headers: { 'x-designer-token': server.token } })).json())).toEqual({ app: null, storybook: null });
      process.env.FAKE_CLAUDE_CATALOG_ERROR = 'The selected model is unavailable for project scanning.';
      await p.getByRole('button', { name: 'Rescan', exact: true }).click();
      await p.getByText('Project scan stopped', { exact: true }).waitFor();
      await p.locator('[aria-current="step"]').getByText('The selected model is unavailable for project scanning.').waitFor();
      await p.getByRole('button', { name: 'SubmitButton', exact: true }).waitFor();
      delete process.env.FAKE_CLAUDE_CATALOG_ERROR;
      await p.getByRole('button', { name: 'Rescan', exact: true }).click();
      await p.getByRole('button', { name: /2 components.*Relay ready/ }).waitFor();
      expect(JSON.parse(readFileSync(join(project, '.designer', 'components.json'), 'utf8')).components[0].name).toBe('Metrics');
    } finally {
      delete process.env.FAKE_CLAUDE_CATALOG_ERROR;
      delete process.env.FAKE_CLAUDE_CATALOG_GATE;
      if (oldCatalog === undefined) delete process.env.FAKE_CLAUDE_CATALOG;
      else process.env.FAKE_CLAUDE_CATALOG = oldCatalog;
      await p?.context().close();
      server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
