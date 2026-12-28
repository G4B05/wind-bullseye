// Loaded before first paint so a saved theme never flashes the wrong colors.
(() => {
  const dark = matchMedia('(prefers-color-scheme: dark)');
  let choice = 'system';
  try { choice = JSON.parse(localStorage.getItem('wb.theme')) || 'system'; } catch { /* storage blocked: follow the system */ }
  const apply = () => {
    const t = choice === 'light' || choice === 'dark' ? choice : dark.matches ? 'dark' : 'light';
    document.documentElement.dataset.theme = t;
    document.querySelector('meta[name=theme-color]').content = t === 'dark' ? '#0e191b' : '#f3f7f7';
  };
  dark.addEventListener('change', apply);
  window.windTheme = { get: () => choice, set: c => { choice = c; apply(); } };
  apply();
})();
