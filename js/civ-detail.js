/* Civilization detail page renderer. Reads window.CIV_DETAIL[slug] (data/civ-detail/<slug>.js, a classic
   script so it works on file://) and renders panels into #civ-panels. Panels with no data are not rendered.
   No dependencies. The static page (summary, dating notes, sources) works without JavaScript. */
(function () {
  'use strict';
  var root = document.getElementById('civ'), host = document.getElementById('civ-panels');
  if (!root || !host) return;
  var slug = root.getAttribute('data-civ'), D = window.CIV_DETAIL && window.CIV_DETAIL[slug];
  if (!D) return;

  function h(tag, attrs, parent, text) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) if (attrs[k] != null && attrs[k] !== false) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function yr(y) { return y == null ? '' : (y < 0 ? (-y) + ' BCE' : (y || 1) + ' CE'); }
  function paras(text, parent) { String(text || '').split(/\n\n+/).forEach(function (p) { if (p.trim()) h('p', null, parent, p.trim()); }); }
  function arr(x) { return Array.isArray(x) ? x : []; }
  // "Evidence: ..." sentences (and "(evidence: ...)" asides) say which era the evidence comes from. Keep the
  // text exactly as written; only wrap it in a span so it can be styled subtly.
  function evText(tag, attrs, parent, text) {
    var e = h(tag, attrs, parent), t = String(text || ''), re = /(\(evidence:[^)]*\)|Evidence:[\s\S]*?(?:\.(?=\s+[A-Z(])|$))/g, last = 0, mm;
    while ((mm = re.exec(t))) {
      if (mm.index > last) e.appendChild(document.createTextNode(t.slice(last, mm.index)));
      h('span', { 'class': 'civ-evidence' }, e, mm[0]); last = mm.index + mm[0].length;
      if (!mm[0].length) re.lastIndex++;
    }
    if (last < t.length) e.appendChild(document.createTextNode(t.slice(last)));
    return e;
  }
  // long-form Deep history (data/deep-history/<slug>.js, from content/deep-history/<slug>.md); optional
  var DEEP = window.CIV_DEEP && window.CIV_DEEP[slug];
  var sources = arr(D.sources), srcIdx = {};
  // The shortlist and the detail list can name the same work twice under two ids (same URL, one title a prefix of the
  // other). Show it once (the richer entry, in the position of the first), number it once, and keep every id as a link
  // target (the extra ids become empty anchors inside the one <li>), so no existing #src-... link or citation breaks.
  var srcShown = [];
  (function () {
    var norm = function (x) { return String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); },
        rich = function (s) { return (s.tag ? 2 : 0) + (s.note ? 1 : 0); }, byUrl = {};
    sources.forEach(function (s) {
      var n = norm(s.title), group = s.url ? (byUrl[s.url] = byUrl[s.url] || []) : null, hit = null;
      if (group) group.forEach(function (g) { var m = norm(g.s.title); if (!hit && m && n && (m.indexOf(n) === 0 || n.indexOf(m) === 0)) hit = g; });
      if (hit) { hit.ids.push(s.id); if (rich(s) > rich(hit.s)) hit.s = s; return; }
      var g = { s: s, ids: [s.id] }; srcShown.push(g); if (group) group.push(g);
    });
    srcShown.forEach(function (g, i) { g.ids.forEach(function (id) { srcIdx[id] = i + 1; }); });
  })();
  function refs(ids, parent) {
    ids = arr(ids).filter(function (id) { return srcIdx[id]; });
    if (!ids.length) return;
    var sup = h('sup', { 'class': 'civ-refs' }, parent);
    ids.forEach(function (id) { h('a', { href: '#' + id, 'aria-label': 'Source ' + srcIdx[id] }, sup, '[' + srcIdx[id] + ']'); });
  }
  var uid = 0;
  function panel(key, title, cls, idOverride) {
    var id = idOverride || 'panel-' + key, sec = h('section', { 'class': 'civ-panel ' + (cls || ''), id: id, 'aria-labelledby': id + '-h' }, host);
    h('h2', { id: id + '-h' }, sec, title); return sec;
  }
  var eras = arr(D.eras), eraById = {};
  eras.forEach(function (e) { eraById[e.id] = e; });
  var res = arr(D.resources), resById = {};
  res.forEach(function (r) { resById[r.id] = r; });
  var state = { era: null, role: 'all', cat: 'all' };

  if (D.placeholder) {
    var n = h('p', { 'class': 'civ-placeholder-note', role: 'note' }, host,
      'Placeholder layout: [bracketed] text and items marked "placeholder" are stand-ins, not facts. Years on placeholder milestones and ages are fake. Real content comes from the Researcher.');
  }
  // hero extras
  var tag = document.querySelector('[data-render="tagline"]');
  if (D.tagline && tag) { tag.textContent = D.tagline; tag.hidden = false; }
  if (D.signatureResource && resById[D.signatureResource]) {
    var sr = resById[D.signatureResource], heroAct = document.querySelector('.civ-actions');
    var chip = h('span', { 'class': 'civ-chip cat-' + sr.category }, null, 'Signature resource: ' + sr.name);
    heroAct.insertBefore(chip, heroAct.firstChild);
  }

  // who were they + misconception
  if (D.whoWereThey || D.misconception) {
    var w = panel('who', 'Who were they?');
    paras(D.whoWereThey, w);
    if (D.misconception && (D.misconception.claim || D.misconception.reality)) {
      var m = h('div', { 'class': 'civ-myth' }, w);
      var mc = h('p', null, m, 'Myth: '); h('span', { 'class': 'civ-myth-claim' }, mc, D.misconception.claim || '');
      h('p', { 'class': 'civ-myth-reality' }, m, 'Reality: ' + (D.misconception.reality || ''));
    }
  }

  // era strip (Ages) + progression
  var eraBtns = [], slider, progOut;
  if (eras.length) {
    var es = panel('ages', 'Ages');
    h('p', { 'class': 'civ-hint' }, es, 'Choose an age to see what changed in it.');
    var strip = h('div', { 'class': 'civ-era-strip', role: 'group', 'aria-label': 'Ages' }, es);
    var all = h('button', { type: 'button', 'class': 'civ-era civ-era-all', 'aria-pressed': 'true' }, strip, 'All ages');
    all.addEventListener('click', function () { setEra(null); });
    eraBtns.push(all);
    var span = Math.max(1, eras[eras.length - 1].end - eras[0].start);
    eras.forEach(function (e, i) {
      var b = h('button', { type: 'button', 'class': 'civ-era' + (e.placeholder ? ' is-placeholder' : ''), 'aria-pressed': 'false' }, strip);
      b.style.flexGrow = String(Math.max(1, Math.round((e.end - e.start) / span * 10)));
      h('span', { 'class': 'civ-era-name' }, b, e.name);
      h('span', { 'class': 'civ-era-years' }, b, yr(e.start) + ' – ' + yr(e.end) + (e.placeholder ? ' (placeholder)' : ''));
      b.addEventListener('click', function () { setEra(i); });
      eraBtns.push(b);
    });
  }
  // resource grid
  var grid, cards = [];
  if (res.length) {
    var rp = panel('resources', 'Resources');
    var f = h('div', { 'class': 'civ-filters' }, rp);
    var roleG = h('div', { 'class': 'civ-filter-group', role: 'group', 'aria-label': 'Filter by role' }, f);
    ['all', 'farmed', 'made', 'sold', 'bought'].forEach(function (r) {
      var b = h('button', { type: 'button', 'class': 'civ-filter role-' + r, 'aria-pressed': r === 'all' ? 'true' : 'false' }, roleG, r === 'all' ? 'All roles' : r);
      b.addEventListener('click', function () { state.role = r; Array.prototype.forEach.call(roleG.children, function (x) { x.setAttribute('aria-pressed', String(x === b)); }); update(); });
    });
    var cats = []; res.forEach(function (r) { if (cats.indexOf(r.category) < 0) cats.push(r.category); });
    var lab = h('label', { 'class': 'civ-filter-cat' }, f, 'Category ');
    var sel = h('select', null, lab); h('option', { value: 'all' }, sel, 'All');
    cats.forEach(function (c) { h('option', { value: c }, sel, c); });
    sel.addEventListener('change', function () { state.cat = sel.value; update(); });
    var count = h('p', { 'class': 'civ-hint', 'aria-live': 'polite' }, rp);
    grid = h('ul', { 'class': 'civ-res-grid', role: 'list' }, rp);
    res.forEach(function (r) {
      var li = h('li', { 'class': 'civ-res cat-' + r.category + (r.placeholder ? ' is-placeholder' : '') }, grid);
      var top = h('div', { 'class': 'civ-res-top' }, li);
      if (window.ResIcons) { var ic = h('span', { 'class': 'civ-res-icon', 'aria-hidden': 'true' }, top); ic.appendChild(window.ResIcons.svg(r.icon, r.category)); }   // keyword -> line icon (js/resource-icons.js), category fallback
      h('h3', null, top, r.name);
      h('p', { 'class': 'civ-res-cat' }, li, r.category);
      var roles = h('p', { 'class': 'civ-roles' }, li);
      arr(r.roles).forEach(function (x) { h('span', { 'class': 'civ-role role-' + x }, roles, x); });
      var meta = [];
      if (r.peakEra && eraById[r.peakEra]) meta.push('Peak: ' + eraById[r.peakEra].name);
      if (meta.length) h('p', { 'class': 'civ-res-meta' }, li, meta.join(' · '));
      if (r.description) { var dp = evText('p', null, li, r.description); refs(r.sourceIds, dp); }
      if (r.trade) h('p', { 'class': 'civ-res-meta' }, li, 'Trade: ' + [arr(r.trade.partners).join(', '), r.trade.routes].filter(Boolean).join(' · '));
      if (r.quote && r.quote.text) quote(r.quote, li);
      cards.push({ r: r, el: li });
    });
  }
  function quote(q, parent) {
    var fig = h('figure', { 'class': 'civ-quote' }, parent);
    h('blockquote', null, fig, q.text);
    var cap = h('figcaption', null, fig, '— ' + [q.author, q.work || q.source, q.year != null ? yr(q.year) : null].filter(Boolean).join(', '));
    if (q.tag) h('span', { 'class': 'civ-qtag', title: { P: 'Primary source', O: 'Outsider account', M: 'Modern source' }[q.tag] || '' }, cap, ' [' + q.tag + ']');
    if (q.verified === true) h('span', { 'class': 'civ-qver' }, cap, ' · verified');
    if (q.verified === false) h('span', { 'class': 'civ-qver is-unverified' }, cap, ' · unverified');
    refs([q.sourceId], cap);
  }
  // progression per era
  var prog = arr(D.progression);
  if (eras.length && prog.length) {
    var pp = panel('progression', 'How things changed');
    var sl = h('label', { 'class': 'civ-slider' }, pp, 'Age ');
    slider = h('input', { type: 'range', min: '0', max: String(eras.length - 1), step: '1', value: '0', 'aria-valuetext': eras[0].name }, sl);
    slider.addEventListener('input', function () { setEra(+slider.value); });
    progOut = h('div', { 'class': 'civ-prog', 'aria-live': 'polite' }, pp);
  }
  function renderProg(i) {
    if (!progOut) return;
    var e = eras[i], p = prog.filter(function (x) { return x.eraId === e.id; })[0] || {};
    progOut.innerHTML = '';
    h('h3', null, progOut, e.name + ' · ' + yr(e.start) + ' – ' + yr(e.end));
    if (e.summary) evText('p', null, progOut, e.summary);
    if (e.resourceShift) evText('p', { 'class': 'civ-res-meta' }, progOut, e.resourceShift);
    var cols = h('div', { 'class': 'civ-prog-cols' }, progOut);
    [['added', 'Added', '+'], ['changed', 'Changed', '~'], ['lost', 'Lost', '−']].forEach(function (k) {
      var list = arr(p[k[0]]); var c = h('div', { 'class': 'civ-prog-col is-' + k[0] }, cols);
      h('h4', null, c, k[1] + ' (' + list.length + ')');
      var ul = h('ul', null, c);
      list.forEach(function (x) { var id = typeof x === 'string' ? x : x.id, r = resById[id];
        h('li', null, ul, k[2] + ' ' + (r ? r.name : id) + (x.note ? ': ' + x.note : '')); });
      if (!list.length) h('li', { 'class': 'civ-none' }, ul, 'none');
    });
  }
  function setEra(i) {
    state.era = i;
    eraBtns.forEach(function (b, k) { b.setAttribute('aria-pressed', String(i == null ? k === 0 : k === i + 1)); });
    if (slider && i != null) { slider.value = String(i); slider.setAttribute('aria-valuetext', eras[i].name); }
    renderProg(i == null ? (slider ? +slider.value : 0) : i);
    update();
  }
  function update() {
    var shown = 0;
    cards.forEach(function (c) {
      var ok = (state.role === 'all' || arr(c.r.roles).indexOf(state.role) >= 0) && (state.cat === 'all' || c.r.category === state.cat);
      c.el.hidden = !ok; if (ok) shown++;
    });
    if (count) count.textContent = shown + ' of ' + cards.length + ' resources shown';
  }
  var count = document.querySelector('#panel-resources .civ-hint');

  // milestones
  var storyIds = {}; arr(D.story).forEach(function (s) { storyIds[s.id] = 1; });
  // milestone -> story deep link: #story-<storySectionId> when it resolves, else the Deep history top (#story)
  function storyHash(m) { return m.storySectionId && storyIds[m.storySectionId] ? '#story-' + m.storySectionId : '#story'; }
  var ms = arr(D.milestones).slice().sort(function (a, b) { return a.year - b.year; });
  if (ms.length) {
    var mp = panel('milestones', 'Milestones');
    var ol = h('ol', { 'class': 'civ-ms' }, mp);
    ms.forEach(function (m) {
      var li = h('li', { 'class': 'civ-ms-item ht-ms-' + m.category + (m.placeholder ? ' is-placeholder' : ''), id: m.id }, ol);
      h('span', { 'class': 'civ-ms-mark', 'aria-hidden': 'true' }, li);
      var y = h('p', { 'class': 'civ-ms-year' }, li, (m.approx ? 'c. ' : '') + yr(m.year) + (m.endYear != null ? ' – ' + yr(m.endYear) : '') + ' · ' + m.category + (m.eraId && eraById[m.eraId] ? ' · ' + eraById[m.eraId].name : ''));
      h('h3', null, li, m.title);
      if (m.description) { var dp = h('p', null, li, m.description); refs(m.sourceIds, dp); }
      if (arr(D.story).length) h('a', { 'class': 'civ-ms-story', href: storyHash(m), 'aria-label': 'Read in the story: ' + m.title }, h('p', null, li), 'Read in the story');
    });
  }
  // story: sections with kind "deep-history" are grouped in the Deep history panel (#story, the milestone link
  // fallback); the rest ("Read this first", walk-/scene- reconstructions, takeaways) keep their own Story panel,
  // in data order. Without any kind, everything goes in Deep history (older files). Each section is #story-<id>.
  var story = arr(D.story), deep = story.filter(function (s) { return s.kind === 'deep-history'; });
  function storySec(s, parent) {
    var a = h('div', { 'class': 'civ-story' + (s.reconstruction ? ' is-reconstruction' : '') + (s.kind ? ' is-' + s.kind : ''), id: 'story-' + s.id, tabindex: '-1' }, parent);
    var t = h('h3', null, a, s.title);
    if (s.reconstruction) h('span', { 'class': 'civ-badge', title: 'An imagined scene based on the sources' }, t, 'reconstruction');
    String(s.body || '').split(/\n\n+/).forEach(function (p) { if (p.trim()) evText('p', null, a, p.trim()); });
    if (a.lastChild) refs(s.sourceIds, a.lastChild);
  }
  // long-form write-up: 5 sections, the 3 highlights as fact cards after the first three, and its own
  // numbered Sources list (P/O/M tags) at the end; inline cites link there (#deep-src-<id>). The converter
  // emits escaped text with a fixed tag set, so innerHTML is safe; <sup data-refs> become numbered links.
  var TAGS = { P: 'Primary source', O: 'Outsider account', M: 'Modern source' };
  function longForm(parent) {
    var art = h('article', { 'class': 'civ-deep', 'aria-label': (DEEP.name || 'Deep history') + ': long read' }, parent), hl = arr(DEEP.highlights);
    var dsrc = arr(DEEP.sources), dIdx = {}; dsrc.forEach(function (x, i) { dIdx[x.id] = i + 1; });
    function drefs(ids, parentEl, before) {
      ids = arr(ids).filter(function (id) { return dIdx[id]; }); if (!ids.length) return;
      var sup = h('sup', { 'class': 'civ-refs' }); parentEl.insertBefore(sup, before || null);
      ids.forEach(function (id) { h('a', { href: '#deep-src-' + id, 'aria-label': 'Source ' + dIdx[id] }, sup, '[' + dIdx[id] + ']'); });
    }
    function fact(x, where) { var q = h('aside', { 'class': 'civ-pull', 'aria-label': 'Key fact' }, where); var p = h('p', null, q, x.text); drefs(x.sourceIds, p); }
    arr(DEEP.sections).forEach(function (s, i) {
      var sec = h('section', { 'class': 'civ-deep-sec', id: 'story-' + s.id, tabindex: '-1', 'aria-labelledby': 'story-' + s.id + '-h' }, art);
      if (s.title) h('h3', { id: 'story-' + s.id + '-h' }, sec, s.title);
      var body = h('div', { 'class': 'civ-deep-body' }, sec); body.innerHTML = s.html;
      Array.prototype.forEach.call(body.querySelectorAll('sup.civ-refs[data-refs]'), function (sup) {
        var p = sup.parentNode, next = sup.nextSibling; p.removeChild(sup); drefs(sup.getAttribute('data-refs').split(/\s+/), p, next);
      });
      if (hl[i] && i < 3) fact(hl[i], sec);
    });
    hl.slice(3).forEach(function (x) { fact(x, art); });
    if (dsrc.length) {
      var sw = h('section', { 'class': 'civ-deep-sources', 'aria-labelledby': 'deep-src-h' }, art);
      h('h4', { id: 'deep-src-h' }, sw, 'Sources for this write-up');
      var ol = h('ol', null, sw);
      dsrc.forEach(function (x) {
        var li = h('li', { id: 'deep-src-' + x.id }, ol);
        x.url ? h('a', { href: x.url, rel: 'noopener' }, li, x.title) : h('span', null, li, x.title);
        if (x.tag) h('span', { 'class': 'civ-src-type', title: TAGS[x.tag] || '' }, li, ' [' + x.tag + ']');
      });
    }
  }
  if (story.length || DEEP) {
    var others = deep.length ? story.filter(function (s) { return s.kind !== 'deep-history'; }) : [];
    var lead = deep.length ? others.filter(function (s) { return /^(how-to-read|read-this-first)/.test(s.id) || /^Read this first/i.test(s.title); }) : [];
    var rest = others.filter(function (s) { return lead.indexOf(s) < 0; });
    var sp = panel('story', 'Deep history', 'civ-story-panel', 'story'); sp.setAttribute('tabindex', '-1');
    lead.forEach(function (s) { storySec(s, sp); });   // "Read this first" frames the deep history it precedes
    if (DEEP) { longForm(sp); if (deep.length) h('h3', { 'class': 'civ-deep-more' }, sp, 'Chapter by chapter'); }
    if (deep.length > 1) {
      var toc = h('nav', { 'class': 'civ-story-toc', 'aria-label': 'Deep history sections' }, sp), tol = h('ol', null, toc);
      deep.forEach(function (s) { h('a', { href: '#story-' + s.id }, h('li', null, tol), s.title.replace(/^Deep history:\s*/i, '')); });
    }
    (deep.length ? deep : story).forEach(function (s) { storySec(s, sp); });
    if (rest.length) { var sp2 = panel('stories', 'Stories and scenes'); rest.forEach(function (s) { storySec(s, sp2); }); }
  }
  // daily life
  if (D.dailyLife && Object.keys(D.dailyLife).some(function (k) { return D.dailyLife[k]; })) {
    var dl = h('dl', { 'class': 'civ-daily' }, panel('daily', 'Daily life'));
    Object.keys(D.dailyLife).forEach(function (k) { if (!D.dailyLife[k]) return; h('dt', null, dl, k); h('dd', null, dl, D.dailyLife[k]); });
  }
  function listPanel(key, title, items, fn) {
    if (!arr(items).length) return;
    var ul = h('ul', { 'class': 'civ-list' }, panel(key, title));
    items.forEach(function (x) { var li = h('li', null, ul); fn(x, li); refs(x.sourceIds, li); });
  }
  listPanel('figures', 'Key figures', D.keyFigures, function (x, li) {
    h('strong', null, li, x.name); h('span', { 'class': 'civ-res-meta' }, li, ' ' + [x.dates, x.role].filter(Boolean).join(' · '));
    if (x.why) h('p', null, li, x.why);
  });
  listPanel('sites', 'Sites', D.sites, function (x, li) { h('strong', null, li, x.name); if (x.note) h('p', null, li, x.note); });
  listPanel('routes', 'Trade routes', D.tradeRoutes, function (x, li) {
    h('strong', null, li, x.name);
    h('p', { 'class': 'civ-res-meta' }, li, [x.from && x.to ? x.from + ' → ' + x.to : '', x.goods ? 'Goods: ' + (Array.isArray(x.goods) ? x.goods.join(', ') : x.goods) : '',
      arr(x.eraIds).map(function (e) { return eraById[e] ? eraById[e].name : e; }).join(', ')].filter(Boolean).join(' · '));
  });
  if (arr(D.disputes).length) {
    var dp2 = panel('disputes', 'What historians argue about');
    D.disputes.forEach(function (x) { var d = h('details', { 'class': 'civ-dispute' }, dp2); h('summary', null, d, x.title); paras(x.body, d); refs(x.sourceIds, d); });
  }
  var cq = arr(D.quotes).filter(function (q) { return q.text && !/^\s*\[[^\]]*\]\s*$/.test(q.text); });   // '[Famous quote 1 - Researcher]' placeholders = no data: hide the panel
  if (cq.length) {
    var qp = panel('quotes', 'In their words');
    cq.forEach(function (q) { quote({ text: q.text, author: q.author, work: q.source, year: q.year, tag: q.tag, verified: q.verified, sourceId: q.sourceId }, qp); });
  }
  if (D.legacy) paras(D.legacy, panel('legacy', 'Legacy'));

  // sources: full list (shortlist + detail), ids are the link targets
  var ol2 = document.querySelector('.civ-sources');
  if (ol2 && sources.length) {
    ol2.innerHTML = '';
    srcShown.forEach(function (g) {
      var s = g.s, li = h('li', { id: g.ids[0] }, ol2);
      g.ids.slice(1).forEach(function (id) { h('span', { id: id, 'class': 'civ-src-alias' }, li); });   // extra ids of the same work stay valid link targets
      s.url ? h('a', { href: s.url, rel: 'noopener' }, li, s.title) : h('span', null, li, s.title);
      var meta = [s.type, s.tag ? '[' + s.tag + ']' : null, s.note].filter(Boolean).join(' · ');
      if (meta) h('span', { 'class': 'civ-src-type' }, li, ' (' + meta + ')');
    });
  }
  if (eras.length) setEra(null);
  // arriving on #story / #story-<id> (also #<milestone>, #<source>): the panels are rendered by this script, so the
  // browser's own jump happened before they existed. Scroll there (instant under reduced motion), mark it with
  // .is-target (CSS :target does not apply to elements added after load) and move focus to it. Works on file://.
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches, lastT = null;
  function goHash(first) {
    var id = decodeURIComponent(location.hash.slice(1)), t = id && document.getElementById(id);
    if (t && t.classList.contains('civ-src-alias')) t = t.parentNode;
    if (lastT) lastT.classList.remove('is-target');
    if (!t) return; lastT = t;
    if (/^story(-|$)/.test(id)) {
      t.classList.remove('is-target'); void t.offsetWidth; t.classList.add('is-target');
      if (!t.hasAttribute('tabindex')) t.setAttribute('tabindex', '-1');
      t.scrollIntoView({ behavior: reduce || first ? 'instant' : 'smooth', block: 'start' });
      try { t.focus({ preventScroll: true }); } catch (e) { t.focus(); }
    } else t.scrollIntoView();
  }
  window.addEventListener('hashchange', function () { goHash(false); });
  if (location.hash) goHash(true);
})();
