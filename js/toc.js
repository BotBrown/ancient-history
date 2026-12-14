/* Page table of contents (v0.2.2). Classic script (works on file://), runs after the page's other deferred scripts.
   <nav class="toc" data-toc="civ|static">:
     civ    - rebuilt from the RENDERED civ page (panels are drawn by js/civ-detail.js etc.), in page order, listing
              only panels that exist; the build-time static list is the no-JS fallback.
     static - the list is already complete (archive reading pages); only enhanced.
   Enhancement: current section highlighted while scrolling (IntersectionObserver; aria-current="true" + accent bar
   + bold), smooth scroll (instant under reduced motion), focus moves to the target heading, the URL hash updates;
   below 64em the list is a collapsed "Contents" disclosure that closes after a choice. */
(function () {
  'use strict';
  var nav = document.querySelector('nav.toc[data-toc]');
  if (!nav) return;
  var details = nav.querySelector('.toc-details'), list = nav.querySelector('.toc-list');
  var mqDesk = window.matchMedia ? window.matchMedia('(min-width: 64em)') : { matches: true, addListener: function () {} };
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // stable short ids for the civ panels (the panels keep their own ids; these are extra anchors)
  var ALIAS = { 'panel-who': 'overview-who', 'panel-ages': 'eras', 'panel-resources': 'resources', 'panel-progression': 'how-things-changed',
    'panel-milestones': 'milestones', 'story': 'deep-history', 'panel-stories': 'stories', 'panel-daily': 'daily-life',
    'panel-figures': 'key-figures', 'panel-sites': 'sites', 'panel-routes': 'trade-routes', 'panel-disputes': 'debates',
    'panel-quotes': 'quotes', 'panel-legacy': 'legacy', 'documentaries': 'documentaries', 'sources': 'sources', 'dating': 'dating' };

  function txt(el) {                 // heading text without badges / anchor glyphs
    if (!el) return '';
    var c = el.cloneNode(true); Array.prototype.forEach.call(c.querySelectorAll('.civ-badge, .arc-anchor, .toc-tag, [aria-hidden="true"]'), function (x) { x.remove(); });
    return c.textContent.replace(/\s+/g, ' ').trim();
  }
  function shown(el) { return el && !el.hidden && !el.closest('[hidden]') && el.getClientRects().length > 0; }
  function anchorFor(sec) {          // returns the id to link to (creates an alias anchor once)
    var want = ALIAS[sec.id];
    if (!want || want === sec.id) return sec.id;
    var a = document.getElementById(want);
    if (!a) { a = document.createElement('span'); a.id = want; a.className = 'toc-anchor'; a.setAttribute('aria-hidden', 'true'); sec.parentNode.insertBefore(a, sec); }
    a._tocTarget = sec;
    return want;
  }
  function item(parent, href, label, tag) {
    var li = document.createElement('li'), a = document.createElement('a');
    a.href = href; a.appendChild(document.createTextNode(label));
    if (tag) { var t = document.createElement('span'); t.className = 'toc-tag'; t.textContent = tag; a.appendChild(t); }
    li.appendChild(a); parent.appendChild(li); return li;
  }
  function sub(li) { var ol = document.createElement('ol'); ol.className = 'toc-sub'; li.appendChild(ol); return ol; }

  function buildCiv() {
    var art = document.querySelector('article.article'); if (!art) return;
    var ol = document.createElement('ol'); ol.className = 'toc-list';
    var hero = art.querySelector('.civ-hero');
    if (hero) { if (!hero.id) hero.id = 'overview'; item(ol, '#' + hero.id, 'Overview'); }
    var music = art.querySelector('.civ-music');
    if (shown(music)) { if (!music.id) music.id = 'music'; item(ol, '#music', 'Music'); }
    var secs = art.querySelectorAll('section.civ-panel, article.article > section.sources');
    Array.prototype.forEach.call(secs, function (sec) {
      if (!shown(sec) || (sec.parentElement && sec.parentElement.closest('section.civ-panel'))) return;
      if (!sec.id && sec.classList.contains('civ-dating')) sec.id = 'dating';
      if (!sec.id) return;
      var h = sec.querySelector('h2'); if (!h) return;
      var li = item(ol, '#' + anchorFor(sec), txt(h));
      if (sec.id === 'story') {            // deep-history write-up: its sections as nested items
        var s = sec.querySelectorAll('.civ-deep-sec[id]');
        if (s.length) { var o = sub(li); Array.prototype.forEach.call(s, function (x) { var hh = x.querySelector('h3'); if (shown(x) && hh) item(o, '#' + x.id, txt(hh)); }); }
      }
      if (sec.id === 'panel-stories') {    // each story; imagined scenes tagged
        var st = sec.querySelectorAll('.civ-story[id]');
        if (st.length) { var o2 = sub(li); Array.prototype.forEach.call(st, function (x) {
          var hh = x.querySelector('h3'); if (shown(x) && hh) item(o2, '#' + x.id, txt(hh), x.classList.contains('is-reconstruction') ? 'reconstruction' : '');
        }); }
      }
    });
    var arch = nav.getAttribute('data-archive-href');
    if (arch) { var li = item(ol, arch, 'Full dossier in the Archive'); li.firstChild.classList.add('toc-archive'); }
    list.parentNode.replaceChild(ol, list); list = ol;
  }

  function targetOf(a) {
    var href = a.getAttribute('href'); if (!href || href.charAt(0) !== '#') return null;
    var el = document.getElementById(decodeURIComponent(href.slice(1)));
    return el && (el._tocTarget || el);
  }
  function headingOf(t) { return t.matches('h1,h2,h3,h4') ? t : (t.querySelector('h1,h2,h3,h4') || t); }
  function go(a, push) {
    var t = targetOf(a); if (!t) return false;
    var anchor = document.getElementById(decodeURIComponent(a.getAttribute('href').slice(1)));
    (anchor && anchor.classList.contains('toc-anchor') ? anchor : t).scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    var h = headingOf(t); if (!h.hasAttribute('tabindex')) h.setAttribute('tabindex', '-1');
    try { h.focus({ preventScroll: true }); } catch (e) { h.focus(); }
    if (/^story-/.test(t.id)) { t.classList.remove('is-target'); void t.offsetWidth; t.classList.add('is-target'); }
    if (push && history.pushState) history.pushState(null, '', a.getAttribute('href'));
    chosen = a; setActive(a);   // the chosen item stays current while its target is in view (short last panels)
    return true;
  }

  var links = [], current = null, chosen = null;
  function setActive(a) {
    if (a === current) return;
    links.forEach(function (l) { l.removeAttribute('aria-current'); var p = l.parentNode.parentNode.closest('li'); if (p) p.classList.remove('is-current-parent'); });
    current = a;
    if (!a) return;
    a.setAttribute('aria-current', 'true');
    var p = a.parentNode.parentNode.closest('li'); if (p && nav.contains(p)) p.classList.add('is-current-parent');
    if (mqDesk.matches) {                   // keep the active link visible inside the sticky column
      var r = a.getBoundingClientRect(), n = nav.getBoundingClientRect();
      if (r.top < n.top || r.bottom > n.bottom) nav.scrollTop += r.top - n.top - n.height / 3;
    }
  }

  function enhance() {
    links = Array.prototype.slice.call(nav.querySelectorAll('a[href^="#"]')).filter(targetOf);
    nav.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a'); if (!a || !nav.contains(a)) return;
      if (!mqDesk.matches && details) details.open = false;   // mobile: close after a choice (before measuring the scroll target)
      if (a.getAttribute('href').charAt(0) === '#' && go(a, true)) e.preventDefault();
    });
    // desktop: always open, summary is a label; mobile: collapsed until asked
    var sum = details && details.querySelector('summary');
    function layout() { if (details) details.open = !!mqDesk.matches; }
    layout(); (mqDesk.addEventListener ? mqDesk.addEventListener('change', layout) : mqDesk.addListener(layout));
    if (sum) sum.addEventListener('click', function (e) { if (mqDesk.matches) e.preventDefault(); });
    nav.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !mqDesk.matches && details && details.open) { details.open = false; sum && sum.focus(); } });

    // scroll spy: the current item is the last one (in page order) whose target has reached the top band
    var targets = links.map(function (a) { return { a: a, t: targetOf(a) }; });
    function spy(settled) {
      // a clicked item stays current through its (smooth) scroll and while its target is in view; user scrolling clears it
      if (chosen) { var cr = targetOf(chosen).getBoundingClientRect(); if (!settled || (cr.top < window.innerHeight && cr.bottom > 0)) { setActive(chosen); return; } chosen = null; }
      var y = window.innerHeight * 0.28, best = null;
      // at the very bottom the last short sections can never reach the band: take the last one in view
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) y = window.innerHeight * 0.9;
      for (var i = 0; i < targets.length; i++) { var r = targets[i].t.getBoundingClientRect(); if (r.top <= y && r.bottom > 0) best = targets[i].a; }
      if (!best && targets.length && targets[0].t.getBoundingClientRect().top > y) best = null;
      setActive(best || current);
    }
    if ('IntersectionObserver' in window) {
      var pending = false, io = new IntersectionObserver(function () { if (!pending) { pending = true; requestAnimationFrame(function () { pending = false; spy(); }); } },
        { rootMargin: '0px 0px -70% 0px', threshold: [0, 1] });
      targets.forEach(function (x) { io.observe(x.t); });
      // long sections cross the band without an intersection change: one cheap check on scroll end too
      var tm; window.addEventListener('scroll', function () { clearTimeout(tm); tm = setTimeout(function () { spy(true); }, 120); }, { passive: true });
    }
    ['wheel', 'touchmove'].forEach(function (ev) { window.addEventListener(ev, function () { chosen = null; }, { passive: true }); });
    window.addEventListener('keydown', function (e) { if (!nav.contains(e.target) && /^(Arrow|Page|Home|End| )/.test(e.key)) chosen = null; });
    spy();
    // arriving with #alias (e.g. #resources) on a civ page: the alias did not exist when the browser jumped
    var h = decodeURIComponent(location.hash.slice(1)), el = h && document.getElementById(h);
    if (el && el.classList.contains('toc-anchor')) el.scrollIntoView({ behavior: 'auto', block: 'start' });
  }

  function init() { if (nav.getAttribute('data-toc') === 'civ') buildCiv(); nav.hidden = false; enhance(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
