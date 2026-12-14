/* Progressive enhancement only. Without JS the menu is simply always open.
   With JS: collapse the <details> menu on small screens, keep it open on wide screens. */
(function () {
  var nav = document.querySelector('.nav-toggle');
  if (!nav || !window.matchMedia) return;
  var big = window.matchMedia('(min-width: 48em)');
  var short = window.matchMedia('(orientation: landscape) and (max-height: 500px)');   // phone landscape: compact header (css/styles.css)
  var wide = { get matches() { return big.matches && !short.matches; } };
  function sync() { nav.open = wide.matches; }
  sync();
  [big, short].forEach(function (mq) {
    if (mq.addEventListener) mq.addEventListener('change', sync);
    else if (mq.addListener) mq.addListener(sync);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && nav.open && !wide.matches) { nav.open = false; nav.querySelector('summary').focus(); }
  });
  document.addEventListener('click', function (e) {          // compact menus close on an outside click
    if (nav.open && !wide.matches && short.matches && !nav.contains(e.target)) nav.open = false;
  });
})();
