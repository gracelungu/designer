// Small progressive enhancements. Every page works without this script.
(() => {
  const root = document.documentElement;
  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  };

  // Light / dark switch, remembered per browser.
  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => btn.addEventListener('click', () => {
    const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = dark ? 'light' : 'dark';
    store.set('designer-theme', root.dataset.theme);
  }));

  // Mobile menu.
  const top = document.querySelector('.top');
  document.querySelector('[data-menu]')?.addEventListener('click', (e) => {
    const open = top.classList.toggle('open');
    e.currentTarget.setAttribute('aria-expanded', String(open));
  });
  const onScroll = () => top?.classList.toggle('scrolled', scrollY > 8);
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // Docs sidebar on small screens.
  document.querySelector('[data-docs-nav]')?.addEventListener('click', () => document.getElementById('docs')?.classList.toggle('nav-open'));

  // Product tour tabs.
  const tabs = [...document.querySelectorAll('.tour-tabs [role="tab"]')];
  const select = (tab) => {
    tabs.forEach((t) => {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    });
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', (e) => {
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!d) return;
      const next = tabs[(i + d + tabs.length) % tabs.length];
      select(next);
      next.focus();
    });
  });

  // Hero: flip between Before and After of Claude's edit.
  const scene = document.querySelector('[data-scene]');
  if (scene) {
    const seg = [...scene.querySelectorAll('[data-ba]')];
    const set = (after) => {
      scene.classList.toggle('dense', after);
      seg.forEach((s) => s.classList.toggle('on', (s.dataset.ba === 'after') === after));
    };
    seg.forEach((s) => s.addEventListener('click', () => { set(s.dataset.ba === 'after'); clearInterval(timer); }));
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let after = true;
    const timer = reduce ? 0 : setInterval(() => { after = !after; set(after); }, 2600);
  }

  // Docs: highlight the section being read.
  const links = [...document.querySelectorAll('.toc a')];
  if (links.length && 'IntersectionObserver' in window) {
    const map = new Map(links.map((a) => [a.getAttribute('href').slice(1), a]));
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        links.forEach((a) => a.classList.remove('on'));
        map.get(en.target.id)?.classList.add('on');
      });
    }, { rootMargin: '-80px 0px -70% 0px' });
    map.forEach((_, id) => { const el = document.getElementById(id); if (el) io.observe(el); });
  }
})();
