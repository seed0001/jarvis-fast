// OpenSteward website: the menu on small screens, and the latest version and download size read from GitHub.
(() => {
  const btn = document.querySelector('.menu-btn');
  const nav = document.getElementById('nav');
  btn?.addEventListener('click', () => {
    const open = nav.classList.toggle('open');
    btn.setAttribute('aria-expanded', String(open));
  });

  const set = (sel, text) => document.querySelectorAll(sel).forEach((el) => { el.textContent = text; });
  fetch('https://api.github.com/repos/seed0001/jarvis-fast/releases/latest', { headers: { Accept: 'application/vnd.github+json' } })
    .then((r) => (r.ok ? r.json() : null))
    .then((rel) => {
      if (!rel?.tag_name) return;
      set('[data-version]', rel.tag_name.replace(/^v/, ''));
      const file = (rel.assets ?? []).find((a) => a.name === 'OpenSteward-Setup.exe');
      if (file?.size) set('[data-size]', `${Math.round(file.size / 1048576)} MB`);
    })
    .catch(() => {});
})();
