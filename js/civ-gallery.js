/* Civ Gallery (v0.2.4). Data: data/gallery/<slug>.js (window.CIV_GALLERY, built by tools/build_gallery.py from
   Watershaper's content/gallery/<id>.json). Enhances the static figure list in section#gallery (the no-JS fallback):
   filter by kind, large-lead-image grid, lightbox (Esc, Left/Right, focus trap, focus returns to the opener, swipe),
   "Artist's reconstruction" tag whose note shows on hover, focus and tap. Text via textContent only.
   Classic script, no fetch, no modules: works on file://. No data -> the build wrote no section and this does nothing. */
(function () {
  'use strict';
  var slug = (location.pathname.split('/').pop() || '').replace(/\.html?$/, '');
  var G = window.CIV_GALLERY && window.CIV_GALLERY[slug];
  var sec = document.getElementById('gallery');
  if (!sec) return;
  if (!G || !G.items || !G.items.length) { sec.hidden = true; sec.classList.add('is-failed'); return; }
  var list = sec.querySelector('.gal-list'), lis = list ? [].slice.call(list.querySelectorAll('.gal-item')) : [];
  if (!lis.length || lis.length !== G.items.length) { sec.classList.add('is-failed'); return; }   // stale page vs data: keep the plain list
  // v0.2.6: the images may be absent (split download: core zip without the gallery part). Probe the first image; if it
  // fails, remove the whole Gallery (panel, button, contents entry) instead of showing broken images.
  var missing = false;
  function drop() {
    missing = true; sec.hidden = true; sec.classList.add('is-missing');
    [].forEach.call(document.querySelectorAll('a[href="#gallery"]'), function (a) { var li = a.closest('li'), x = li && li.closest('nav, .toc, .toc-list') ? li : a; x.hidden = true; x.style.display = 'none'; });
  }
  var probe = new Image(); probe.onerror = drop; probe.src = '../' + G.items[0].src;
  document.addEventListener('DOMContentLoaded', function () { setTimeout(function () { if (missing) drop(); }, 0); });   // the contents list is built after us
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', enhance); else enhance();   // after civ-detail.js has drawn the panels
  function enhance() {
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var LABEL = { all: 'All', city: 'Cities', life: 'Daily life', art: 'Art' };
  function h(tag, attrs, parent, text) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  var tipN = 0, openTip = null;
  function tag(parent, note, photo) {  // the tag (a button when there is a note to reveal); v0.6.1: museum photos say so
    var w = h('span', { 'class': 'gal-tagwrap' }, parent), label = photo ? 'Museum photo' : 'Artist\u2019s reconstruction';
    if (!note) { h('span', { 'class': 'gal-tag' + (photo ? ' gal-tag-photo' : '') }, w, label); return w; }
    var id = 'gal-tip-' + (++tipN);
    var b = h('button', { type: 'button', 'class': 'gal-tag' + (photo ? ' gal-tag-photo' : ''), 'aria-expanded': 'false', 'aria-describedby': id }, w, label);
    h('span', { 'class': 'gal-tip', role: 'tooltip', id: id }, w, note);
    b.addEventListener('click', function (e) {
      e.stopPropagation(); var on = b.getAttribute('aria-expanded') !== 'true';
      if (openTip && openTip !== b) openTip.setAttribute('aria-expanded', 'false');
      b.setAttribute('aria-expanded', on ? 'true' : 'false'); openTip = on ? b : null;
    });
    b.addEventListener('keydown', function (e) { if (e.key === 'Escape' && b.getAttribute('aria-expanded') === 'true') { e.stopPropagation(); b.setAttribute('aria-expanded', 'false'); openTip = null; } });
    return w;
  }
  document.addEventListener('click', function () { if (openTip) { openTip.setAttribute('aria-expanded', 'false'); openTip = null; } });

  // ---- grid: wrap each image in an opener button, swap the static tag for the interactive one
  var broken = [];
  function brk(i) {                                    // one image missing: hide that item; all missing: drop the gallery
    if (broken[i]) return; broken[i] = true; lis[i].hidden = true; lis[i].classList.add('gal-broken');
    if (lis.every(function (l, j) { return broken[j]; })) drop(); else if (typeof filter === 'function' && cur) filter(cur);
  }
  lis.forEach(function (li, i) {
    var it = G.items[i], fig = li.querySelector('.gal-fig'), img = fig && fig.querySelector('img');
    if (!img) return;
    img.addEventListener('error', function () { brk(i); });
    if (img.complete && img.getAttribute('src') && !img.naturalWidth && img.loading !== 'lazy') brk(i);
    var btn = h('button', { type: 'button', 'class': 'gal-open', 'aria-label': 'Open image: ' + (it.title || it.alt) + ' (' + (i + 1) + ' of ' + G.items.length + ')' });
    fig.insertBefore(btn, img); btn.appendChild(img);
    btn.addEventListener('click', function () { open(i, btn); });
    var rec = fig.querySelector('.gal-recon');
    if (rec) { rec.textContent = ''; tag(rec, it.note, it.photo); }
  });
  sec.classList.add('is-enhanced');

  // ---- filter (only the kinds that occur)
  var kinds = ['all'], counts = { all: G.items.length };
  G.items.forEach(function (it) { if (it.kind) { if (!counts[it.kind]) { counts[it.kind] = 0; kinds.push(it.kind); } counts[it.kind]++; } });
  kinds = ['all', 'city', 'life', 'art'].filter(function (k) { return counts[k]; });
  var cur = 'all', status;
  if (kinds.length > 2) {
    var bar = h('div', { 'class': 'gal-filters', role: 'group', 'aria-label': 'Filter the gallery' });
    list.parentNode.insertBefore(bar, list);
    kinds.forEach(function (k) {
      var b = h('button', { type: 'button', 'class': 'gal-filter', 'aria-pressed': k === 'all' ? 'true' : 'false', 'data-kind': k }, bar, LABEL[k]);
      h('span', { 'class': 'gal-count', 'aria-hidden': 'true' }, b, String(counts[k]));
      h('span', { 'class': 'gal-vh' }, b, ' (' + counts[k] + (counts[k] === 1 ? ' image)' : ' images)'));
      b.addEventListener('click', function () { filter(k); });
    });
    status = h('p', { 'class': 'gal-status', role: 'status', 'aria-live': 'polite' }, null);
    list.parentNode.insertBefore(status, list);
  }
  function visible() { return lis.map(function (li, i) { return i; }).filter(function (i) { return !lis[i].hidden; }); }
  function filter(k) {
    cur = k;
    [].forEach.call(sec.querySelectorAll('.gal-filter'), function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-kind') === k ? 'true' : 'false'); });
    lis.forEach(function (li, i) { li.hidden = !!broken[i] || !(k === 'all' || G.items[i].kind === k); li.classList.remove('is-lead'); });
    var v = visible(); if (v.length) lis[v[0]].classList.add('is-lead');
    if (status) status.textContent = 'Showing ' + v.length + ' of ' + G.items.length + ' images' + (k === 'all' ? '' : ': ' + LABEL[k]);
  }
  filter('all'); if (status) status.textContent = '';

  // ---- lightbox (built once, on first open)
  var lbCredit, lb, lbImg, lbMed, lbTitle, lbCap, lbNote, lbCount, lbClose, idx = 0, seq = [], opener = null, outside = [];
  function build() {
    lb = h('div', { 'class': 'gal-lb', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'gal-lb-title', tabindex: '-1', hidden: '' }, document.body);   // tabindex -1: a click on the picture/caption focuses the dialog itself, so Esc and the arrow keys keep working
    var bar = h('div', { 'class': 'gal-lb-bar' }, lb);
    lbCount = h('span', { 'class': 'gal-lb-count', 'aria-live': 'polite' }, bar);
    lbClose = h('button', { type: 'button', 'class': 'gal-lb-btn gal-lb-close', 'aria-label': 'Close gallery (Esc)' }, bar, '\u2715');
    var stage = h('div', { 'class': 'gal-lb-stage' }, lb);
    lbImg = h('img', { alt: '', decoding: 'async' }, stage);
    var lbMiss = h('p', { 'class': 'gal-lb-missing', hidden: '' }, stage, 'This image is not in this download.');
    lbImg.addEventListener('error', function () { lbImg.hidden = true; lbMiss.hidden = false; });
    lbImg.addEventListener('load', function () { lbImg.hidden = false; lbMiss.hidden = true; });
    var prev = h('button', { type: 'button', 'class': 'gal-lb-btn gal-lb-prev', 'aria-label': 'Previous image' }, stage, '\u2039');
    var next = h('button', { type: 'button', 'class': 'gal-lb-btn gal-lb-next', 'aria-label': 'Next image' }, stage, '\u203A');
    var cap = h('div', { 'class': 'gal-lb-cap' }, lb);
    lbMed = h('p', { 'class': 'gal-medium gal-lb-medium' }, cap); lbTitle = h('h2', { id: 'gal-lb-title' }, cap); lbCap = h('p', null, cap); lbNote = h('p', { 'class': 'gal-lb-note' }, cap); lbCredit = h('p', { 'class': 'gal-lb-credit', hidden: '' }, cap);
    lbClose.addEventListener('click', close);
    prev.addEventListener('click', function () { step(-1); }); next.addEventListener('click', function () { step(1); });
    lb.addEventListener('click', function (e) { if (e.target === lb || e.target === stage) close(); });
    lb.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
      else if (e.key === 'Tab') {                      // focus trap
        var f = [].filter.call(lb.querySelectorAll('button, [href], [tabindex]:not([tabindex="-1"])'), function (x) { return !x.disabled && x.getClientRects().length; });
        if (!f.length) return;
        var first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        else if (!lb.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      }
    });
    var x0 = null, y0 = 0;                             // swipe (touch / pen)
    stage.addEventListener('pointerdown', function (e) { if (e.pointerType !== 'mouse') { x0 = e.clientX; y0 = e.clientY; } });
    stage.addEventListener('pointerup', function (e) {
      if (x0 === null) return; var dx = e.clientX - x0, dy = e.clientY - y0; x0 = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
    });
    stage.addEventListener('pointercancel', function () { x0 = null; });
  }
  function show() {
    var i = seq[idx], it = G.items[i];
    lbImg.src = '../' + it.src; lbImg.width = it.w; lbImg.height = it.h; lbImg.alt = it.alt;
    lbMed.textContent = it.medium || ''; lbMed.hidden = !it.medium; lbTitle.textContent = it.title || it.caption; lbCap.textContent = it.title ? it.caption : ''; lbCap.hidden = !lbCap.textContent;
    lbNote.textContent = ''; tag(lbNote, '', it.photo);
    if (it.note) lbNote.appendChild(document.createTextNode(it.note));
    lbCredit.textContent = ''; lbCredit.hidden = !it.photo;
    if (it.photo) {
      lbCredit.appendChild(document.createTextNode('Photo: ' + (it.credit || '') + '. Licence: ' + (it.license || '') + '. '));
      if (/^https:\/\//.test(it.sourceUrl || '')) h('a', { href: it.sourceUrl, rel: 'noopener noreferrer' }, lbCredit, 'Museum record');
    }
    lbCount.textContent = (idx + 1) + ' / ' + seq.length + (it.kind ? ' \u00B7 ' + LABEL[it.kind] : '');
    var pre = new Image(); pre.src = '../' + G.items[seq[(idx + 1) % seq.length]].src;   // warm the next one
  }
  function step(d) { if (seq.length > 1) { idx = (idx + d + seq.length) % seq.length; show(); } }
  function open(i, from) {
    if (!lb) build();
    seq = visible(); idx = Math.max(0, seq.indexOf(i)); opener = from;
    show(); lb.hidden = false; document.documentElement.classList.add('gal-lock');
    outside = [].filter.call(document.body.children, function (el) { return el !== lb && !el.hasAttribute('inert'); });
    outside.forEach(function (el) { el.setAttribute('inert', ''); el.setAttribute('aria-hidden', 'true'); });
    lbClose.focus({ preventScroll: true });
  }
  function close() {
    if (!lb || lb.hidden) return;
    lb.hidden = true; document.documentElement.classList.remove('gal-lock');
    outside.forEach(function (el) { el.removeAttribute('inert'); el.removeAttribute('aria-hidden'); }); outside = [];
    if (opener) opener.focus({ preventScroll: reduce ? true : false });
  }
  }
})();
