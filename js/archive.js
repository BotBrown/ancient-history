/* Archive index filters (v0.2.2). Without JS the archive is a plain list of cards; this unhides the
   civilization / type filter form and filters the cards in place (classic script, works on file://). */
(function () {
  'use strict';
  function init() {
    var form = document.querySelector('.arc-filters'); if (!form) return;
    var cards = Array.prototype.slice.call(document.querySelectorAll('.arc-card'));
    var civ = form.elements.civ, type = form.elements.type, count = form.querySelector('.arc-count');
    function apply() {
      var n = 0;
      cards.forEach(function (c) {
        var ok = (!civ.value || c.getAttribute('data-filter-civ') === civ.value) && (!type.value || c.getAttribute('data-filter-type') === type.value);
        c.hidden = !ok; if (ok) n++;
      });
      count.textContent = 'Showing ' + n + ' of ' + cards.length + ' documents';
    }
    form.addEventListener('change', apply);
    form.addEventListener('submit', function (e) { e.preventDefault(); });
    form.hidden = false; apply();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
