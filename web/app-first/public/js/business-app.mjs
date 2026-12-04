const android = /Android/i.test(navigator.userAgent);
const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
if (android || ios) {
  const store = document.getElementById(android ? 'androidStore' : 'appleStore');
  const open = document.getElementById('openApp');
  document.getElementById('deviceHint').textContent = 'Opening Teyza. If it is not installed, continue to your app store.';
  let fallback;
  function launch() {
    clearTimeout(fallback);
    fallback = setTimeout(() => { if (!document.hidden) location.replace(store.href); }, 2200);
    location.assign(open.href);
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(fallback); });
  window.addEventListener('pagehide', () => clearTimeout(fallback));
  open.addEventListener('click', event => { event.preventDefault(); launch(); });
  if (!document.hidden) launch();
}
