// Builds the Designer website into site/_site with no dependencies: `node site/build.mjs`.
// Pages are HTML fragments in site/src. Each docs page starts with a front-matter comment:
//   <!-- title: Page title | description: One line for search engines and the page intro -->
// The layout, header, docs sidebar, table of contents and previous/next links are added here.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '_site');
const REPO = 'https://github.com/gracelungu/designer';

/** Docs navigation, in reading order. `slug` '' is the docs home. */
export const NAV = [
  { group: 'Start here', pages: [
    { slug: '', label: 'Introduction' },
    { slug: 'install', label: 'Install and first run' },
    { slug: 'concepts', label: 'How Designer works' },
    { slug: 'home', label: 'Home, projects and files' },
  ] },
  { group: 'Design', pages: [
    { slug: 'canvas', label: 'The canvas' },
    { slug: 'components', label: 'Components from code' },
    { slug: 'tokens', label: 'Variables and tokens' },
    { slug: 'import', label: 'Import from Figma' },
  ] },
  { group: 'Build with Claude', pages: [
    { slug: 'claude', label: 'Working with Claude' },
    { slug: 'code-view', label: 'Code view' },
    { slug: 'visual-review', label: 'Visual review' },
  ] },
  { group: 'Team', pages: [
    { slug: 'versions', label: 'Versions and branches' },
    { slug: 'review', label: 'Comments and pull requests' },
  ] },
  { group: 'Trust', pages: [
    { slug: 'privacy', label: 'Privacy' },
    { slug: 'security', label: 'Security' },
    { slug: 'legal', label: 'Independence and legal' },
    { slug: 'organizations', label: 'For organizations' },
  ] },
  { group: 'Project', pages: [
    { slug: 'contributing', label: 'Contributing' },
    { slug: 'faq', label: 'FAQ' },
  ] },
];

const ICON = {
  github: '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>',
  theme: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M10 3v14" /><path d="M10 3a7 7 0 010 14z" fill="currentColor"/></svg>',
  menu: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M3 6h14M3 10h14M3 14h14"/></svg>',
};

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slugify = (s) => s.toLowerCase().replace(/<[^>]+>/g, '').replace(/&[a-z]+;/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function head({ title, description, root, canonical }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:image" content="https://gracelungu.github.io/designer/assets/og.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#111111">
<link rel="canonical" href="https://gracelungu.github.io/designer/${canonical}">
<link rel="icon" href="${root}assets/logo.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap">
<link rel="stylesheet" href="${root}assets/site.css">
<script>try{var t=localStorage.getItem('designer-theme');if(t)document.documentElement.dataset.theme=t}catch(e){}</script>
</head>`;
}

function header(root, current) {
  const link = (href, label, key) => `<a href="${root}${href}"${current === key ? ' aria-current="page"' : ''}>${label}</a>`;
  return `<a class="skip" href="#main">Skip to content</a>
<header class="top" id="top">
  <div class="wrap">
    <a class="brand" href="${root}"><img src="${root}assets/logo.svg" alt="" width="24" height="24">Designer</a>
    <nav class="nav" aria-label="Main">
      ${link('#features', 'Features', 'features')}
      ${link('docs/', 'Docs', 'docs')}
      ${link('docs/privacy/', 'Privacy', 'privacy')}
      ${link('docs/legal/', 'Legal', 'legal')}
      <a href="${REPO}/releases">Releases</a>
    </nav>
    <div class="top-actions">
      <button class="icon-btn" type="button" data-theme-toggle aria-label="Switch light or dark theme">${ICON.theme}</button>
      <a class="icon-btn" href="${REPO}" aria-label="Designer on GitHub">${ICON.github}</a>
      <a class="btn small primary" href="${root}docs/install/">Get Designer</a>
      <button class="icon-btn menu-btn" type="button" data-menu aria-label="Menu" aria-expanded="false">${ICON.menu}</button>
    </div>
  </div>
</header>`;
}

function footer(root) {
  return `<footer>
  <div class="wrap">
    <div class="foot">
      <div>
        <a class="brand" href="${root}"><img src="${root}assets/logo.svg" alt="" width="24" height="24">Designer</a>
        <p style="margin:12px 0 0;max-width:34ch">An open-source design canvas for your real codebase, driven by the Claude Code on your computer.</p>
      </div>
      <div><h4>Product</h4><ul>
        <li><a href="${root}#features">Features</a></li>
        <li><a href="${root}docs/install/">Install</a></li>
        <li><a href="${REPO}/releases">Releases</a></li>
        <li><a href="${root}docs/faq/">FAQ</a></li>
      </ul></div>
      <div><h4>Docs</h4><ul>
        <li><a href="${root}docs/">Introduction</a></li>
        <li><a href="${root}docs/canvas/">The canvas</a></li>
        <li><a href="${root}docs/claude/">Working with Claude</a></li>
        <li><a href="${root}docs/versions/">Versions and branches</a></li>
      </ul></div>
      <div><h4>Trust</h4><ul>
        <li><a href="${root}docs/privacy/">Privacy</a></li>
        <li><a href="${root}docs/security/">Security</a></li>
        <li><a href="${root}docs/legal/">Independence and legal</a></li>
        <li><a href="${REPO}/blob/main/LICENSE">Apache 2.0 licence</a></li>
      </ul></div>
    </div>
    <p class="legal-note">Designer is an independent open-source project, licensed under Apache 2.0. Figma is a trademark of Figma, Inc. Claude and Claude Code are trademarks of Anthropic, PBC. Storybook, GitHub, GitLab and Azure DevOps are trademarks of their respective owners. These names are used only to describe what Designer works with; Designer is not affiliated with, endorsed by, or sponsored by any of these companies.</p>
  </div>
</footer>
<script src="${root}assets/site.js" defer></script>
</body>
</html>`;
}

function parseFront(src) {
  const m = src.match(/^<!--\s*([\s\S]*?)-->\s*/);
  const meta = {};
  if (m) for (const part of m[1].split('|')) {
    const i = part.indexOf(':');
    if (i > 0) meta[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return { meta, body: m ? src.slice(m[0].length) : src };
}

function withIds(body) {
  const toc = [];
  const html = body.replace(/<h([23])(\s[^>]*)?>([\s\S]*?)<\/h\1>/g, (all, level, attrs = '', text) => {
    const idm = attrs.match(/id="([^"]+)"/);
    const id = idm ? idm[1] : slugify(text);
    if (level === '2') toc.push({ id, text: text.replace(/<[^>]+>/g, '') });
    return idm ? all : `<h${level} id="${id}"${attrs}>${text}</h${level}>`;
  });
  return { html, toc };
}

function sidebar(root, slug) {
  return NAV.map((g) => `<h5>${g.group}</h5><ul>${g.pages.map((p) =>
    `<li><a href="${root}docs/${p.slug ? p.slug + '/' : ''}"${p.slug === slug ? ' aria-current="page"' : ''}>${p.label}</a></li>`).join('')}</ul>`).join('');
}

function build() {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(join(here, 'assets'), join(out, 'assets'), { recursive: true });

  // Landing page
  const landing = parseFront(readFileSync(join(here, 'src', 'index.html'), 'utf8'));
  writeFileSync(join(out, 'index.html'),
    `${head({ title: landing.meta.title, description: landing.meta.description, root: '', canonical: '' })}
<body class="home">
${header('', '')}
<main id="main">${landing.body.replace(/\{\{icon:(\w+)\}\}/g, (_, k) => ICON[k])}</main>
${footer('')}`);

  // Docs pages
  const flat = NAV.flatMap((g) => g.pages.map((p) => ({ ...p, group: g.group })));
  flat.forEach((page, i) => {
    const file = join(here, 'src', 'docs', `${page.slug || 'index'}.html`);
    if (!existsSync(file)) throw new Error(`Missing docs page: ${file}`);
    const { meta, body } = parseFront(readFileSync(file, 'utf8'));
    const root = page.slug ? '../../' : '../';
    const { html, toc } = withIds(body.replaceAll('{{root}}', root).replaceAll('{{docs}}', `${root}docs/`));
    const prev = flat[i - 1];
    const next = flat[i + 1];
    const href = (p) => `${root}docs/${p.slug ? p.slug + '/' : ''}`;
    const dir = page.slug ? join(out, 'docs', page.slug) : join(out, 'docs');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'),
      `${head({ title: `${meta.title} · Designer docs`, description: meta.description, root, canonical: `docs/${page.slug ? page.slug + '/' : ''}` })}
<body class="docs-body">
${header(root, page.slug === 'privacy' ? 'privacy' : page.slug === 'legal' ? 'legal' : 'docs')}
<div class="docs" id="docs">
  <aside class="side" aria-label="Docs">${sidebar(root, page.slug)}</aside>
  <article id="main">
    <div class="crumb">${page.group}</div>
    <h1>${meta.title}</h1>
    <p class="intro">${meta.description}</p>
    <button class="btn small docs-toggle" type="button" data-docs-nav>All docs pages</button>
    ${html}
    <nav class="pager" aria-label="Previous and next">
      ${prev ? `<a class="prev" href="${href(prev)}"><small>Previous</small><b>${prev.label}</b></a>` : ''}
      ${next ? `<a class="next" href="${href(next)}"><small>Next</small><b>${next.label}</b></a>` : ''}
    </nav>
    <p style="margin-top:32px;font-size:13px;color:var(--faint)"><a href="${REPO}/edit/main/site/src/docs/${page.slug || 'index'}.html">Edit this page on GitHub</a></p>
  </article>
  <nav class="toc" aria-label="On this page">${toc.length ? `<h5>On this page</h5><ul>${toc.map((t) => `<li><a href="#${t.id}">${t.text}</a></li>`).join('')}</ul>` : ''}</nav>
</div>
${footer(root)}`);
  });

  // 404 page: GitHub Pages serves it for unknown paths, from any depth, so links are absolute.
  writeFileSync(join(out, '404.html'),
    `${head({ title: 'Page not found · Designer', description: 'This page does not exist.', root: '/designer/', canonical: '' })}
<body>
${header('/designer/', '')}
<main id="main" class="hero"><div class="wrap"><h1>Nothing on this canvas.</h1><p class="lede">The page you asked for doesn't exist, or it moved.</p><div class="cta"><a class="btn primary lg" href="/designer/">Go home</a><a class="btn lg" href="/designer/docs/">Read the docs</a></div></div></main>
${footer('/designer/')}`);
  writeFileSync(join(out, '.nojekyll'), '');
  console.log(`Built ${flat.length + 2} pages into ${out}`);
}

build();
