/* Documentaries panel (v0.2.1; v0.2.2: duration badge, unofficial-upload badge; v0.6.0: hosting/licence line, all 32 civ pages). Data: data/documentaries/<slug>.js (window.CIV_DOCS, built by
   tools/build_documentaries.py from the Researcher's documentaries.json). Renders a "Documentaries" section just
   before Sources. Every string goes in with textContent (never innerHTML), exactly as written in the data.
   Videos are LINKED OUT to YouTube in a new tab (no embeds: they break on file:// and add third-party tracking).
   No data for this page -> nothing is rendered. No modules, no fetch: works on file://. */
(function () {
  'use strict';
  var slug = (location.pathname.split('/').pop() || '').replace(/\.html?$/, '');
  var D = window.CIV_DOCS && window.CIV_DOCS[slug];
  if (!D || !D.videos || !D.videos.length) return;
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function h(tag, attrs, parent, text) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  // "2023-09-27" -> "27 September 2023" (parsed by hand: no time-zone shift); anything else is shown as written
  function fmtDate(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    return m && +m[2] >= 1 && +m[2] <= 12 ? (+m[3]) + ' ' + MONTHS[+m[2] - 1] + ' ' + m[1] : (s || '');
  }
  // an external YouTube link with a visible "opens YouTube" cue (and the same in its accessible name)
  function ytLink(url, label, parent, cls) {
    if (!url) return h('span', { 'class': cls }, parent, label);
    var a = h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', 'class': cls }, parent);
    h('span', null, a, label);
    h('span', { 'class': 'civ-doc-ext', 'aria-hidden': 'true' }, a, ' ↗ YouTube');
    h('span', { 'class': 'visually-hidden' }, a, ' (opens YouTube in a new tab)');
    return a;
  }
  // duration: seconds -> "5:29:20" (h:mm:ss, or m:ss under an hour) + "5 h 29 min" + a spoken label
  function durParts(secs, raw) {
    if (!secs) return raw ? { clock: raw, words: '', spoken: raw } : null;
    var hh = Math.floor(secs / 3600), mm = Math.floor(secs % 3600 / 60), ss = secs % 60, p2 = function (n) { return (n < 10 ? '0' : '') + n; };
    var clock = hh ? hh + ':' + p2(mm) + ':' + p2(ss) : mm + ':' + p2(ss);
    var rm = Math.round(secs / 60), words = rm < 60 ? rm + ' min' : Math.floor(rm / 60) + ' h' + (rm % 60 ? ' ' + rm % 60 + ' min' : '');
    var spoken = (hh ? hh + (hh === 1 ? ' hour ' : ' hours ') : '') + mm + (mm === 1 ? ' minute' : ' minutes') + (ss ? ' ' + ss + (ss === 1 ? ' second' : ' seconds') : '');
    return { clock: clock, words: words, spoken: spoken };
  }
  function durBadge(parent, v) {
    var d = durParts(v.durationSeconds, v.duration);
    if (!d) return;
    var long = v.durationSeconds >= 7200;
    var b = h('span', { 'class': 'civ-doc-dur-badge' + (long ? ' is-long' : ''), role: 'note', 'aria-label': 'Duration: ' + d.spoken + (long ? ' (a long watch)' : '') }, parent);
    h('span', { 'class': 'civ-doc-dur-ico', 'aria-hidden': 'true' }, b, '\u23F1\uFE0E');
    h('span', { 'class': 'civ-doc-dur-clock', 'aria-hidden': 'true' }, b, d.clock);
    if (d.words) h('span', { 'class': 'civ-doc-dur-words', 'aria-hidden': 'true' }, b, (long ? 'long watch · ' : '') + d.words);
  }
  function meta(parent, date, dur) {
    var p = h('p', { 'class': 'civ-doc-meta' }, parent);
    if (date) { var t = h('time', { datetime: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null }, p, fmtDate(date)); t.title = 'Published on YouTube'; }
    if (date && dur) h('span', { 'class': 'civ-doc-sep', 'aria-hidden': 'true' }, p, ' · ');
    if (dur) { h('span', { 'class': 'visually-hidden' }, p, 'Duration '); h('span', { 'class': 'civ-doc-dur' }, p, dur); }
    return p;
  }

  var sec = document.createElement('section');
  sec.className = 'civ-panel civ-docs'; sec.id = 'documentaries'; sec.setAttribute('aria-labelledby', 'documentaries-h');
  h('h2', { id: 'documentaries-h' }, sec, 'Documentaries');
  if (D.reviewNote) {
    var note = h('p', { 'class': 'civ-docs-note' }, sec);
    h('span', { 'class': 'civ-docs-note-k' }, note, 'How these were picked: ');
    note.appendChild(document.createTextNode(D.reviewNote));
  }
  var list = h('ul', { 'class': 'civ-docs-list', role: 'list' }, sec);
  D.videos.forEach(function (v) {
    var li = h('li', { 'class': 'civ-doc', id: v.id || null }, list);
    var head = h('div', { 'class': 'civ-doc-head' }, li);
    durBadge(head, v);
    if (v.confidence) h('span', { 'class': 'civ-doc-conf', 'data-level': String(v.confidence).toLowerCase() }, head, 'Confidence: ' + v.confidence);
    var t = h('h3', { 'class': 'civ-doc-title' }, li);
    ytLink(v.url, v.title, t, 'civ-doc-link');
    if (v.channel) { var ch = h('p', { 'class': 'civ-doc-channel' }, li); h('span', { 'class': 'civ-doc-k' }, ch, 'Channel: '); ch.appendChild(document.createTextNode(v.channel)); }
    if (v.hosting) { var ho = h('p', { 'class': 'civ-doc-hosting' }, li); h('span', { 'class': 'civ-doc-k' }, ho, 'Hosting: '); ho.appendChild(document.createTextNode(v.hosting)); }
    if (v.confidenceNote) h('p', { 'class': 'civ-doc-conf-note' }, li, 'Confidence note: ' + v.confidenceNote);
    // one warning only: if a caveat already says the link may disappear, that caveat is highlighted instead of a second badge
    var goIdx = typeof v.goCaveat === 'number' && v.caveats && v.caveats[v.goCaveat] ? v.goCaveat : -1;
    if (v.unofficial && goIdx < 0) h('p', { 'class': 'civ-doc-unoff' }, li, 'Unofficial upload: this link may stop working. See the caveats.');
    meta(li, v.publishedDate, null);
    if (v.whyWatch) {
      var w = h('div', { 'class': 'civ-doc-why' }, li);
      h('h4', null, w, 'Why watch');
      h('p', null, w, v.whyWatch);
    }
    if (v.caveats && v.caveats.length) {   // always visible, never behind a toggle
      var c = h('div', { 'class': 'civ-doc-caveats' }, li);
      h('h4', null, c, 'Caveats');
      var ul = h('ul', null, c);
      v.caveats.forEach(function (x, i) { h('li', i === goIdx ? { 'class': 'civ-doc-cav-go' } : null, ul, x); });
    }
    if (v.part2 && (v.part2.url || v.part2.title)) {
      var p2 = h('div', { 'class': 'civ-doc-part2' }, li);
      h('span', { 'class': 'civ-doc-part2-k' }, p2, 'Continues in: ');
      ytLink(v.part2.url, v.part2.title || 'Part 2', p2, 'civ-doc-link');
      meta(p2, v.part2.publishedDate, v.part2.duration);
    }
  });
  var src = document.getElementById('sources');
  if (src && src.parentNode) src.parentNode.insertBefore(sec, src);
  else (document.querySelector('main') || document.body).appendChild(sec);
})();
