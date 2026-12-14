/* Registers the home-screen app service worker (sw.js at the site root) with a path relative to this script,
   so it works when the site is served from a subfolder such as https://<user>.github.io/<repo>/.
   Loaded on every page by the head block from tools/pwa_head.py. No-op on file:// and in browsers without service workers. */
(function () {
  var me = document.currentScript;
  if (!me || !('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
  var base = new URL('../', me.src);                      // js/pwa.js -> site root
  var standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  if (standalone) document.documentElement.classList.add('is-standalone');
  function reg() {
    navigator.serviceWorker.register(new URL('sw.js', base).href, { scope: base.href }).catch(function (e) {
      if (window.console) console.warn('Service worker not registered:', e && e.message);
    });
  }
  if (document.readyState === 'complete') reg(); else window.addEventListener('load', reg);
})();
