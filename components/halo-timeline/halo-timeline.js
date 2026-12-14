/*!
 * Halo Timeline - a portable, dependency-free curved ("halo") timeline.
 * Usage: <div class="halo-timeline" data-halo-timeline data-src="path/to/data.json"></div>
 *        <script src="halo-timeline.js" defer></script>
 * Optional: include halo-globe.js and add data-globe="path/to/earth-110m.json" for the Earth.
 * API: el.haloTimeline (after the "halo-timeline:ready" event) -> instance with
 *      select(id), panToYear(year), setScale(cfg), zoom(factor).
 * Events (on the root element): halo-timeline:ready, halo-timeline:select (detail: {item, timeline}; item is null on deselect).
 */
(function (global) {
  'use strict';
  var SVGNS = 'http://www.w3.org/2000/svg';
  var uid = 0;

  function h(tag, attrs, parent, text) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function s(tag, attrs, parent) {
    var e = document.createElementNS(SVGNS, tag);
    if (attrs) for (var k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function num(style, name, fb) { var v = parseFloat(style.getPropertyValue(name)); return isFinite(v) ? v : fb; }
  function easeInOut(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }

  /* ---------- time scales: year <-> u in [0,1] ---------- */
  function makeScale(cfg, d0, d1) {
    cfg = cfg || { type: 'linear' };
    if (cfg.type === 'log') {
      var present = cfg.present != null ? cfg.present : d1, k = cfg.k || 500;
      var L = Math.log(1 + (present - d0) / k);
      return { f: function (t) { return 1 - Math.log(1 + Math.max(0, present - t) / k) / L; },
               inv: function (u) { return present - k * (Math.exp((1 - u) * L) - 1); } };
    }
    if (cfg.type === 'piecewise' && cfg.breaks && cfg.weights) {
      var b = cfg.breaks.slice(), w = cfg.weights.slice(), tot = 0, cum = [0];
      w.forEach(function (x) { tot += x; cum.push(tot); });
      cum = cum.map(function (c) { return c / tot; });
      return {
        f: function (t) {
          if (t <= b[0]) return 0; if (t >= b[b.length - 1]) return 1;
          for (var i = 0; i < b.length - 1; i++) if (t <= b[i + 1]) return cum[i] + (t - b[i]) / (b[i + 1] - b[i]) * (cum[i + 1] - cum[i]);
          return 1;
        },
        inv: function (u) {
          if (u <= 0) return b[0]; if (u >= 1) return b[b.length - 1];
          for (var i = 0; i < cum.length - 1; i++) if (u <= cum[i + 1]) return b[i] + (u - cum[i]) / (cum[i + 1] - cum[i]) * (b[i + 1] - b[i]);
          return b[b.length - 1];
        }
      };
    }
    return { f: function (t) { return (t - d0) / (d1 - d0); }, inv: function (u) { return d0 + u * (d1 - d0); } };
  }

  /* ---------- lane assignment: greedy interval partitioning in u-space ---------- */
  function assignLanes(items, gap) {
    var ends = [];
    items.slice().sort(function (a, b) { return a.u1 - b.u1 || (b.u2 - b.u1) - (a.u2 - a.u1); }).forEach(function (it) {
      var free = function (l) { return ends[l] == null || ends[l] + gap <= it.u1; };
      var lane = (typeof it.laneHint === 'number' && free(it.laneHint)) ? it.laneHint : -1;
      for (var l = 0; lane < 0; l++) if (free(l)) lane = l;
      it.lane = lane; ends[lane] = Math.max(ends[lane] == null ? -Infinity : ends[lane], it.u2);
    });
    return ends.length;
  }

  function HaloTimeline(root, opts) {
    this.root = root; this.opts = opts || {};
    this.uid = 'ht' + (++uid);
    this.u0 = 0; this.w = 0.5; this.selected = null; this.roving = null;
    this.reduced = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)');
  }
  var P = HaloTimeline.prototype;

  P.fmtYear = function (y) {
    var n = Math.round(y), e = this.era;
    if (n < 0) return (-n) + ' ' + e.before;
    return (n === 0 ? 1 : n) + ' ' + e.after;
  };
  P.fmtRange = function (it, spoken) {
    var c = spoken ? 'circa ' : 'c. ';
    var a = (it.startApprox ? c : '') + this.fmtYear(it.start), b = (it.endApprox ? c : '') + this.fmtYear(it.end);
    return a + (spoken ? ' to ' : ' – ') + b;
  };

  P.hasOuter = function (it) { return (it.outerStart != null && it.outerStart < it.start) || (it.outerEnd != null && it.outerEnd > it.end); };
  P.fmtOuter = function (it, spoken) {
    var c = spoken ? 'circa ' : 'c. ', a = it.outerStart != null && it.outerStart < it.start ? it.outerStart : it.start,
      b = it.outerEnd != null && it.outerEnd > it.end ? it.outerEnd : it.end;
    return c + this.fmtYear(a) + (spoken ? ' to ' : ' – ') + this.fmtYear(b);
  };

  P.fmtMs = function (m, spoken) {
    var c = m.approx ? (spoken ? 'circa ' : 'c. ') : '';
    return c + this.fmtYear(m.year) + (m.endYear != null ? (spoken ? ' to ' : '–') + this.fmtYear(m.endYear) : '');
  };
  /* ---------- milestone card: full text on hover / focus / tap (pinned) ----------
     One shared card, positioned next to the marker inside the viewport (flips above/below, clamps
     sideways). The marker's aria-describedby points at the card's description while it is open.
     Escape closes it (focus returns to the marker); Tab from the marker moves into the card. */
  P.storyHref = function (it, m) {
    var ids = it.storyIds || [], sid = m.storySectionId;
    return it.url + (sid && (!ids.length || ids.indexOf(sid) >= 0) ? '#story-' + sid : '#story');
  };
  P.buildMsCard = function () {
    var self = this, c = this.msCard = h('div', { 'class': 'ht-ms-card', id: this.uid + '-mscard', role: 'group', 'aria-label': 'Milestone', hidden: '' }, this.root);
    var x = h('button', { type: 'button', 'class': 'ht-ms-card-close', 'aria-label': 'Close milestone' }, c, '×');
    x.addEventListener('click', function () { self.msCardClose(); });
    this.mcKick = h('p', { 'class': 'ht-ms-card-kicker' }, c);
    this.mcTitle = h('p', { 'class': 'ht-ms-card-title' }, c);
    this.mcDesc = h('p', { 'class': 'ht-ms-card-desc', id: this.uid + '-mscard-desc' }, c);
    this.mcLink = h('a', { 'class': 'ht-ms-card-link' }, c, 'Read in the story');
    c.addEventListener('mouseenter', function () { self.cardHover = true; });
    c.addEventListener('mouseleave', function () { self.cardHover = false; if (self.cardFor) self.msCardMaybeClose(self.cardFor); });
    c.addEventListener('focusout', function () { if (self.cardFor) self.msCardMaybeClose(self.cardFor); });
    c.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); self.msCardClose(); return; }
      if (e.key !== 'Tab') return;
      var f = Array.prototype.slice.call(c.querySelectorAll('a,button')), m = self.cardFor && self.cardFor.el;
      if (e.shiftKey && document.activeElement === f[0] && m) { e.preventDefault(); m.focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1] && m) {   // leave the card: continue after the marker
        e.preventDefault(); var all = Array.prototype.filter.call(self.stage.querySelectorAll('a[tabindex="0"],button,[tabindex="0"]'), function (n) { return !n.hidden && n.offsetParent !== null; });
        var nx = all[all.indexOf(m) + 1]; self.msCardClose(!nx); if (nx) nx.focus(); else (self.root.querySelector('.ht-controls button') || m).focus();
      }
    });
    document.addEventListener('pointerdown', function (e) { if (self.cardFor && !c.contains(e.target) && !self.cardFor.el.contains(e.target)) self.msCardClose(false); });
  };
  P.msCardOpen = function (x, pin) {
    if (!this.msCard) this.buildMsCard();
    clearTimeout(this.cardT);
    var it = x.it, m = x.m, c = this.msCard;
    if (this.cardFor && this.cardFor !== x) this.msCardUnlink(this.cardFor);
    if (this.cardFor !== x) {
      this.mcKick.textContent = (m.category || 'milestone') + ' · ' + (it.shortName || it.name) + (m.placeholder ? ' · placeholder' : '');
      this.mcTitle.innerHTML = ''; h('span', { 'class': 'ht-ms-card-year' }, this.mcTitle, this.fmtMs(m)); h('strong', null, this.mcTitle, m.title);
      this.mcDesc.textContent = m.description || '';
      this.mcLink.setAttribute('href', this.storyHref(it, m));
      this.mcLink.setAttribute('aria-label', 'Read in the story: ' + m.title + ' (opens the ' + (it.shortName || it.name) + ' page)');
    }
    this.cardFor = x; this.cardPinned = this.cardPinned && this.cardFor === x || !!pin;
    if (pin) this.setTerr(it, m);
    x.el.setAttribute('aria-describedby', this.mcDesc.id); x.el.setAttribute('aria-expanded', 'true');
    this.items.forEach(function (o) { (o.msEls || []).forEach(function (y) { y.el.classList.toggle('is-active', y === x); }); });
    c.classList.toggle('is-pinned', this.cardPinned);
    c.hidden = false; this.msCardPlace();
  };
  P.msCardUnlink = function (x) { x.el.removeAttribute('aria-describedby'); x.el.setAttribute('aria-expanded', 'false'); x.el.classList.remove('is-active'); };
  P.msCardMaybeClose = function (x) {
    var self = this; clearTimeout(this.cardT);
    this.cardT = setTimeout(function () {
      if (self.cardFor !== x || self.cardPinned || self.cardHover) return;
      var a = document.activeElement; if (a === x.el || (self.msCard && self.msCard.contains(a))) return;
      if (x.el.matches(':hover')) return;
      self.msCardClose(false);
    }, 180);
  };
  P.msCardClose = function (refocus) {
    var x = this.cardFor; if (!x) return;
    this.cardFor = null; this.cardPinned = false; this.cardHover = false; this.msCard.hidden = true; this.msCardUnlink(x);
    if (refocus !== false && x.el && !x.el.hidden) { this.noReopen = true; x.el.focus({ preventScroll: true }); this.noReopen = false; }
  };
  P.msCardPlace = function () {
    var c = this.msCard, x = this.cardFor;
    if (!c || !x) return;
    if (!x.shown || x.el.hidden) { this.msCardClose(false); return; }
    var W = this.root.clientWidth || this.W, cw = Math.min(320, W - 16); c.style.width = cw + 'px';
    var ch = c.offsetHeight, st = this.stage.offsetTop, sx = this.stage.offsetLeft, p = x.shown;
    var left = clamp(sx + p[0] - cw / 2, 8, W - 8 - cw), gap = 16;
    var above = st + p[1] - gap - ch, below = st + p[1] + gap;
    var rootTop = this.root.getBoundingClientRect().top, vh = global.innerHeight || 800;
    var fitsAbove = rootTop + above >= 8, fitsBelow = rootTop + below + ch <= vh - 8;
    var top = fitsAbove || !fitsBelow ? above : below;
    if (!fitsAbove && !fitsBelow) top = Math.max(above, 8 - rootTop);   // tiny viewport: keep the top edge visible
    c.classList.toggle('is-below', top === below);
    c.style.transform = 'translate(' + left.toFixed(1) + 'px,' + top.toFixed(1) + 'px)';
    c.style.setProperty('--ht-card-arrow-x', clamp(sx + p[0] - left, 14, cw - 14).toFixed(1) + 'px');
  };
  P.showMilestone = function (it, m, btn) {
    var d = this.msPanel, self = this; d.innerHTML = ''; d.hidden = false;
    var terr = this.setTerr(it, m);
    this.items.forEach(function (o) { (o.msEls || []).forEach(function (x) { x.el.classList.toggle('is-active', x.m === m); }); });
    var close = h('button', { type: 'button', 'class': 'ht-ms-close', 'aria-label': 'Close milestone' }, d, '×');
    close.addEventListener('click', function () { d.hidden = true; if (btn) btn.focus(); });
    h('p', { 'class': 'ht-detail-kicker' }, d, (m.category || 'milestone') + ' · ' + (it.shortName || it.name) + (m.placeholder ? ' · placeholder' : ''));
    h('h3', { 'class': 'ht-ms-title' }, d, self.fmtMs(m) + ' — ' + m.title);
    if (m.description) h('p', null, d, m.description);
    h('a', { 'class': 'ht-ms-card-link', href: self.storyHref(it, m) }, h('p', null, d), 'Read in the story');
    if (terr) {
      var tp = h('p', { 'class': 'ht-ms-terr' }, d);
      h('span', { 'class': 'ht-terr-badge' }, tp, 'On the globe · approximate');
      tp.appendChild(document.createTextNode(' ' + noIds(terr.label) + ' '));
      if (terr.confidence) h('span', { 'class': 'ht-terr-conf', 'data-level': terr.confidence }, tp, 'Confidence: ' + terr.confidence);
      if (terr.notes) tp.appendChild(document.createTextNode(' — ' + noIds(terr.notes)));
    }
    var srcs = (it.detailSources || []).concat(it.sources || []), seen = {};
    var used = (m.sourceIds || []).map(function (id) { for (var i = 0; i < srcs.length; i++) if (srcs[i].id === id) return srcs[i]; return { id: id, title: id }; })
      .filter(function (s) { if (seen[s.id]) return false; seen[s.id] = 1; return true; });
    if (used.length) { var ul = h('ul', { 'class': 'ht-ms-sources' }, d); used.forEach(function (s) { var li = h('li', null, ul); s.url ? h('a', { href: s.url, rel: 'noopener' }, li, s.title) : h('span', null, li, s.title); }); }
  };
  P.load = function () {
    var self = this, o = this.opts, inline = this.root.querySelector('script[type="application/json"]');
    var gname = o.global || this.root.getAttribute('data-global') || 'HALO_DATA';
    if (o.data) return Promise.resolve(o.data);
    if (global[gname]) return Promise.resolve(global[gname]);   // classic <script> data file: works on file://
    if (inline) return Promise.resolve(JSON.parse(inline.textContent));
    var src = o.src || this.root.getAttribute('data-src');
    if (!src) return Promise.reject(new Error('no data (expected window.' + gname + ')'));
    return fetch(src).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status + ' for ' + src); return r.json(); });
  };

  P.init = function () {
    var self = this;
    return this.load().then(function (data) { self.setData(data); self.build(); self.layout(); self.bind();
      self.root.haloTimeline = self; self.root.classList.add('is-ready');
      self.root.dispatchEvent(new CustomEvent('halo-timeline:ready', { bubbles: true, detail: { timeline: self } }));
      return self;
    }).catch(function (err) {
      console.warn('[halo-timeline] could not load data:', err);
      var m = h('p', { 'class': 'ht-error', role: 'status' }, self.root,
        'The interactive timeline could not load (' + err.message + '). The list of civilizations below still works.');
      var fb = self.root.querySelector('.ht-fallback'); if (fb) fb.hidden = false;
      return null;
    });
  };

  P.setData = function (data) {
    var meta = data.meta || {};
    this.meta = meta;
    this.era = Object.assign({ before: 'BCE', after: 'CE' }, meta.era || {}, this.opts.era || {});
    this.items = (data.items || []).filter(function (it) {
      var ok = it && it.id && it.name && isFinite(it.start) && isFinite(it.end) && it.end >= it.start;
      if (!ok) console.warn('[halo-timeline] skipping invalid item', it);
      return ok;
    }).map(function (it) {
      var det = global.CIV_DETAIL && global.CIV_DETAIL[it.id];
      if (det && det.milestones && !it.milestones) it = Object.assign({}, it, { milestones: det.milestones, detailSources: det.sources });
      return Object.assign({}, it, { laneHint: it.lane, url: it.url || ('civilizations/' + (it.slug || it.id) + '.html') });
    });
    this.items.sort(function (a, b) { return a.start - b.start || a.end - b.end; });
    var d = meta.domain || {};
    this.d0 = d.start != null ? d.start : Math.min.apply(null, this.items.map(function (i) { return i.start; }));
    this.d1 = d.end != null ? d.end : Math.max.apply(null, this.items.map(function (i) { return i.end; }));
    this.scaleCfg = this.opts.scale || meta.scale || { type: 'linear' };
    this.scale = makeScale(this.scaleCfg, this.d0, this.d1);
  };

  /* ---------- DOM ---------- */
  P.build = function () {
    var r = this.root, id = this.uid, self = this;
    var fb = r.querySelector('.ht-fallback'); if (fb) fb.hidden = true;
    r.classList.add('halo-timeline');
    this.instr = h('p', { id: id + '-instr', 'class': 'ht-sr-only' }, r,
      'Timeline. Use the left and right arrow keys to pan, plus and minus to zoom. Press Tab to reach the civilizations; ' +
      'among them, arrow keys move between civilizations, Enter selects one and shows its details, and Tab moves to its Open page link.');
    this.stage = h('div', { 'class': 'ht-stage', tabindex: '0', role: 'group', 'aria-roledescription': 'timeline',
      'aria-label': this.opts.label || r.getAttribute('data-label') || 'Timeline of civilizations', 'aria-describedby': id + '-instr' }, r);
    this.globeHost = h('div', { 'class': 'ht-globe', 'aria-hidden': 'true' }, this.stage);
    // territory caption (optional data: window.HALO_TERRITORY, see setTerr); sits just under the stage
    this.terrCap = h('div', { 'class': 'ht-terr-cap', 'aria-live': 'polite', hidden: '' }, r);
    this.svg = s('svg', { 'class': 'ht-svg', focusable: 'false' }, this.stage);
    this.defs = s('defs', null, this.svg);
    this.gGuides = s('g', { 'class': 'ht-guides', 'aria-hidden': 'true' }, this.svg);
    this.gAxis = s('g', { 'class': 'ht-axis', 'aria-hidden': 'true' }, this.svg);
    this.gRings = s('g', { 'class': 'ht-rings', 'aria-hidden': 'true' }, this.svg);
    this.ringSel = s('path', { 'class': 'ht-ring ht-ring-select' }, this.gRings);
    this.ringFocus = s('path', { 'class': 'ht-ring ht-ring-focus' }, this.gRings);
    this.gSpans = s('g', { 'class': 'ht-spans', role: 'listbox', 'aria-label': 'Civilizations, in chronological order', 'aria-orientation': 'horizontal' }, this.svg);
    this.gLabels = s('g', { 'class': 'ht-labels', 'aria-hidden': 'true' }, this.svg);
    this.overlay = h('div', { 'class': 'ht-overlay' }, this.stage);
    this.items.forEach(function (it, i) {
      var tone = it.color ? ' ht-tone-' + it.color : '';
      it.g = s('g', { 'class': 'ht-span-g' + tone + (it.priority ? ' is-priority' : '') }, self.gSpans);
      if (it.colorHex) it.g.style.setProperty('--ht-item-color', it.colorHex);
      it.band = s('path', { 'class': 'ht-band', 'aria-hidden': 'true' }, it.g);
      it.phaseEls = (it.phases || []).map(function (ph, k) {
        return s('path', { 'class': 'ht-phase ht-phase-' + k, 'aria-hidden': 'true' }, it.g);
      });
      it.extEls = [s('path', { 'class': 'ht-ext', 'aria-hidden': 'true' }, it.g), s('path', { 'class': 'ht-ext', 'aria-hidden': 'true' }, it.g)];
      it.fuzzEls = [s('path', { 'class': 'ht-fuzz', 'aria-hidden': 'true' }, it.g), s('path', { 'class': 'ht-fuzz', 'aria-hidden': 'true' }, it.g)];
      it.core = s('path', { 'class': 'ht-core', 'aria-hidden': 'true' }, it.g);
      it.path = s('path', { 'class': 'ht-span', role: 'option', tabindex: i === 0 ? '0' : '-1', 'aria-selected': 'false',
        'data-id': it.id, 'aria-label': it.name + ', ' + self.fmtRange(it, true) + (self.hasOuter(it) ? ' (wider range ' + self.fmtOuter(it, true) + ')' : '') + (it.region ? '. ' + it.region : '') }, it.g);
      var lp = s('path', { id: self.uid + '-lp-' + i }, self.defs);
      it.labelPath = lp;
      it.text = s('text', { 'class': 'ht-label' }, self.gLabels);
      it.tp = s('textPath', { href: '#' + lp.id, startOffset: '50%', 'text-anchor': 'middle' }, it.text);
      it.phaseLabels = (it.phases || []).map(function (ph, k) {
        var pp = s('path', { id: self.uid + '-pp-' + i + '-' + k }, self.defs);
        var t = s('text', { 'class': 'ht-phase-label' }, self.gLabels);
        var tp = s('textPath', { href: '#' + pp.id, startOffset: '50%', 'text-anchor': 'middle' }, t);
        tp.textContent = ph.name; return { path: pp, text: t };
      });
      it.msEls = (it.milestones || []).filter(function (m) { return isFinite(m.year); }).map(function (m) {
        var b = h('button', { type: 'button', 'class': 'ht-ms ht-ms-' + (m.category || 'other') + (m.placeholder ? ' is-placeholder' : ''), tabindex: '0', hidden: '',
          'data-ms': m.id, 'aria-label': 'Milestone, ' + self.fmtMs(m, true) + ': ' + m.title + (m.category ? ', ' + m.category : '') + '. ' + it.name }, self.overlay);
        h('span', { 'class': 'ht-ms-shape', 'aria-hidden': 'true' }, b);
        var lab = h('span', { 'class': 'ht-ms-label', 'aria-hidden': 'true', hidden: '' }, self.overlay, self.fmtMs(m) + ' · ' + m.title);
        var x = { m: m, el: b, lab: lab };
        x.it = it;
        b.setAttribute('aria-haspopup', 'true'); b.setAttribute('aria-expanded', 'false');
        b.addEventListener('click', function (e) { e.stopPropagation(); self.msCardOpen(x, true); });   // tap/click pins the card
        b.addEventListener('focus', function () { if (self.selected !== it) self.select(it, { keepMs: true }); if (!self.noReopen) self.msCardOpen(x, false); });
        b.addEventListener('blur', function () { self.msCardMaybeClose(x); });
        b.addEventListener('mouseenter', function () { self.msCardOpen(x, false); });
        b.addEventListener('mouseleave', function () { self.msCardMaybeClose(x); });
        b.addEventListener('keydown', function (e) {
          if (e.key === 'Escape' && self.cardFor === x) { e.preventDefault(); e.stopPropagation(); self.msCardClose(); }
          else if (e.key === 'Tab' && !e.shiftKey && self.cardFor === x) { e.preventDefault(); self.msCard.querySelector('a,button').focus(); }   // into the card
        });
        return x;
      });
      it.link = h('a', { 'class': 'ht-open', href: it.url, tabindex: '-1', draggable: 'false',
        'aria-label': it.name + ', ' + self.fmtRange(it, true) + '. Activate to show it on the globe; activate again to open its page.' }, self.overlay);
      it.link.addEventListener('click', function (e) {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.button > 0) return;   // new tab etc.: plain link
        if (self.selected !== it) { e.preventDefault(); self.setRoving(it); self.select(it); }
      });
      h('span', { 'class': 'ht-medallion', 'aria-hidden': 'true' }, it.link);
    });
    this.roving = this.items[0];
    this.measure = s('text', { 'class': 'ht-label', 'aria-hidden': 'true', x: -9999, y: -9999 }, this.svg);
    this.widths = {};

    var bar = h('div', { 'class': 'ht-controls' }, r);
    var mk = function (label, cls, fn, aria) { var b = h('button', { type: 'button', 'class': 'ht-btn ' + cls, 'aria-label': aria || null }, bar, label); b.addEventListener('click', fn); return b; };
    mk('‹ Earlier', 'ht-prev', function () { self.panBy(-0.35 * self.w, true); });
    mk('Later ›', 'ht-next', function () { self.panBy(0.35 * self.w, true); });
    this.zoomOutBtn = mk('−', 'ht-zoom-out', function () { self.zoom(1.4); }, 'Zoom out');
    this.zoomInBtn = mk('+', 'ht-zoom-in', function () { self.zoom(1 / 1.4); }, 'Zoom in');
    this.listBtn = mk('Show list view', 'ht-list-toggle', function () { self.toggleList(); });
    this.listBtn.setAttribute('aria-expanded', 'false'); this.listBtn.setAttribute('aria-controls', id + '-list');
    h('span', { 'class': 'ht-hint', 'aria-hidden': 'true' }, bar, 'Drag to pan · pinch or Ctrl+scroll to zoom time · hatched ends = approximate dates · dashed = wider dating');
    this.live = h('div', { 'class': 'ht-sr-only', 'aria-live': 'polite', 'aria-atomic': 'true' }, r);

    var hl = String(this.opts.headingLevel || r.getAttribute('data-heading-level') || 2);
    this.msPanel = h('section', { 'class': 'ht-ms-panel', 'aria-live': 'polite', hidden: '' }, r);
    this.detail = h('section', { 'class': 'ht-detail', 'aria-labelledby': id + '-dt', hidden: '' }, r);
    this.listWrap = h('div', { 'class': 'ht-list', id: id + '-list', hidden: '' }, r);
    var ol = h('ol', null, this.listWrap);
    this.items.forEach(function (it) {
      var li = h('li', null, ol);
      h('a', { href: it.url, 'class': 'ht-list-name' }, li, it.name);
      h('span', { 'class': 'ht-list-dates' }, li, ' ' + (it.dateLabel || self.fmtRange(it)));
      if (it.region) h('span', { 'class': 'ht-list-region' }, li, ' · ' + it.region);
      var sb = h('button', { type: 'button', 'class': 'ht-story-btn ht-story-btn-sm', 'aria-haspopup': 'dialog' }, li, 'Story');
      sb.setAttribute('aria-label', 'Story: ' + it.name);
      sb.addEventListener('click', function () { self.openStory(it, sb); });
    });
    this.hl = hl;
    if (this.root.getAttribute('data-globe') && global.HaloGlobe) {
      try { this.globe = new global.HaloGlobe(this.globeHost, { src: this.root.getAttribute('data-globe'), pinchZoom: false, reduced: this.reduced, onError: function (e) { self.globeError(e); } }); }
      catch (err) { this.globeError(err); }
    } else if (this.root.getAttribute('data-globe')) this.globeError(new Error('halo-globe.js did not load'));
  };

  P.globeError = function (err) {
    console.error('[halo-timeline] globe failed:', err);
    var m = this.root.querySelector('.ht-globe-error') || h('p', { 'class': 'ht-globe-error', role: 'status' }, this.root);
    m.textContent = 'The Earth view could not start (' + (err && err.message || err) + '). The timeline and details still work.';
  };
  P.toggleList = function () {
    var show = this.listWrap.hidden;
    this.listWrap.hidden = !show;
    this.listBtn.setAttribute('aria-expanded', String(show));
    this.listBtn.textContent = show ? 'Hide list view' : 'Show list view';
  };

  /* ---------- geometry ---------- */
  // v0.7 (face-on halo): the halo is a TRUE CIRCLE concentric with the globe, seen face-on (90 deg), instead of the
  // old flattened ellipse (--ht-ellipse .71 ~ a 45 deg tilt). The globe is the source of truth: its centre (cx, cy) and
  // radius R (including the globe zoom slider / pinch / wheel) fix the ring, whose innermost lane sits a constant gap
  // outside the limb. layout() re-runs on every stage resize, orientation change and globe zoom step.
  P.layout = function (zoomOnly) {
    if (this.inLayout) return; this.inLayout = true;
    try {
      var st = getComputedStyle(this.root), W = this.stage.clientWidth || 800;
      if (!this.laidOut) { this.w = clamp(num(st, '--ht-window', 1), 0.05, 1.2); this.u0 = (1 - this.w) / 2; this.laidOut = true; }
      var z = this.globe && this.globe.getZoom ? this.globe.getZoom() : 1;
      // The stage height (and the wrap / strip layout) is fixed by the zoom-1 globe, so zooming never moves the page.
      // zoomOnly (a globe zoom step): the stage did not change, so reuse the zoom-1 stage height / wrap state
      var cached = zoomOnly && this.baseFit && this.baseFit.W === W, base = cached ? this.baseFit : (this.baseFit = this.fitRing(st, W, 1));
      base.W = W;
      if (cached || Math.abs(z - 1) > 1e-6) this.fitRing(st, W, z);
      var H = base.H, pitch = this.pitch;
      this.wrap = base.wrap; this.bottomSlot = base.slot; this.bottomStrip = base.strip;
      this.root.classList.toggle('is-compact', this.compact);
      this.root.style.setProperty('--ht-eff-pitch', this.pitch.toFixed(2));
      this.root.style.setProperty('--ht-eff-band', this.band.toFixed(2));
      this.root.classList.toggle('is-wrap', this.wrap);
      this.root.classList.toggle('has-strip', this.bottomStrip > 0);
      this.root.style.setProperty('--ht-eff-bottom-slot', this.bottomSlot + 'px');
      this.root.style.setProperty('--ht-eff-bottom-strip', this.bottomStrip + 'px');
      this.H = H;
      this.svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
      this.svg.setAttribute('width', W); this.svg.setAttribute('height', H);
      this.stage.style.height = H + 'px';
      if (this.globe) { try { this.globe.setGeometry(W, H - this.bottomStrip, this.cx, this.ballCy, this.Rball, true); } catch (err) { this.globeError(err); this.globe = null; } }
      this.spokes = num(st, '--ht-spokes', 1) > 0;
      this.drawGuides();
      this.render();
    } finally { this.inLayout = false; }
  };

  // Fits the lanes around a globe of radius R(z) = R(1) x z and returns the stage height / wrap state for that globe.
  // Sets this.{W,k,D,theta,pitch,band,compact,Rin,Rout,Raxis,cx,cy,Rball,ballCy,arcMid}.
  P.fitRing = function (st, W, z) {
    var self = this;
    var pitch0 = num(st, '--ht-lane-pitch', 30), band0 = num(st, '--ht-band-width', 14);
    var maxLanes = num(st, '--ht-max-lanes', 99), minPitch = num(st, '--ht-min-lane-pitch', 16);
    var top = num(st, '--ht-top-pad', 34), gap = num(st, '--ht-earth-gap', 26), margin = num(st, '--ht-side-margin', 28);
    // Earth reveal (px of globe shown below its top): the fixed --ht-earth-reveal, or (landscape) a fraction of the stage width.
    var reveal = Math.max(num(st, '--ht-earth-reveal', 200), num(st, '--ht-earth-reveal-w', 0) * W), minPx = num(st, '--ht-min-span-px', 44);
    this.msDensity = num(st, '--ht-ms-min-gap-px', 70);
    this.W = W; this.pitch = pitch0; this.band = band0; this.minPx = minPx;
    this.k = 1; this.D = 0;                     // face-on: circle, no vertical squash
    var cssTheta = clamp(num(st, '--ht-sweep-deg', 74), 10, 125) * Math.PI / 180;
    var wrapMode = cssTheta > Math.PI / 2;     // portrait tablets: the whole Earth inside the ring
    var rw = num(st, '--ht-globe-r-w', 0.70), edge = num(st, '--ht-globe-edge', 27);
    var avail = Math.max(60, W / 2 - margin);   // half-width the ring may use
    var ringFor = function (R) { var Rin = R + gap + self.pitch / 2, Rout = Rin + (self.laneCount - 1) * self.pitch; return { Rin: Rin, Rout: Rout, Raxis: Rout + self.pitch / 2 + 6 }; };
    // globe radius at zoom 1 for the current lane geometry
    var ball1 = function () {
      if (wrapMode) return Math.max(60, avail - (self.laneCount - 1) * self.pitch - self.pitch - 6 - gap);
      if (rw > 0) return Math.max(60, W * rw);
      return Math.max(60, W / 2 - edge);
    };
    var ballR = function () { return Math.max(40, ball1() * z); };
    var thetaFor = function (Raxis) { var q = avail / Raxis; return q >= 0.9999 ? cssTheta : Math.min(cssTheta, Math.asin(clamp(q, 0.2, 1))); };
    this.theta = cssTheta;
    this.laneCount = 4;   // always start from the same state, so a given (width, zoom) gives the same ring however it was reached
    var g;
    for (var pass = 0, prevL = -1, prevP = -1; pass < 6; pass++) {   // until lanes / pitch settle (same result from any start state)
      g = ringFor(ballR()); this.theta = thetaFor(g.Raxis);
      this.computeLanes(g.Rin);
      if (this.laneCount === prevL && this.pitch === prevP) break;
      prevL = this.laneCount; prevP = this.pitch;
      // phone lane collapsing: too many lanes -> squeeze the pitch (selected lane is emphasised in CSS)
      var compact = this.laneCount > maxLanes;
      this.pitch = compact ? Math.max(minPitch, pitch0 * maxLanes / this.laneCount) : pitch0;
      this.band = compact ? Math.max(4, band0 * this.pitch / pitch0) : band0;
    }
    this.compact = this.laneCount > maxLanes;
    g = ringFor(ballR()); this.theta = thetaFor(g.Raxis); this.computeLanes(g.Rin);
    var R = ballR(), pitch = this.pitch;
    this.Rin = g.Rin; this.Rout = g.Rout; this.Raxis = g.Raxis; this.cx = W / 2;
    this.cy = top + g.Raxis + 26;               // ring centre = globe centre; room for tick labels above the engraved ring
    this.arcMid = this.alen((this.Rin + this.Rout) / 2, -this.theta, this.theta);
    this.Rball = R; this.ballCy = this.cy;
    var ballTop = this.cy - R;
    var H = Math.round(ballTop + Math.max(reveal, num(st, '--ht-earth-reveal-frac', 0) * 2 * R));
    var endA = Math.min(this.theta, this.visA(this.Raxis, 0));
    H = Math.max(H, Math.round(this.cy - this.Raxis * Math.cos(endA) + (endA > Math.PI / 2 ? 34 : 24)));
    // wrapping halo (sweep > 90 deg): a free strip under the lane ends for stage controls (the globe zoom pill)
    var wrap = this.theta > Math.PI / 2, slot = wrap ? num(st, '--ht-bottom-slot', 0) : 0;
    // phones (no wrap): an optional strip BELOW the globe holds the globe zoom pill, so it never sits on the Earth
    var strip = wrap ? 0 : num(st, '--ht-bottom-strip', 0);
    return { H: H + slot + strip, wrap: wrap, slot: slot, strip: strip };
  };

  // Minimum on-screen width for short spans is a PIXEL minimum, so in u it depends on the zoom (w).
  // v0.2.1: recomputed for the current w on every frame (widen), so short spans keep a constant pixel
  // width while zooming instead of stretching with the animation and snapping back at the end.
  P.widen = function () {
    var self = this, arcPx = this.alen(this.Rin + 2 * this.pitch, -this.theta, this.theta) || 1;
    var minU = this.minPx / arcPx * this.w;
    this.widenW = this.w; this.minU = minU;
    this.items.forEach(function (it) {
      it.r1 = self.scale.f(it.start); it.r2 = self.scale.f(it.end);
      var c = (it.r1 + it.r2) / 2, m = (it.minDisplayPx ? Math.max(minU * it.minDisplayPx / self.minPx, minU) : minU);
      var half = Math.max((it.r2 - it.r1) / 2, m / 2);
      it.u1 = c - half; it.u2 = c + half; it.widened = half * 2 > (it.r2 - it.r1) + 1e-9;
    });
    this.clipExt();
  };
  P.computeLanes = function (Rin) {
    if (Rin != null) this.Rin = Rin;
    this.widen();
    this.laneCount = Math.max(1, assignLanes(this.items, this.minU * 0.25));
    this.clipExt();
  };
  // wider-range extensions: in u, clipped so they never run into the neighbour in the same lane
  P.clipExt = function () {
    var self = this, minU = this.minU;
    this.items.forEach(function (it) {
      var lo = -Infinity, hi = Infinity, gap = minU * 0.25;
      self.items.forEach(function (o) { if (o !== it && o.lane === it.lane) { if (o.u2 <= it.u1) lo = Math.max(lo, o.u2 + gap); if (o.u1 >= it.u2) hi = Math.min(hi, o.u1 - gap); } });
      it.e1 = it.outerStart != null && it.outerStart < it.start ? Math.max(self.scale.f(it.outerStart), lo) : null;
      it.e2 = it.outerEnd != null && it.outerEnd > it.end ? Math.min(self.scale.f(it.outerEnd), hi) : null;
      if (it.e1 != null && it.e1 >= it.u1) it.e1 = null;
      if (it.e2 != null && it.e2 <= it.u2) it.e2 = null;
    });
  };

  P.ang = function (u) { return -this.theta + (u - this.u0) / this.w * 2 * this.theta; };
  P.pt = function (r, a) { return [this.cx + r * Math.sin(a), this.cy - (r - this.D) * Math.cos(a)]; };
  // v0.2.5: text path for a label on ring r. On the lower part of a wrapping halo (|angle| > 90 deg) the path is
  // reversed so the text never reads upside down; the baseline moves out by about a cap height (capPx) so the
  // glyphs stay on the same side of the lane.
  P.labelArc = function (r, a1, a2, capPx) {
    var mid = (a1 + a2) / 2;
    if (Math.abs(mid) <= Math.PI / 2 + 0.05) return this.arc(r, a1, a2);
    var rr = r + (capPx || this.labelCap()), p = this.pt(rr, a2), q = this.pt(rr, a1);
    return 'M' + p[0].toFixed(1) + ' ' + p[1].toFixed(1) + 'A' + rr.toFixed(1) + ' ' + (rr - this.D).toFixed(1) + ' 0 ' + (a2 - a1 > Math.PI ? 1 : 0) + ' 0 ' + q[0].toFixed(1) + ' ' + q[1].toFixed(1);
  };
  P.labelCap = function () { return this.capPx || (this.capPx = Math.max(7, 0.72 * (parseFloat(getComputedStyle(this.measure).fontSize) || 13))); };
  P.arc = function (r, a1, a2) {
    var p = this.pt(r, a1), q = this.pt(r, a2);
    return 'M' + p[0].toFixed(1) + ' ' + p[1].toFixed(1) + 'A' + r.toFixed(1) + ' ' + (r - this.D).toFixed(1) + ' 0 ' + (a2 - a1 > Math.PI ? 1 : 0) + ' 1 ' + q[0].toFixed(1) + ' ' + q[1].toFixed(1);
  };
  // arc length (px) along lane r between parameter angles a1..a2 (Simpson, 8 steps)
  P.alen = function (r, a1, a2) {
    if (!(a2 > a1)) return 0;
    var ry = r - this.D, f = function (a) { return Math.sqrt(r * r * Math.cos(a) * Math.cos(a) + ry * ry * Math.sin(a) * Math.sin(a)); };
    var n = 8, hh = (a2 - a1) / n, sum = f(a1) + f(a2);
    for (var i = 1; i < n; i++) sum += f(a1 + i * hh) * (i % 2 ? 4 : 2);
    return sum * hh / 3;
  };
  // half the parametric angle that a run of len px centred on angle c covers on lane r (ellipse-aware: the
  // sides of a flattened/tall ring are shorter or longer per radian than the top)
  P.halfAng = function (r, c, len) {
    var ry = r - this.D, sp = Math.sqrt(r * r * Math.cos(c) * Math.cos(c) + ry * ry * Math.sin(c) * Math.sin(c)), h = len / 2 / Math.max(1, sp);
    for (var i = 0; i < 3; i++) { var L = this.alen(r, c - h, c + h); if (L > 0) h *= len / L; }
    return h;
  };
  P.laneR = function (lane) { return this.Rin + lane * this.pitch; };
  // v0.2.5: largest |angle| at which ring r is still inside the stage width (minus pad); PI when the whole ring fits
  // (asin alone capped every halo at 90 deg, so a wrapping portrait halo lost its lower ends).
  P.visA = function (r, pad) { var q = (this.W / 2 - pad) / r; return q >= 1 ? Math.PI : Math.asin(Math.max(0, q)); };
  P.pxToU = function (px) { return px / (this.arcMid || 1) * this.w; };
  P.clampU0 = function (u) { return this.w >= 1 ? clamp(u, 1 - this.w - 0.05, 0.05) : clamp(u, -0.45 * this.w, 1 - 0.55 * this.w); };

  P.drawGuides = function () {
    var g = this.gGuides; while (g.firstChild) g.removeChild(g.firstChild);
    var lim = this.theta * 1.05;
    s('path', { 'class': 'ht-ring-outer', d: this.arc(this.Raxis, -lim, lim) }, g);
    s('path', { 'class': 'ht-ring-outer2', d: this.arc(this.Raxis - 4, -lim, lim) }, g);
    s('path', { 'class': 'ht-guide-inner', d: this.arc(this.Rin - this.pitch / 2 - 4, -lim, lim) }, g);
  };

  /* ---------- per-frame render ---------- */
  P.render = function () {
    var self = this, th = this.theta, lim = th * 1.08;
    if (this.widenW !== this.w) this.widen();
    var focused = document.activeElement;
    this.items.forEach(function (it) {
      var a1 = self.ang(it.u1), a2 = self.ang(it.u2), r = self.laneR(it.lane);
      var inner = Math.min(th * 0.97, self.visA(r, 14));
      var v1 = Math.max(a1, -lim), v2 = Math.min(a2, lim);
      it.visible = v2 > v1;
      it.g.style.display = it.visible ? '' : 'none';
      var c1 = Math.max(a1, -inner), c2 = Math.min(a2, inner), lenPx = self.alen(r, c1, c2);
      var showLink = it.visible && lenPx >= 20;
      it.link.hidden = !showLink;
      if (!it.visible) { it.text.style.display = 'none'; it.phaseLabels.forEach(function (p) { p.text.style.display = 'none'; }); return; }
      var d = self.arc(r, v1, v2);
      it.band.setAttribute('d', d); it.core.setAttribute('d', d); it.path.setAttribute('d', d);
      var mid = (c1 + c2) / 2, medA = showLink ? mid : null, medHalf = 22 / r;
      // phases (sub-bands); their labels are placed later, in placeLabels()
      it.phaseGeom = (it.phases || []).map(function (ph, k) {
        var p1 = Math.max(self.ang(self.scale.f(ph.start)), -lim), p2 = Math.min(self.ang(self.scale.f(ph.end)), lim);
        var el = it.phaseEls[k];
        if (p2 <= p1) { el.removeAttribute('d'); return null; }
        el.setAttribute('d', self.arc(r, p1, p2));
        return [Math.max(p1, -inner), Math.min(p2, inner)];
      });
      // wider dating range: dashed extensions beyond the firm span
      [[it.e1, it.u1], [it.u2, it.e2]].forEach(function (e, k) {
        var el = it.extEls[k];
        if (e[0] == null || e[1] == null) { el.removeAttribute('d'); return; }
        var x1 = Math.max(self.ang(e[0]), -lim), x2 = Math.min(self.ang(e[1]), lim);
        if (x2 > x1) el.setAttribute('d', self.arc(r, x1, x2)); else el.removeAttribute('d');
      });
      // approximate ends: hatched caps
      var fz = Math.min((a2 - a1) * 0.12, 36 / r);
      [[it.startApprox, a1, a1 + fz], [it.endApprox, a2 - fz, a2]].forEach(function (f, k) {
        var e = it.fuzzEls[k], f1 = Math.max(f[1], -lim), f2 = Math.min(f[2], lim);
        if (f[0] && f2 > f1) e.setAttribute('d', self.arc(r, f1, f2)); else e.removeAttribute('d');
      });
      // center medallion
      if (showLink) { var p = self.pt(r, mid); it.mxy = p; it.link.style.transform = 'translate(' + p[0].toFixed(1) + 'px,' + p[1].toFixed(1) + 'px)'; }
      it.lg = { r: r, c1: c1, c2: c2, mid: mid, inner: inner, a1: a1, a2: a2, showLink: showLink };   // for placeLabels()
    });
    // milestone marker positions for the selected civ come first: they win over neighbours' medallions
    var msMin = this.compact ? 14 : 18, sel = this.selected, selPts = [];
    var ownClear = ((this.compact ? 30 : 34) + msMin) / 2 + 2;
    var msGeom = function (it) {
      var r = self.laneR(it.lane), a1 = self.ang(it.u1), a2 = self.ang(it.u2), inner = Math.min(th * 0.97, self.visA(r, 10));
      return { r: r, lo: Math.max(a1, -inner), hi: Math.min(a2, inner), spanPx: self.alen(r, a1, a2) };
    };
    if (sel && sel.visible && sel.msEls) {
      var sg = msGeom(sel), own = sel.link.hidden || !sel.mxy ? [] : [sel.mxy];
      sel.msEls.forEach(function (x) {
        var a = self.ang(self.scale.f(x.m.year)), p = (a >= sg.lo && a <= sg.hi) ? self.pt(sg.r, a) : null;
        if (p && (selPts.some(function (q) { return Math.abs(q[0] - p[0]) < msMin && Math.abs(q[1] - p[1]) < msMin; }) ||
          own.some(function (q) { return Math.abs(q[0] - p[0]) < ownClear && Math.abs(q[1] - p[1]) < ownClear; }))) p = null;   // keep clear of the civ's own medallion (tap target)
        x.p = p; if (p) selPts.push(p);
      });
    }
    // medallions: avoid overlapping targets (selected first, then priority civs, then longest visible)
    var placed = [], minD = this.compact ? 30 : 34, msClear = (minD + msMin) / 2;
    this.items.filter(function (it) { return it.visible && !it.link.hidden; }).sort(function (a, b) {
      return (b === self.selected) - (a === self.selected) || (a.priority || 99) - (b.priority || 99) || (b.u2 - b.u1) - (a.u2 - a.u1);
    }).forEach(function (it) {
      if (!it.mxy) return;
      var x = it.mxy[0], y = it.mxy[1];   // (style.transform reads back normalized, so keep the numbers)
      var clash = function (x, y) { return placed.some(function (q) { return Math.abs(q[0] - x) < minD && Math.abs(q[1] - y) < minD; }) ||
        selPts.some(function (q) { return Math.abs(q[0] - x) < msClear && Math.abs(q[1] - y) < msClear; }); };
      var hit = clash(x, y);
      // v0.2.5: before hiding a medallion that collides at the span's midpoint, slide it along its own span
      // (tight lane pitch in wrap/compact mode puts neighbouring lanes' midpoints close together)
      if (hit && it !== self.selected && it.lg) {
        var g = it.lg, pad = 14 / g.r, lo = g.c1 + pad, hi = g.c2 - pad;
        [0.3, -0.3, 0.6, -0.6, 0.85, -0.85].some(function (f) {
          var a = g.mid + f * (hi - lo) / 2; if (a < lo || a > hi) return false;
          var p = self.pt(g.r, a); if (clash(p[0], p[1])) return false;
          x = p[0]; y = p[1]; it.mxy = p; g.mid = a; hit = false;
          it.link.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px)'; return true;
        });
      }
      if (hit && it !== self.selected) it.link.hidden = true;
      else placed.push([x, y]);
    });
    // milestones: shown for the selected civ, or (markers only) when zoomed in far enough that they have room
    var msPlaced = placed.concat(selPts), selShown = [];
    this.items.forEach(function (it) {
      if (!it.msEls || !it.msEls.length) return;
      var isSel = it === sel, g = msGeom(it), on = it.visible && (isSel || g.spanPx / it.msEls.length >= self.msDensity);
      it.msEls.forEach(function (x) {
        var p = null;
        if (on && isSel) p = x.p;
        else if (on) {
          var a = self.ang(self.scale.f(x.m.year));
          if (a >= g.lo && a <= g.hi) { p = self.pt(g.r, a); if (msPlaced.some(function (q) { return Math.abs(q[0] - p[0]) < msMin && Math.abs(q[1] - p[1]) < msMin; })) p = null; else msPlaced.push(p); }
        }
        x.el.hidden = !p; x.lab.hidden = true; x.el.classList.remove('has-label'); x.shown = p;
        if (!p) return;
        x.el.style.transform = 'translate(' + p[0].toFixed(1) + 'px,' + p[1].toFixed(1) + 'px)';
        if (isSel) selShown.push(x);
      });
    });
    this.placeLabels(placed, msPlaced);
    this.placeMsLabels(selShown, placed, msPlaced);
    this.msCardPlace();
    // rings
    var ring = function (el, it) {
      if (it && it.visible) { el.setAttribute('d', it.path.getAttribute('d')); el.style.display = ''; } else el.style.display = 'none';
    };
    ring(this.ringSel, this.selected);
    var fi = focused && focused.classList && focused.classList.contains('ht-span') && focused.matches(':focus-visible') ? this.byId(focused.getAttribute('data-id')) : null;
    ring(this.ringFocus, fi);
    this.drawTicks();
  };

  /* ---------- civ + phase names: collision-aware placement (v0.2.5) ----------
     Runs after the medallions and milestone markers are placed. Each candidate position for a curved name (left
     of its medallion, right of it, just past the centre for short spans) is sampled along the glyph centre line and
     rejected if it comes within reach of a shown medallion, a milestone marker or an already placed name. Civ names
     go first (selected, then priority, then longest), then phase names. A name that fits nowhere is hidden; the civ
     keeps its accessible name, list entry and medallion. */
  P.placeLabels = function (medallions, markers) {
    var self = this, occ = [], cap = this.labelCap(), off = this.labelOff();
    var medR = (this.compact ? 11 : 13) + 3;
    medallions.forEach(function (q) { occ.push([q[0], q[1], medR]); });
    markers.forEach(function (q) { occ.push([q[0], q[1], 8]); });
    // glyph centre line of a name centred on [b1,b2] of ring rr, tw px wide; returns sample points or null if it collides
    var probe = function (rr, b1, b2, tw, half) {
      var rc = rr + half, m = (b1 + b2) / 2, hw = self.halfAng(rc, m, tw), pts = [], n = Math.max(2, Math.ceil(tw / 7));
      if (m - hw < b1 - 1e-6 || m + hw > b2 + 1e-6) return null;
      for (var i = 0; i <= n; i++) { var p = self.pt(rc, m - hw + 2 * hw * i / n); pts.push(p);
        for (var j = 0; j < occ.length; j++) { var o = occ[j], dx = o[0] - p[0], dy = o[1] - p[1]; if (dx * dx + dy * dy < (o[2] + half) * (o[2] + half)) return null; } }
      return pts;
    };
    var commit = function (pts, half) { pts.forEach(function (p) { occ.push([p[0], p[1], half]); }); };
    var order = this.items.filter(function (it) { return it.visible && it.lg; }).sort(function (a, b) {
      return (b === self.selected) - (a === self.selected) || (a.priority || 99) - (b.priority || 99) || (b.u2 - b.u1) - (a.u2 - a.u1);
    });
    order.forEach(function (it) {
      var g = it.lg, r = g.r, rr = r + off, gap = 20 / r, mid = g.mid, names = [it.name], half = cap / 2 + 1;
      if (it.shortName && it.shortName !== it.name) names.push(it.shortName);
      var ranges = [[g.c1 + 6 / r, mid - gap], [mid + gap, g.c2 - 6 / r]], best = null;
      for (var k = 0; k < ranges.length && !best; k++) for (var n = 0; n < names.length && !best; n++) {
        var tw = self.textW(names[n]) + 4, R = ranges[k];
        if (self.alen(rr, R[0], R[1]) <= tw + 2) continue;
        // slide along the range: centred first, then towards each end, so a near-miss with a neighbour can dodge it
        var span = R[1] - R[0], tA = (tw + 2) / rr, slack = span - tA;
        [0, -0.5, 0.5, -1, 1].some(function (f) {
          var c = (R[0] + R[1]) / 2 + f * slack / 2, h = Math.max(self.halfAng(rr, c, tw + 2), self.halfAng(rr + half * 2, c, tw + 2));
          c = clamp(c, R[0] + h, R[1] - h); if (R[1] - R[0] < 2 * h) return false;
          var b1 = c - h, b2 = c + h, pts = probe(rr, b1, b2, tw, half);
          if (pts) best = { name: names[n], b1: b1, b2: b2, pts: pts }; return !!best;
        });
      }
      if (!best && (it.widened || (g.a1 >= -g.inner && g.a2 <= g.inner))) {   // short span: just past the centre
        var nm = it.shortName || it.name, tw2 = self.textW(nm) + 4, h2 = self.halfAng(rr, mid + gap + tw2 / rr / 2, tw2 + 4), b1 = mid + gap, b2 = b1 + 2 * h2, pts = probe(rr, b1, b2, tw2, half);
        if (pts) best = { name: nm, b1: b1, b2: b2, pts: pts };
      }
      if (best) { it.tp.textContent = best.name; it.labelPath.setAttribute('d', self.labelArc(rr, best.b1, best.b2)); it.text.style.display = ''; commit(best.pts, half); }
      else it.text.style.display = 'none';
    });
    order.forEach(function (it) {
      var g = it.lg, r = g.r, rr = r - 13, medHalf = 22 / r, medA = g.showLink && !it.link.hidden ? g.mid : null;
      (it.phases || []).forEach(function (ph, k) {
        var lab = it.phaseLabels[k], q = it.phaseGeom && it.phaseGeom[k];
        if (!q || q[1] <= q[0]) { lab.text.style.display = 'none'; return; }
        var pw = self.textW(ph.name, 'ht-phase-label') + 4, half = 4.5, ranges = [q];
        if (medA != null && medA > q[0] - medHalf && medA < q[1] + medHalf) ranges = [[q[0], Math.min(q[1], medA - medHalf)], [Math.max(q[0], medA + medHalf), q[1]]];
        ranges.sort(function (x, y) { return (y[1] - y[0]) - (x[1] - x[0]); });
        var done = ranges.some(function (R) {
          if (R[1] <= R[0] || self.alen(rr, R[0], R[1]) <= pw + 12) return false;
          var pts = probe(rr, R[0], R[1], pw, half); if (!pts) return false;
          lab.path.setAttribute('d', self.labelArc(rr, R[0], R[1], 7)); lab.text.style.display = ''; commit(pts, half); return true;
        });
        if (!done) lab.text.style.display = 'none';
      });
    });
  };

  /* ---------- milestone labels: collision-aware placement ----------
     Candidates around each marker (above on the outer side, then below; centred, then left/right-
     anchored), clamped inside the stage. A label that collides with another label, a medallion or a
     marker is dropped; its marker stays (with its accessible name) and the label appears on hover/focus. */
  P.msLabelW = function (x) {
    var key = 'ms|' + x.lab.textContent;
    if (this.widths[key] == null) {
      var c = this.msCtx || (this.msCtx = document.createElement('canvas').getContext('2d'));
      var cs = getComputedStyle(x.lab); c.font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
      var ls = parseFloat(cs.letterSpacing) || 0, t = x.lab.textContent;
      this.widths[key] = c.measureText(t).width + ls * t.length + 8 + 2;   // + padding + rounding slack
    }
    return this.widths[key];
  };
  P.msLabelBox = function (x, p, k) {
    var W = this.W, maxW = Math.min(this.compact || W < 600 ? W * 0.62 : 320, W - 8), lw = Math.min(maxW, this.msLabelW(x)), lh = 14;
    var rows = [-24, -40, -56, 11, 27], anchors = [-lw / 2, -lw + 8, -8];
    var dy = rows[Math.floor(k / 3)], dx = anchors[k % 3];
    if (dy == null) return null;
    var bx = clamp(p[0] + dx, 4, W - 4 - lw), by = clamp(p[1] + dy, 2, this.H - (this.bottomStrip || 0) - lh - 2);
    return [bx, by, lw, lh];
  };
  P.placeMsLabels = function (list, medallions, markers) {
    var self = this, boxes = [], budget = this.compact || this.W < 600 ? 4 : 10, pad = 3;
    var obst = medallions.map(function (q) { return [q[0] - 15, q[1] - 15, 30, 30]; })
      .concat(markers.map(function (q) { return [q[0] - 7, q[1] - 7, 14, 14]; }));
    if (list.length) {   // curved civ/phase names drawn in the SVG are obstacles too (short ones; long arcs would block everything)
      var sr = this.stage.getBoundingClientRect();
      // v0.2.5: so are the date labels on the ring, the globe's pin label and any stage control (e.g. the globe zoom slider)
      Array.prototype.forEach.call(this.stage.querySelectorAll('.ht-tick-label, .ht-pin, .ht-terr-chip, .hg-zoom'), function (e) {
        if (e.hidden) return; var r = e.getBoundingClientRect(); if (r.width) obst.push([r.left - sr.left, r.top - sr.top, r.width, r.height]);
      });
      Array.prototype.forEach.call(this.gLabels.querySelectorAll('text'), function (t) {
        if (t.style.display === 'none') return; var r = t.getBoundingClientRect();
        if (r.width && r.width < 240 && r.height < 60) obst.push([r.left - sr.left, r.top - sr.top, r.width, r.height]);
      });
    }
    var hit = function (b, arr) { return arr.some(function (o) { return b[0] < o[0] + o[2] + pad && o[0] < b[0] + b[2] + pad && b[1] < o[1] + o[3] + 1 && o[1] < b[1] + b[3] + 1; }); };
    list.forEach(function (x) {
      if (boxes.length >= budget) return;
      for (var k = 0, b; (b = self.msLabelBox(x, x.shown, k)); k++) {
        if (!hit(b, boxes) && !hit(b, obst)) { boxes.push(b); self.showMsLabel(x, b); return; }
      }
    });
  };
  P.showMsLabel = function (x, b, lab) {
    lab = lab || x.lab; lab.hidden = false; lab.style.maxWidth = b[2] + 'px';
    lab.style.transform = 'translate(' + b[0].toFixed(1) + 'px,' + b[1].toFixed(1) + 'px)';
    if (lab === x.lab) x.el.classList.add('has-label');
  };
  P.labelOff = function () { return this.compact ? this.pitch / 2 - 1 : 8; };
  P.textW = function (str, cls) {
    var key = (cls || '') + '|' + str;
    if (this.widths[key] == null) {
      this.measure.setAttribute('class', cls || 'ht-label'); this.measure.textContent = str;
      this.widths[key] = this.measure.getComputedTextLength() || str.length * 7;
    }
    return this.widths[key];
  };

  P.drawTicks = function () {
    var g = this.gAxis, self = this; while (g.firstChild) g.removeChild(g.firstChild);
    var th = this.theta, uA = this.u0, uB = this.u0 + this.w;
    var yA = Math.max(this.d0, this.scale.inv(Math.max(0, uA))), yB = Math.min(this.d1, this.scale.inv(Math.min(1, uB)));
    var arcPx = this.alen(this.Raxis, -th, th), steps = [10, 25, 50, 100, 250, 500, 1000, 2000, 5000];
    var major = 500;
    for (var i = 0; i < steps.length; i++) { var n = (yB - yA) / steps[i]; if (arcPx / n >= 90) { major = steps[i]; break; } }
    var minor = major >= 500 ? major / 5 : major / 5;
    var ticks = [], start = Math.ceil(yA / minor) * minor;
    for (var y = start; y <= yB; y += minor) ticks.push(y);
    var lastLabelA = -Infinity, spoke = this.spokes;
    ticks.forEach(function (y) {
      var a = self.ang(self.scale.f(y)); if (a < -th * 1.02 || a > th * 1.02) return;
      var isMajor = Math.abs(y % major) < 1e-6;
      var p = self.pt(self.Raxis, a), q = self.pt(self.Raxis + (isMajor ? 10 : 5), a);
      s('line', { x1: p[0].toFixed(1), y1: p[1].toFixed(1), x2: q[0].toFixed(1), y2: q[1].toFixed(1), 'class': isMajor ? 'ht-tick ht-tick-major' : 'ht-tick' }, g);
      // v0.2.5: faint year spokes run from each major tick down through the lanes to the inner guide, so a span
      // can be read against the dates on the ring (every lane shares the tick's angle, and that line is straight).
      if (isMajor && spoke) { var s0 = self.pt(self.Rin - self.pitch / 2 - 4, a); s('line', { x1: s0[0].toFixed(1), y1: s0[1].toFixed(1), x2: p[0].toFixed(1), y2: p[1].toFixed(1), 'class': 'ht-spoke' }, g); }
      if (isMajor && self.alen(self.Raxis, lastLabelA, a) > 64 || isMajor && lastLabelA === -Infinity) {
        var rot = Math.atan2((self.Raxis - self.D) * Math.sin(a), self.Raxis * Math.cos(a)) * 180 / Math.PI, flip = Math.abs(rot) > 95;
        if (flip) rot += rot > 0 ? -180 : 180;   // lower half of a wrapping halo: keep the date upright
        var t = self.pt(self.Raxis + (flip ? 26 : 18), a);
        // v0.2.5: skip a date that would be cut off by the stage edge (e.g. at the ends of a panned phone window)
        var rr = rot * Math.PI / 180, tw = self.textW(self.fmtYear(y), 'ht-tick-label'), ext = Math.abs(Math.cos(rr)) * tw / 2 + Math.abs(Math.sin(rr)) * 6;
        if (t[0] - ext < 1 || t[0] + ext > self.W - 1) return;
        lastLabelA = a;
        var tx = s('text', { 'class': 'ht-tick-label', x: t[0].toFixed(1), y: t[1].toFixed(1), 'text-anchor': 'middle',
          transform: 'rotate(' + rot.toFixed(2) + ' ' + t[0].toFixed(1) + ' ' + t[1].toFixed(1) + ')' }, g);
        tx.textContent = self.fmtYear(y);
      }
    });
  };

  P.byId = function (id) { for (var i = 0; i < this.items.length; i++) if (this.items[i].id === id) return this.items[i]; return null; };

  /* ---------- motion ---------- */
  P.animateTo = function (u0, w) {
    var self = this; w = w == null ? this.w : w;
    var t0 = this.clampU0Target(u0, w);
    cancelAnimationFrame(this.raf); this.stopInertia();
    this.anim = { u0: t0, w: w }; this.updateZoomBtns(w);
    if (this.reduced && this.reduced.matches) { this.w = w; this.u0 = t0; this.anim = null; this.afterZoom(); this.render(); return; }
    var su = this.u0, sw = this.w, start = performance.now(), dur = 320;
    var step = function (now) {
      var k = easeInOut(Math.min(1, (now - start) / dur));
      self.u0 = su + (t0 - su) * k; var nw = sw + (w - sw) * k;
      if (nw !== self.w) { self.w = nw; }
      self.render();
      if (k < 1) self.raf = requestAnimationFrame(step); else { self.anim = null; self.afterZoom(); self.announceView(); }
    };
    this.raf = requestAnimationFrame(step);
  };
  P.clampU0Target = function (u, w) { var ow = this.w; this.w = w; var r = this.clampU0(u); this.w = ow; return r; };
  P.afterZoom = function () {
    if (this.lanesForW !== this.w) { this.lanesForW = this.w; var lc = this.laneCount; this.computeLanes(this.Rin); if (lc !== this.laneCount) this.layout(); else this.render(); }
  };
  P.panBy = function (du, animate) { if (animate) this.animateTo(this.u0 + du); else { this.u0 = this.clampU0(this.u0 + du); this.render(); this.announceView(); } };
  // v0.2.1: repeated clicks / a burst of Ctrl+wheel events compound on the animation TARGET (not the
  // half-finished frame), always about the same centre, and stay inside [ZOOM_MIN, ZOOM_MAX].
  P.ZOOM_MIN = 0.03; P.ZOOM_MAX = 1.1;
  P.zoom = function (f) {
    var t = this.anim || { u0: this.u0, w: this.w }, c = t.u0 + t.w / 2, nw = clamp(t.w * f, this.ZOOM_MIN, this.ZOOM_MAX);
    if (Math.abs(nw - t.w) < 1e-9) { this.updateZoomBtns(nw); return; }
    this.animateTo(c - nw / 2, nw);
  };
  P.updateZoomBtns = function (w) {
    w = w == null ? (this.anim ? this.anim.w : this.w) : w;
    if (this.zoomInBtn) this.zoomInBtn.setAttribute('aria-disabled', String(w <= this.ZOOM_MIN + 1e-6));
    if (this.zoomOutBtn) this.zoomOutBtn.setAttribute('aria-disabled', String(w >= this.ZOOM_MAX - 1e-6));
  };
  // zoom so the item's real span (not its widened minimum) fills most of the halo
  P.zoomToItem = function (it) {
    it = typeof it === 'string' ? this.byId(it) : it; if (!it) return;
    var a = this.scale.f(it.start), b = this.scale.f(it.end), w = clamp((b - a) * 1.5, this.ZOOM_MIN, this.ZOOM_MAX);
    if (this.selected !== it) this.select(it, { silent: true });
    this.animateTo((a + b) / 2 - w / 2, w);
  };
  P.panToYear = function (y) { this.animateTo(this.scale.f(y) - this.w / 2); };
  P.setScale = function (cfg) {
    var cy = this.scale.inv(this.u0 + this.w / 2);
    this.scaleCfg = cfg; this.scale = makeScale(cfg, this.d0, this.d1);
    this.u0 = this.clampU0(this.scale.f(cy) - this.w / 2); this.layout();
  };
  P.ensureVisible = function (it, instant) {
    var a = it.u1, b = it.u2, w = this.w;
    if (a >= this.u0 + 0.06 * w && b <= this.u0 + 0.94 * w) return;
    var to = b - a < 0.88 * w ? (a + b) / 2 - w / 2 : a - 0.06 * w;
    if (instant) { this.stopAnim(); this.stopInertia(); this.u0 = this.clampU0Target(to, this.w); this.render(); this.announceView(); }
    else this.animateTo(to);
  };
  P.stopInertia = function () { cancelAnimationFrame(this.iraf); this.iraf = null; };
  P.stopAnim = function () { cancelAnimationFrame(this.raf); if (this.anim) { this.anim = null; this.afterZoom(); } };
  P.announceView = function () {
    var self = this; clearTimeout(this.annT);
    this.annT = setTimeout(function () {
      var a = Math.max(self.d0, self.scale.inv(Math.max(0, self.u0))), b = Math.min(self.d1, self.scale.inv(Math.min(1, self.u0 + self.w)));
      var n = self.items.filter(function (i) { return i.visible; }).length;
      self.say('Showing about ' + self.fmtYear(a) + ' to ' + self.fmtYear(b) + '. ' + n + ' civilizations in view.');
    }, 700);
  };
  P.say = function (msg) { var l = this.live; l.textContent = ''; setTimeout(function () { l.textContent = msg; }, 30); };

  /* ---------- selection & focus ---------- */
  P.select = function (id, opts) {
    var it = typeof id === 'string' ? this.byId(id) : id, self = this;
    if (!(opts && opts.keepMs) && this.msPanel) this.msPanel.hidden = true;
    if (this.selected) this.selected.path.setAttribute('aria-selected', 'false'), this.selected.g.classList.remove('is-selected'), this.selected.link.classList.remove('is-selected');
    this.selected = it || null;
    if (!it) { this.detail.hidden = true; this.root.classList.remove('has-selection'); this.render(); if (this.globe) this.globe.focus(null);
      this.setTerr(null);
      // v0.2.1: deselect is announced too (detail.item = null) so page themes can reset
      this.root.dispatchEvent(new CustomEvent('halo-timeline:select', { bubbles: true, detail: { item: null, timeline: this } })); return; }
    it.path.setAttribute('aria-selected', 'true'); it.g.classList.add('is-selected'); it.link.classList.add('is-selected');
    this.root.classList.add('has-selection');
    this.fillDetail(it); this.ensureVisible(it); this.render();
    if (this.globe) this.globe.focus(this.locs(it), it.shortName || it.name);
    this.setTerr(it, null);
    if (!(opts && opts.silent)) this.say('Selected ' + it.name + ', ' + this.fmtRange(it, true) + '. Details shown below the timeline.');
    this.root.dispatchEvent(new CustomEvent('halo-timeline:select', { bubbles: true, detail: { item: it, timeline: this } }));
  };
  // Territory on the globe (v0.2.1, optional). Data: window.HALO_TERRITORY[civId] =
  //   {peak:{territoryId}, byMs:{milestoneId: territoryId}, territories:[{id, year, yearEnd, label, kind, confidence,
  //    notes, geometry, subdivisions?, places?}], attribution}   (built by tools/build_territory.py)
  // Shows the civ's PEAK shape on select, the milestone's shape when a milestone is picked; null hides it.
  // Returns the territory shown (or null).
  var KIND = { 'controlled': 'controlled territory', 'cultural-area': 'cultural area, not a single state', 'fragmented': 'fragmented: several polities' };
  P.setTerr = function (it, m) {
    var all = global.HALO_TERRITORY, T = it && all && all[it.id], cap = this.terrCap, self = this;
    var tid = T && ((m && T.byMs && T.byMs[m.id]) || (T.peak && T.peak.territoryId)), t = null;
    if (T) for (var i = 0; i < T.territories.length; i++) if (T.territories[i].id === tid) t = T.territories[i];
    if (this.globe && this.globe.setTerritory) this.globe.setTerritory(t);
    if (!cap) return t;
    if (!t) { cap.hidden = true; cap.innerHTML = ''; this.root.classList.remove('has-territory'); return null; }
    cap.innerHTML = ''; cap.hidden = false; this.root.classList.add('has-territory');
    var top = h('p', { 'class': 'ht-terr-head' }, cap);
    h('span', { 'class': 'ht-terr-badge' }, top, 'Approximate borders');
    if (t.id === (T.peak && T.peak.territoryId) && !(m && T.byMs && T.byMs[m.id])) h('span', { 'class': 'ht-terr-peak' }, top, 'Peak');
    h('span', { 'class': 'ht-terr-label' }, top, noIds(t.label));
    var yrs = t.year != null ? this.fmtYear(t.year) + (t.yearEnd != null && t.yearEnd !== t.year ? ' – ' + this.fmtYear(t.yearEnd) : '') : '';
    var meta = h('p', { 'class': 'ht-terr-meta' }, cap, [yrs, KIND[t.kind] || t.kind].filter(Boolean).join(' · '));
    if (t.confidence) h('span', { 'class': 'ht-terr-conf', 'data-level': t.confidence }, meta, 'Confidence: ' + t.confidence);
    if (t.notes) {
      var dn = h('details', { 'class': 'ht-terr-notes' }, cap); h('summary', null, dn, 'About this shape'); h('p', null, dn, noIds(t.notes));
    }
    if ((t.places || []).some(function (q) { return q.approx; })) h('p', { 'class': 'ht-terr-approx' }, cap, '\u2248 on the globe = approximate place; its period name is not yet sourced.');
    if (T.attribution) h('p', { 'class': 'ht-terr-attr' }, cap, T.attribution);
    return t;
  };
  // pins: locations[] (first = primary) or the single location
  P.locs = function (it) {
    var L = (it.locations && it.locations.length ? it.locations : (it.location ? [it.location] : [])).filter(function (l) { return l && isFinite(l.lat) && isFinite(l.lon); });
    var pi = 0; L.forEach(function (l, i) { if (l.primary) pi = pi || i; });
    return pi ? [L[pi]].concat(L.slice(0, pi), L.slice(pi + 1)) : L;
  };
  P.fillDetail = function (it) {
    var d = this.detail, self = this; d.innerHTML = ''; d.hidden = false;
    var kick = h('p', { 'class': 'ht-detail-kicker' }, d, 'Selected' + (it.priority ? ' · Priority ' + it.priority : ''));
    h('h' + this.hl, { id: this.uid + '-dt', 'class': 'ht-detail-title' }, d, it.name);
    var L = this.locs(it), loc = L.length ? ' · ' + (L[0].approx ? 'approx. ' : '') + fmtLat(L[0].lat) + ' ' + fmtLon(L[0].lon) : '';
    h('p', { 'class': 'ht-detail-dates' }, d, (it.dateLabel || this.fmtRange(it)) + loc);
    if (this.hasOuter(it)) h('p', { 'class': 'ht-detail-outer' }, d, 'Wider dating: ' + this.fmtOuter(it) + (it.outerNote ? '. ' + it.outerNote : ''));
    else if (it.outerNote) h('p', { 'class': 'ht-detail-outer' }, d, 'Dating note: ' + it.outerNote);
    if (it.region) h('p', { 'class': 'ht-detail-region' }, d, it.region);
    if (L.length > 1) h('p', { 'class': 'ht-detail-pins' }, d, 'Pins: ' + L.map(function (l) { return (l.label || '') + ' ' + (l.approx ? 'approx. ' : '') + fmtLat(l.lat) + ' ' + fmtLon(l.lon); }).join(' · '));
    if (it.summary) h('p', { 'class': 'ht-detail-summary' }, d, it.summary);
    if (it.uncertaintyLabel) {
      var det = h('details', { 'class': 'ht-detail-more' }, d); h('summary', null, det, 'Dating notes');
      h('p', null, det, it.uncertaintyLabel);
    }
    if (it.sources && it.sources.length) {
      var sd = h('details', { 'class': 'ht-detail-more' }, d); h('summary', null, sd, 'Sources (' + it.sources.length + ')');
      var ul = h('ul', null, sd);
      it.sources.forEach(function (src) { var li = h('li', null, ul); h('a', { href: src.url, rel: 'noopener' }, li, src.title); if (src.type) h('span', { 'class': 'ht-src-type' }, li, ' (' + src.type + ')'); });
    }
    if (it.msEls && it.msEls.length) {   // every milestone stays reachable even when its marker/label is crowded out
      var md = h('details', { 'class': 'ht-detail-more ht-detail-ms' }, d); h('summary', null, md, 'Milestones (' + it.msEls.length + ')');
      var zb = h('button', { type: 'button', 'class': 'ht-btn ht-ms-zoom' }, md, 'Zoom to milestones');
      zb.addEventListener('click', function () { self.zoomToItem(it); });
      var mol = h('ol', { 'class': 'ht-ms-list' }, md);
      it.msEls.forEach(function (x) {
        var b = h('button', { type: 'button', 'class': 'ht-ms-list-btn' }, h('li', null, mol), self.fmtMs(x.m) + ' — ' + x.m.title);
        b.addEventListener('click', function () { self.showMilestone(it, x.m, b); self.msPanel.scrollIntoView && self.msPanel.scrollIntoView({ block: 'nearest' }); });
      });
    }
    var row = h('div', { 'class': 'ht-cta-row' }, d);
    var sb = h('button', { type: 'button', 'class': 'ht-story-btn', 'aria-haspopup': 'dialog' }, row, 'Story');
    sb.setAttribute('aria-label', 'Story: ' + it.name);
    sb.addEventListener('click', function () { self.openStory(it, sb); });
    h('a', { 'class': 'ht-cta', href: it.url }, row, 'Open the ' + (it.shortName || it.name) + ' page');
  };
  // v0.2.2 safety net: the build already swaps milestone ids for titles; never show a raw id if one slips through
  function noIds(s) { return String(s || '').replace(/\bms-[A-Za-z0-9][A-Za-z0-9-]*[A-Za-z0-9]/g, 'another milestone'); }
  function fmtLat(v) { return Math.abs(v).toFixed(2) + '°' + (v >= 0 ? 'N' : 'S'); }
  function fmtLon(v) { return Math.abs(v).toFixed(2) + '°' + (v >= 0 ? 'E' : 'W'); }
  HaloTimeline.fmtLat = fmtLat; HaloTimeline.fmtLon = fmtLon;

  /* ---------- Story pop-up (holographic bubble): accessible modal dialog ---------- */
  P.openStory = function (it, opener) {
    var self = this, dlg = this.storyDlg;
    if (!dlg) {
      dlg = this.storyDlg = h('div', { 'class': 'ht-story', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': this.uid + '-story-t', hidden: '' }, this.root);
      dlg.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { e.preventDefault(); self.closeStory(); return; }
        if (e.key !== 'Tab') return;
        var f = Array.prototype.filter.call(dlg.querySelectorAll('a[href],button'), function (x) { return x.offsetParent !== null; });
        if (!f.length) return; var first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      });
      dlg.addEventListener('click', function (e) { if (e.target === dlg) self.closeStory(); });
    }
    dlg.innerHTML = '';
    var box = h('div', { 'class': 'ht-story-box' }, dlg);
    var x = h('button', { type: 'button', 'class': 'ht-story-close', 'aria-label': 'Close story' }, box, '×');
    x.addEventListener('click', function () { self.closeStory(); });
    h('h2', { id: this.uid + '-story-t', 'class': 'ht-story-title' }, box, it.shortName || it.name);
    var qs = (it.quotes || []).slice(0, 3);
    if (qs.length) {
      var ul = h('ul', { 'class': 'ht-story-quotes', 'aria-label': 'Famous quotes' }, box);
      qs.forEach(function (q) {
        var li = h('li', { 'class': q.placeholder ? 'is-placeholder' : null }, ul), fig = h('figure', null, li);
        h('blockquote', null, fig, q.text);
        var cap = h('figcaption', null, fig, '— ' + [q.author, q.source, q.year != null ? self.fmtYear(q.year) : null].filter(Boolean).join(', '));
        if (q.tag) h('span', { 'class': 'ht-q-tag', title: { P: 'Primary source', O: 'Outsider account', M: 'Modern source' }[q.tag] || '' }, cap, ' [' + q.tag + ']');
        if (q.verified === false) h('span', { 'class': 'ht-q-unverified' }, cap, ' · unverified');
      });
    }
    h('a', { 'class': 'ht-cta', href: it.url }, box, 'Read the full story');
    this.storyOpener = opener || document.activeElement;
    dlg.hidden = false; document.documentElement.classList.add('ht-story-open');
    x.focus();
  };
  P.closeStory = function () {
    if (!this.storyDlg || this.storyDlg.hidden) return;
    this.storyDlg.hidden = true; document.documentElement.classList.remove('ht-story-open');
    if (this.storyOpener && this.storyOpener.focus) this.storyOpener.focus();
  };

  P.setRoving = function (it) {
    if (this.roving && this.roving !== it) { this.roving.path.setAttribute('tabindex', '-1'); this.roving.link.setAttribute('tabindex', '-1'); }
    this.roving = it; it.path.setAttribute('tabindex', '0'); it.link.setAttribute('tabindex', '0');
  };
  P.focusItem = function (it) {
    if (!it) return; this.setRoving(it);
    // an off-window span has no geometry yet and cannot take focus: jump there instead of animating
    this.ensureVisible(it, !it.visible); this.render(); it.path.focus({ preventScroll: true });
  };
  P.neighbor = function (it, dir) {
    var c = (it.u1 + it.u2) / 2, cands = this.items.filter(function (o) { return o.lane === it.lane + dir; });
    if (!cands.length) return null;
    cands.sort(function (a, b) { return Math.abs((a.u1 + a.u2) / 2 - c) - Math.abs((b.u1 + b.u2) / 2 - c); });
    var over = cands.filter(function (o) { return o.u1 <= c && o.u2 >= c; });
    return over[0] || cands[0];
  };

  /* ---------- events ---------- */
  P.bind = function () {
    var self = this, st = this.stage;
    // v0.7: the ring is derived from the globe, so every size change re-runs layout(): stage resize (ResizeObserver),
    // window resize / orientation change / pixel-ratio change (key check), and every globe zoom step (globe.onZoom).
    var lw = 0, lk = '', fit = function () {
      var key = st.clientWidth + '|' + global.innerWidth + '|' + (global.devicePixelRatio || 1) + '|' + (global.matchMedia && global.matchMedia('(orientation: portrait)').matches ? 'p' : 'l');
      if (st.clientWidth === lw && key === lk) return; lw = st.clientWidth; lk = key; self.widths = {}; self.layout();
    };
    if (global.ResizeObserver) new ResizeObserver(fit).observe(st);
    ['resize', 'orientationchange'].forEach(function (ev) { global.addEventListener(ev, function () { setTimeout(fit, ev === 'orientationchange' ? 120 : 0); }); });
    if (global.visualViewport) global.visualViewport.addEventListener('resize', fit);
    if (this.globe) this.globe.onZoom = function () {   // one layout per frame, however many zoom events arrive
      if (self.zRaf) return;
      self.zRaf = (global.requestAnimationFrame || function (f) { return setTimeout(f, 16); })(function () { self.zRaf = 0; self.layout(true); });
    };
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { self.widths = {}; self.render(); });

    st.addEventListener('keydown', function (e) {
      var k = e.key, onSpan = e.target.classList && e.target.classList.contains('ht-span');
      var it = onSpan ? self.byId(e.target.getAttribute('data-id')) : null, idx = it ? self.items.indexOf(it) : -1, handled = true;
      if (k === '+' || k === '=') self.zoom(1 / 1.4);
      else if (k === '-' || k === '_') self.zoom(1.4);
      else if (k === 'PageUp') self.panBy(-0.8 * self.w, true);
      else if (k === 'PageDown') self.panBy(0.8 * self.w, true);
      else if (it) {
        if (k === 'ArrowRight') self.focusItem(self.items[Math.min(idx + 1, self.items.length - 1)]);
        else if (k === 'ArrowLeft') self.focusItem(self.items[Math.max(idx - 1, 0)]);
        else if (k === 'ArrowUp') self.focusItem(self.neighbor(it, 1) || it);
        else if (k === 'ArrowDown') self.focusItem(self.neighbor(it, -1) || it);
        else if (k === 'Home') self.focusItem(self.items[0]);
        else if (k === 'End') self.focusItem(self.items[self.items.length - 1]);
        else if (k === 'Enter' || k === ' ') self.select(it);
        else if (k === 'Escape') self.select(null);
        else handled = false;
      } else if (e.target === st) {
        if (k === 'ArrowRight') self.panBy(0.12 * self.w, true);
        else if (k === 'ArrowLeft') self.panBy(-0.12 * self.w, true);
        else if (k === 'Home') self.animateTo(-1);
        else if (k === 'End') self.animateTo(2);
        else handled = false;
      } else handled = false;
      if (handled) e.preventDefault();
    });
    st.addEventListener('focusin', function (e) {
      if (e.target.classList && e.target.classList.contains('ht-span')) { var it = self.byId(e.target.getAttribute('data-id')); self.setRoving(it); self.ensureVisible(it); }
      self.render();
    });
    st.addEventListener('focusout', function () { setTimeout(function () { self.render(); }, 0); });

    st.addEventListener('wheel', function (e) {
      if (e.ctrlKey) { e.preventDefault(); self.zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15); return; }
      var d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (e.deltaMode === 1) d *= 16;
      var prev = self.u0, next = self.clampU0(prev + self.pxToU(d));
      if (Math.abs(next - prev) < 1e-9) return;   // at an end: let the page scroll
      e.preventDefault(); self.stopInertia(); self.stopAnim();
      self.u0 = next; self.render(); self.announceView();
    }, { passive: false });

    /* ---- v0.8: time-axis zoom (pinch / ctrl+wheel / trackpad gesture) and drag-from-marker ---- */
    var drag = null, pin = null, tps = {}, lastPack = 0, packT = 0, MOVE_PX = 8;
    var NOZ = '.hg-zoom,.ht-ms-card,input,select,textarea,label,summary';
    // keep the date under the focal point (client x,y) fixed while the visible span becomes nw
    var focal = function (cx, cy) {
      var r = st.getBoundingClientRect(), a = Math.atan2(cx - r.left - self.cx, self.cy - (cy - r.top));
      a = clamp(a, -self.theta, self.theta);
      return { a: a, u: self.u0 + (a + self.theta) / (2 * self.theta) * self.w };
    };
    var zoomTo = function (f, cx, cy, nw, now) {
      var w = clamp(nw, self.ZOOM_MIN, self.ZOOM_MAX); self.w = w;
      self.u0 = self.clampU0(f.u - (f.a + self.theta) / (2 * self.theta) * w);
      self.updateZoomBtns(w); self.render();
      if (now - lastPack > 120) { lastPack = now; self.afterZoom(); }   // re-pack lanes while the span changes
    };
    var settle = function () { clearTimeout(packT); packT = setTimeout(function () { self.lanesForW = null; self.afterZoom(); self.announceView(); }, 160); };
    var tdist = function () { var k = Object.keys(tps), a = tps[k[0]], b = tps[k[1]]; return { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 }; };
    var root = this.root;
    // Root capture runs before the globe's own stage listeners, so two fingers anywhere on the stage zoom the TIME axis
    // and never the globe or the page. The globe is suspended for the whole gesture (it only spins on one-finger drags).
    root.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'touch' || !st.contains(e.target) || (e.target.closest && e.target.closest(NOZ))) return;
      tps[e.pointerId] = [e.clientX, e.clientY];
      if (Object.keys(tps).length >= 2 && !pin) {
        self.stopInertia(); self.stopAnim(); drag = null; st.classList.remove('is-dragging');
        var m = tdist(); pin = { d0: m.d, w0: self.w, f: focal(m.x, m.y) };
        if (self.globe) self.globe.suspend = true;
        Object.keys(tps).forEach(function (id) { try { st.setPointerCapture(+id); } catch (_) {} });
        self.noClickUntil = performance.now() + 500;
      }
    }, true);
    root.addEventListener('pointermove', function (e) {
      if (!tps[e.pointerId]) return;
      tps[e.pointerId] = [e.clientX, e.clientY];
      if (!pin || Object.keys(tps).length < 2) return;
      e.stopPropagation(); e.preventDefault();
      var m = tdist(); pin.f.a = focal(m.x, m.y).a;   // follow the pinch centre (pinch + pan)
      zoomTo(pin.f, m.x, m.y, pin.w0 * pin.d0 / m.d, performance.now()); settle();
    }, true);
    var tpEnd = function (e) {
      if (!tps[e.pointerId]) return;
      delete tps[e.pointerId];
      if (pin && Object.keys(tps).length < 2) settle();
      if (!Object.keys(tps).length) { if (pin) self.noClickUntil = performance.now() + 350; pin = null; if (self.globe) self.globe.suspend = false; }
    };
    root.addEventListener('pointerup', tpEnd, true); root.addEventListener('pointercancel', tpEnd, true);
    // iOS Safari: stop the page's own pinch-zoom / gesture over the stage (page scroll elsewhere is untouched)
    ['touchstart', 'touchmove'].forEach(function (n) { st.addEventListener(n, function (e) { if (e.touches && e.touches.length > 1) e.preventDefault(); }, { passive: false }); });
    var g0 = null;
    st.addEventListener('gesturestart', function (e) { e.preventDefault(); if (pin) return; g0 = { w0: self.w, f: focal(isFinite(e.clientX) && e.clientX ? e.clientX : st.getBoundingClientRect().left + self.cx, isFinite(e.clientY) && e.clientY ? e.clientY : st.getBoundingClientRect().top + 40) }; });
    st.addEventListener('gesturechange', function (e) { e.preventDefault(); if (pin || !g0 || !(e.scale > 0)) return; zoomTo(g0.f, 0, 0, g0.w0 / e.scale, performance.now()); settle(); });
    st.addEventListener('gestureend', function (e) { e.preventDefault(); g0 = null; });
    // Ctrl+wheel (also a laptop trackpad pinch) zooms the time axis about the pointer, anywhere on the stage, before the
    // globe sees it. Plain wheel is unchanged (globe zoom over the disc, timeline pan elsewhere).
    root.addEventListener('wheel', function (e) {
      if (!e.ctrlKey || !st.contains(e.target) || (e.target.closest && e.target.closest(NOZ))) return;
      e.preventDefault(); e.stopPropagation(); self.stopInertia(); self.stopAnim();
      var d = clamp(e.deltaY * (e.deltaMode === 1 ? 16 : 1), -60, 60);
      zoomTo(focal(e.clientX, e.clientY), e.clientX, e.clientY, self.w * Math.exp(d * 0.01), performance.now()); settle();
    }, { capture: true, passive: false });

    // Drag / scroll: starts on empty ring, a bar or label, OR a civ / milestone marker. Movement under MOVE_PX is a tap:
    // the marker activates normally. Past it the timeline pans and the click that would follow is swallowed.
    st.addEventListener('dragstart', function (e) { if (e.target.closest && e.target.closest('.ht-open,.ht-ms')) e.preventDefault(); });
    st.addEventListener('mousedown', function (e) { if (e.button === 0 && e.target.closest && e.target.closest('.ht-open,.ht-ms')) e.preventDefault(); });   // no focus-select / native link drag on a drag
    st.addEventListener('click', function (e) {
      if (self.noClickUntil && performance.now() < self.noClickUntil) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); self.noClickUntil = 0; }
    }, true);
    st.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || pin || Object.keys(tps).length > 1) return;
      var t = e.target; if (t.closest && t.closest(NOZ)) return;
      var onMarker = t.closest && t.closest('.ht-open,.ht-ms,.ht-span');
      if (!onMarker && t.closest && t.closest('a,button')) return;
      self.noClickUntil = 0; self.stopInertia(); self.stopAnim();
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, lx: e.clientX, lt: performance.now(), v: 0, moved: false, target: t, type: e.pointerType, thr: onMarker ? MOVE_PX : 6 };
    });
    st.addEventListener('pointermove', function (e) {
      if (!drag || e.pointerId !== drag.id || pin) return;
      var dx = e.clientX - drag.x;
      if (!drag.moved) {
        if (Math.abs(dx) < drag.thr && Math.abs(e.clientY - drag.y) < drag.thr) return;
        if (drag.type !== 'mouse' && Math.abs(e.clientY - drag.y) > Math.abs(dx)) { drag = null; return; }
        if (Math.abs(dx) < drag.thr) return;
        drag.moved = true; try { st.setPointerCapture(e.pointerId); } catch (_) {}
        st.classList.add('is-dragging'); drag.lx = e.clientX;
      }
      var now = performance.now(), ddx = e.clientX - drag.lx, dt = now - drag.lt;
      if (dt > 0) drag.v = 0.8 * (ddx / dt) + 0.2 * drag.v;
      drag.lx = e.clientX; drag.lt = now;
      self.u0 = self.clampU0(self.u0 - self.pxToU(ddx)); self.render();
      e.preventDefault();
    });
    var end = function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      var d = drag; drag = null; st.classList.remove('is-dragging');
      if (d.moved) self.noClickUntil = performance.now() + 400;   // the click that follows a drag must not activate anything
      if (e.type === 'pointercancel') return;
      if (!d.moved) {
        var sp = d.target.closest && d.target.closest('.ht-span');
        if (sp) { var it = self.byId(sp.getAttribute('data-id')); self.setRoving(it); sp.focus({ preventScroll: true }); self.select(it); }
        return;
      }
      if (!(self.reduced && self.reduced.matches) && Math.abs(d.v) > 0.05) {
        var v = d.v, last = performance.now();
        var step = function (now) {
          var dt = now - last; last = now; var prev = self.u0;
          self.u0 = self.clampU0(self.u0 - self.pxToU(v * dt)); v *= Math.pow(0.94, dt / 16); self.render();
          if (Math.abs(v) > 0.02 && self.u0 !== prev) self.iraf = requestAnimationFrame(step); else self.announceView();
        };
        self.iraf = requestAnimationFrame(step);
      } else self.announceView();
    };
    st.addEventListener('pointerup', end); st.addEventListener('pointercancel', end);
    this.detail.addEventListener('keydown', function (e) { if (e.key === 'Escape' && self.selected) { var it = self.selected; self.select(null); it.path.focus(); } });
  };

  HaloTimeline.mount = function (el, opts) { return new HaloTimeline(el, opts).init(); };
  HaloTimeline.makeScale = makeScale; HaloTimeline.assignLanes = assignLanes;
  global.HaloTimeline = HaloTimeline;

  function auto() { Array.prototype.forEach.call(document.querySelectorAll('[data-halo-timeline]:not([data-manual])'), function (el) { HaloTimeline.mount(el); }); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', auto); else auto();
})(window);
