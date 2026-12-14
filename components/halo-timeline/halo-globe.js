/*!
 * Halo Globe - optional companion to halo-timeline.js. Draws a night-side orthographic Earth on a <canvas> under
 * the halo and rotates it so the selected civilization's lat/lon faces the viewer. No dependencies, file:// safe.
 * v0.3 (round 2): reference look (large, wide horizon curve; deep blue-teal Earth with Natural Earth 1:50m coastlines,
 * loaded on demand from data/earth-50m.js, falling back to the 110m HALO_EARTH; amber atmospheric rim; inner haze;
 * stars + city lights) and direct manipulation like a web map: drag to spin (with inertia), wheel / trackpad pinch /
 * two-finger pinch to zoom (synced with the zoom slider), double-click or double-tap to zoom in (Shift/Alt: out),
 * arrow keys rotate and +/- zoom on the focusable globe, and a 'Recenter on selected civilization' button.
 * Public API (unchanged + additions): setGeometry, focus, setTerritory, setZoom, getZoom, themeChanged; new: recenter().
 */
(function (global) {
  'use strict';
  var D = Math.PI / 180;
  function ease(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  // folder of this script (for the on-demand hi-res coastline file); empty when unknown
  var BASE = (function () { var s = document.currentScript && document.currentScript.src; return s ? s.replace(/[^\/]*([?#].*)?$/, '') : ''; })();
  var ZMIN = 0.5, ZMAX = 3, ZSTEP = 0.05, zid = 0;
  var INTERACTIVE = 'a,button,input,select,textarea,label,summary,output,.ht-span,.ht-ms,.ht-open,.hg-zoom,.ht-pin,[role="button"],[tabindex]:not(.ht-stage)';

  function HaloGlobe(host, opts) {
    this.host = host; this.opts = opts || {};
    this.canvas = document.createElement('canvas'); host.appendChild(this.canvas);
    this.pin = document.createElement('div'); this.pin.className = 'ht-pin'; this.pin.hidden = true; host.appendChild(this.pin);
    // on-globe 'Approximate borders' chip: always on screen with the globe while a territory is drawn
    this.chip = document.createElement('div'); this.chip.className = 'ht-terr-chip'; this.chip.setAttribute('aria-hidden', 'true');
    this.chip.textContent = 'Approximate borders'; this.chip.hidden = true; host.appendChild(this.chip);
    var self = this;
    this.zoom = 1; this.buildZoom(); this.buildSurface();
    this.ctx = this.canvas.getContext('2d');
    if (!this.ctx) throw new Error('canvas 2D is not available');
    var fail = function (e) { console.warn('[halo-globe] no earth data:', e); if (self.opts.onError) self.opts.onError(e); };
    this.lam = -20; this.phi = -30; this.target = null; this.anim = null; this.data = null; this.inertia = null;
    this.idleAt = 0; this.moved = false; this.dirty = false;
    var ready = function (d) { self.data = d; self.seedLights(); self.loadHi(); self.draw(); self.loop(); };
    var pre = this.opts.data || global[this.opts.global || 'HALO_EARTH'];   // classic <script> data: works on file://
    if (pre) ready(pre);
    else if (this.opts.src && global.fetch) fetch(this.opts.src).then(function (r) { return r.json(); }).then(ready)
      .catch(function (e) { fail(e); self.loop(); });
    else { fail(new Error('Earth map data (earth-110m.js) did not load')); this.loop(); }
    this.bindInteract();
  }
  var P = HaloGlobe.prototype;
  P.reduced = function () { return this.opts.reduced && this.opts.reduced.matches; };

  // Hi-res coastlines (Natural Earth 1:50m land, ~350 kB) as a classic script injected next to this file, so it
  // works over file:// with no index.html change. Until it arrives (or if it fails) the 110m land is drawn.
  P.loadHi = function () {
    var self = this, use = function () { if (global.HALO_EARTH_HI && global.HALO_EARTH_HI.land) { self.land = global.HALO_EARTH_HI.land; self.draw(); } };
    if (global.HALO_EARTH_HI) return use();
    if (this.opts.hiRes === false || !BASE) return;
    var id = 'hg-earth-hi', sc = document.getElementById(id);
    if (!sc) { sc = document.createElement('script'); sc.id = id; sc.async = true; sc.src = this.opts.hiSrc || BASE + 'data/earth-50m.js'; (document.head || document.documentElement).appendChild(sc); }
    sc.addEventListener('load', use);
    sc.addEventListener('error', function () { console.info('[halo-globe] hi-res coastlines unavailable; using 110m'); });
  };

  P.seedLights = function () {
    // decorative glow points clustered around real populated places (deterministic jitter)
    var pts = [], seed = 7, rnd = function () { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    (this.data.lights || []).forEach(function (p) {
      pts.push([p[0], p[1], 1]);
      for (var i = 0; i < 4; i++) pts.push([p[0] + (rnd() - 0.5) * 6, p[1] + (rnd() - 0.5) * 4, 0.45]);
    });
    this.lights = pts;
  };
  P.root = function () { return this.host.closest ? this.host.closest('.halo-timeline') : null; };

  // Geometry from the timeline: (W, H) canvas size, (cx, cy) ball centre, R ball radius; the top of the ball (cy - R)
  // sits just inside the innermost halo lane and is kept as given.
  // v0.3 round 2 (reference look): landscape stages (not .is-wrap, W > 1.15 H) get a LARGE ball, R = max(R, W x
  // --hg-globe-scale, default 0.70 = the reference: R ~ 0.7 x width, so the horizon spans the full width and meets
  // the stage sides near the bottom). This replaces round 1's 'cap at 88% of the visible height' small ball.
  // Portrait phones and the wrapping halo (.is-wrap, the globe inside the inner lane) keep the timeline's geometry.
  P.setGeometry = function (W, H, cx, cy, R, exact) {
    var root = this.root(), st = getComputedStyle(root || this.host), scale = parseFloat(st.getPropertyValue('--hg-globe-scale'));
    if (!(scale > 0.2 && scale <= 3)) scale = 0.70;
    this.wrap = !!(root && root.classList.contains('is-wrap'));
    R = Math.max(40, R);
    var top = cy - R;
    this.exact = !!exact;   // v0.7: the timeline passes the final (zoomed) disc and re-calls this on every zoom step
    if (!exact && !this.wrap && W > H * 1.15) { var R2 = Math.max(R, W * scale); cy = top + R2; R = R2; }
    this.W = W; this.H = H; this.cx = cx; this.cy0 = cy; this.R0 = R;
    var dpr = Math.min(global.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(W * dpr); this.canvas.height = Math.round(H * dpr);
    this.canvas.style.width = W + 'px'; this.canvas.style.height = H + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // tilt so the focus point sits ~40% down the visible cap, not at the (hidden) sphere center
    var capTop = cy - R, visY = capTop + Math.min(H - capTop, R) * (this.wrap ? 0.5 : 0.40);
    this.visY = visY;
    this.beta = Math.asin(clamp((cy - visY) / R, -1, 1)) / D;
    this.slot = root ? parseFloat(getComputedStyle(root).getPropertyValue('--ht-eff-bottom-slot')) || 0 : 0;
    this.seedStars();
    this.applyZoom(); this.placeZoom(); this.placeChip();
    this.readColors();
    if (this.target && !this.moved && !this.anim) { this.lam = this.target.lon; this.phi = this.target.lat - this.beta; }
    this._obsT = 0; this.draw();
  };
  // Zoom scales the ball about the focus point (cx, visY): (cy - visY) / R stays constant, so beta (the tilt that
  // puts the selected civ at the focus point) is the same at every zoom. Rotate-to-civ, pins and territory
  // outlines all go through proj()/v3() with the live R/cy, so they stay aligned at any zoom.
  P.applyZoom = function () {
    if (this.R0 == null) return;
    var z = this.exact ? 1 : (this.zoom || 1);
    this.R = this.R0 * z; this.cy = this.visY + (this.cy0 - this.visY) * z;
  };
  P.setZoom = function (z) {
    z = clamp(+z || 1, ZMIN, ZMAX);
    this.zoom = z; this.applyZoom(); this.syncZoomUi(); this.draw();
    if (this.onZoom) this.onZoom(z);
  };
  P.getZoom = function () { return this.zoom; };
  // Zoom pill: bottom-right of the stage (CSS default) on wide stages; centred in the free strip under the lanes
  // (--ht-eff-bottom-slot) with the wrapping halo; compact ('is-tucked') on narrow phones.
  P.placeZoom = function () {
    var z = this.zoomUi; if (!z) return;
    z.style.left = ''; z.style.right = ''; z.style.top = ''; z.style.bottom = ''; z.classList.remove('is-tucked');
    if (this.W < 520 && !this.wrap) z.classList.add('is-tucked');
    z.style.transform = '';
    var root = this.root(), strip = root && root.classList.contains('has-strip') ? parseFloat(getComputedStyle(root).getPropertyValue('--ht-eff-bottom-strip')) || 0 : 0;
    if (!this.wrap && strip > 0) {   // phones: centred in the strip under the globe (inline styles win over the stage CSS)
      var w2 = z.offsetWidth, h2 = z.offsetHeight || 44;
      z.style.transform = 'none'; z.style.right = 'auto';
      z.style.left = Math.round(Math.max(4, (this.W - w2) / 2)) + 'px';
      z.style.bottom = Math.max(2, Math.round((strip - h2) / 2)) + 'px';
      return;
    }
    if (this.wrap && this.slot > 0) {
      var w = z.offsetWidth, h = z.offsetHeight || 44;
      z.style.left = Math.round((this.W - w) / 2) + 'px'; z.style.right = 'auto';
      z.style.bottom = Math.max(2, Math.round((this.slot - h) / 2)) + 'px';
    }
  };
  // 'Approximate borders' chip: bottom centre; with the wrapping halo it moves up inside the bottom of the disc
  // (the strip under the lanes holds the zoom pill).
  P.placeChip = function () {
    var ch = this.chip; if (!ch) return;
    ch.style.bottom = '';
    if (this.wrap) ch.style.bottom = Math.round(Math.max(this.slot + 4, this.H - (this.cy0 + this.R0) + 0.12 * this.R0)) + 'px';
  };

  // Zoom slider + recenter button. The globe host is aria-hidden and pointer-events:none, so the controls go into
  // the host's parent (the timeline stage) as a sibling, absolutely positioned. Events are stopped at the control
  // so the stage does not pan (arrows/PageUp/PageDown/Home/End, drag, wheel) while it is used.
  P.buildZoom = function () {
    if (this.opts.zoomControl === false) return;
    var parent = this.host.parentNode; if (!parent) return;
    injectStyle();
    var self = this, id = 'hg-zoom-' + (++zid);
    var w = this.zoomUi = document.createElement('div'); w.className = 'hg-zoom';
    var rc = this.recBtn = document.createElement('button'); rc.type = 'button'; rc.className = 'hg-recenter'; rc.hidden = true;
    rc.setAttribute('aria-label', 'Recenter globe on the selected civilization'); rc.title = 'Recenter on selected civilization';
    rc.innerHTML = '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false"><circle cx="10" cy="10" r="5.2" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="10" cy="10" r="1.7" fill="currentColor"/><path d="M10 1.5v3.2M10 15.3v3.2M1.5 10h3.2M15.3 10h3.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
    rc.addEventListener('click', function () { if (rc.getAttribute('aria-disabled') !== 'true') self.recenter(); });
    var lab = document.createElement('label'); lab.className = 'hg-zoom-label'; lab.htmlFor = id; lab.textContent = 'Globe zoom';
    var r = this.zoomInput = document.createElement('input');
    r.type = 'range'; r.id = id; r.className = 'hg-zoom-range';
    r.min = String(ZMIN * 100); r.max = String(ZMAX * 100); r.step = String(ZSTEP * 100); r.value = '100';
    r.setAttribute('aria-label', 'Globe zoom');
    var out = this.zoomOut = document.createElement('output'); out.className = 'hg-zoom-val'; out.htmlFor = id; out.setAttribute('aria-hidden', 'true');
    w.appendChild(rc); w.appendChild(lab); w.appendChild(r); w.appendChild(out);
    var stop = function (e) { e.stopPropagation(); };
    ['pointerdown', 'pointermove', 'pointerup', 'mousedown', 'touchstart', 'touchmove', 'click', 'dblclick', 'wheel', 'keydown', 'keyup'].forEach(function (t) {
      w.addEventListener(t, stop, t.indexOf('touch') === 0 || t === 'wheel' ? { passive: true } : false);
    });
    r.addEventListener('input', function () { self.setZoom(r.value / 100); });
    r.addEventListener('change', function () { self.setZoom(r.value / 100); });
    parent.appendChild(w);
    this.syncZoomUi();
  };
  P.syncZoomUi = function () {
    if (!this.zoomInput) return;
    var pct = Math.round(this.zoom * 100);
    if (+this.zoomInput.value !== pct) this.zoomInput.value = String(pct);
    this.zoomInput.setAttribute('aria-valuetext', pct + ' percent');
    this.zoomInput.style.setProperty('--hg-fill', ((pct - ZMIN * 100) / ((ZMAX - ZMIN) * 100) * 100).toFixed(1) + '%');
    this.zoomOut.textContent = pct + '%';
  };
  // recenter button: shown while a civ is selected; aria-disabled (still focusable, no layout jump) when centred
  P.syncRecenter = function () {
    var b = this.recBtn; if (!b) return;
    var on = !!this.target; if (b.hidden === on) { b.hidden = !on; this.placeZoom(); }
    if (!on) return;
    var tl = this.target.lon, tp = this.target.lat - this.beta, dl = Math.abs(((tl - this.lam + 540) % 360) - 180);
    var off = !!this.anim || dl > 0.5 || Math.abs(tp - this.phi) > 0.5;
    var v = off ? 'false' : 'true';
    if (b.getAttribute('aria-disabled') !== v) b.setAttribute('aria-disabled', v);
  };

  // Focusable globe for keyboard users: a transparent, pointer-transparent element laid over the visible globe
  // (role=application, labelled, help text via aria-describedby). Its focus ring is drawn on the canvas along the
  // limb (forced-colors: a CSS outline). Tab moves on as usual (no trap); unhandled keys reach the timeline.
  P.buildSurface = function () {
    var parent = this.host.parentNode; if (!parent) return;
    injectStyle();
    var self = this, id = 'hg-help-' + (++zid);
    var help = document.createElement('p'); help.id = id; help.className = 'hg-sr-only';
    help.textContent = 'Interactive globe. Drag to rotate it, scroll or pinch to zoom, double-click to zoom in (Shift plus double-click zooms out). ' +
      'With the globe focused: arrow keys rotate, plus and minus zoom, Home recenters on the selected civilization.';
    var s = this.surface = document.createElement('div'); s.className = 'hg-surface'; s.tabIndex = 0;
    s.setAttribute('role', 'application'); s.setAttribute('aria-roledescription', 'interactive globe');
    s.setAttribute('aria-label', 'Earth globe'); s.setAttribute('aria-describedby', id);
    parent.appendChild(help); parent.appendChild(s);
    s.addEventListener('focus', function () { self.draw(); });
    s.addEventListener('blur', function () { self.draw(); });
    s.addEventListener('keydown', function (e) {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      var k = e.key, st = e.shiftKey ? 15 : 5, done = true;
      if (k === 'ArrowLeft') self.rotateBy(-st, 0);
      else if (k === 'ArrowRight') self.rotateBy(st, 0);
      else if (k === 'ArrowUp') self.rotateBy(0, st);
      else if (k === 'ArrowDown') self.rotateBy(0, -st);
      else if (k === '+' || k === '=') { self.userAct(); self.setZoom(self.zoom * 1.25); }
      else if (k === '-' || k === '_') { self.userAct(); self.setZoom(self.zoom / 1.25); }
      else if (k === 'Home') self.recenter();
      else done = false;
      if (done) { e.preventDefault(); e.stopPropagation(); }
    });
  };
  // Positions the focus surface over the visible part of the globe (so a screen reader's focus box is sensible).
  P.placeSurface = function () {
    var s = this.surface; if (!s || !this.W) return;
    var x0 = Math.max(0, this.cx - this.R), x1 = Math.min(this.W, this.cx + this.R), y0 = Math.max(0, this.cy - this.R), y1 = Math.min(this.H, this.cy + this.R);
    s.style.left = x0 + 'px'; s.style.top = y0 + 'px'; s.style.width = Math.max(0, x1 - x0) + 'px'; s.style.height = Math.max(0, y1 - y0) + 'px';
  };

  // ---------- direct manipulation ----------
  // Listeners sit on the stage in the CAPTURE phase and claim a gesture only when it starts on the globe disc and
  // not on an interactive element (halo span, milestone, button, link, zoom pill). A claimed pointerdown is stopped
  // there, so the timeline's own drag-to-pan never starts; everything else (spans, controls, the halo lanes
  // outside the globe) behaves as before. Touch: the stage keeps touch-action: pan-y, so a mostly vertical one-finger
  // swipe still scrolls the page (the browser cancels our pointer); horizontal / diagonal swipes spin the globe,
  // two fingers pinch-zoom and pan it, double-tap zooms in.
  P.bindInteract = function () {
    var st = this.host.parentNode, self = this; if (!st || !st.addEventListener) return;
    this.stage = st;
    var ptrs = {}, drag = null, pinch = null, lastTap = null;
    var local = function (e) { var r = self.canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    var onGlobe = function (e) {
      if (!self.W || !self.R) return false;
      var it = e.target && e.target.closest ? e.target.closest(INTERACTIVE) : null;
      if (it && it !== st && st.contains(it)) return false;   // spans, milestones, controls inside the stage keep their behaviour
      var p = local(e); if (p[0] < 0 || p[1] < 0 || p[0] > self.W || p[1] > self.H) return false;
      var dx = p[0] - self.cx, dy = p[1] - self.cy; return dx * dx + dy * dy <= self.R * self.R;
    };
    var count = function () { return Object.keys(ptrs).length; };
    var pinchStart = function () {
      var k = Object.keys(ptrs); if (k.length < 2) return;
      var a = ptrs[k[0]], b = ptrs[k[1]];
      pinch = { d0: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, z0: self.zoom, mx: (a[0] + b[0]) / 2, my: (a[1] + b[1]) / 2 };
      drag = null;
      if (self.opts.pinchZoom === false) self.suspend = true;   // v0.8: two fingers zoom the timeline, not the globe
    };
    st.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (!ptrs[e.pointerId] && !onGlobe(e)) return;
      e.stopImmediatePropagation();
      if (e.pointerType === 'mouse') e.preventDefault();   // no text selection; focus moved below
      self.userAct();
      if (self.surface && document.activeElement !== self.surface) try { self.surface.focus({ preventScroll: true }); } catch (_) {}
      self.focusByPointer = true;
      var p = local(e); ptrs[e.pointerId] = p;
      if (count() >= 2) { pinchStart(); return; }
      drag = { id: e.pointerId, x0: p[0], y0: p[1], lx: p[0], ly: p[1], lt: performance.now(), vl: 0, vp: 0, moved: false, type: e.pointerType };
    }, true);
    var move = function (e) {
      if (!ptrs[e.pointerId]) return;
      var p = local(e); ptrs[e.pointerId] = p;
      if (self.suspend) return;   // the timeline owns a two-finger gesture: the globe neither zooms nor spins
      if (pinch) {
        var k = Object.keys(ptrs), a = ptrs[k[0]], b = ptrs[k[1]]; if (!b) return;
        var d = Math.hypot(a[0] - b[0], a[1] - b[1]), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
        self.setZoom(pinch.z0 * d / pinch.d0);
        self.dragBy(mx - pinch.mx, my - pinch.my); pinch.mx = mx; pinch.my = my;
        e.preventDefault(); return;
      }
      if (!drag || drag.id !== e.pointerId) return;
      if (!drag.moved) {
        if (Math.hypot(p[0] - drag.x0, p[1] - drag.y0) < 3) return;
        drag.moved = true; st.classList.add('hg-dragging');
        try { st.setPointerCapture(e.pointerId); } catch (_) {}
      }
      var now = performance.now(), dt = Math.max(1, now - drag.lt), dx = p[0] - drag.lx, dy = p[1] - drag.ly;
      var r = self.dragBy(dx, dy);
      drag.vl = 0.7 * (r[0] / dt) + 0.3 * drag.vl; drag.vp = 0.7 * (r[1] / dt) + 0.3 * drag.vp;
      drag.lx = p[0]; drag.ly = p[1]; drag.lt = now;
      e.preventDefault();
    };
    var end = function (e) {
      if (!ptrs[e.pointerId]) return;
      delete ptrs[e.pointerId];
      e.stopImmediatePropagation();
      if (pinch) { if (count() < 2) pinch = null; drag = null; return; }
      var d = drag; drag = null; st.classList.remove('hg-dragging');
      if (!d || d.id !== e.pointerId || e.type === 'pointercancel') return;
      if (d.moved) {
        if (performance.now() - d.lt < 80 && !self.reduced() && Math.hypot(d.vl, d.vp) > 0.004) self.inertia = { vl: d.vl, vp: d.vp };
        return;
      }
      if (d.type !== 'mouse') {   // double-tap
        var now = performance.now();
        if (lastTap && now - lastTap.t < 320 && Math.hypot(d.x0 - lastTap.x, d.y0 - lastTap.y) < 30) { lastTap = null; self.zoomAt(d.x0, d.y0, 1.6); }
        else lastTap = { t: now, x: d.x0, y: d.y0 };
      }
    };
    st.addEventListener('pointermove', move, true);
    st.addEventListener('pointerup', end, true); st.addEventListener('pointercancel', end, true);
    st.addEventListener('lostpointercapture', function (e) { if (e.target === st && drag && drag.id === e.pointerId) { delete ptrs[e.pointerId]; drag = null; st.classList.remove('hg-dragging'); } }, true);
    st.addEventListener('dblclick', function (e) {
      if (!onGlobe(e)) return;
      e.preventDefault(); e.stopImmediatePropagation();
      var p = local(e); self.zoomAt(p[0], p[1], e.shiftKey || e.altKey ? 1 / 1.6 : 1.6);
    }, true);
    // wheel: zoom (trackpad pinch arrives as ctrlKey wheel). At a zoom limit a plain wheel is left alone so the
    // page / timeline can scroll.
    st.addEventListener('wheel', function (e) {
      if (!onGlobe(e)) return;
      var d = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
      var z = clamp(self.zoom * Math.exp(-d * (e.ctrlKey ? 0.01 : 0.0015)), ZMIN, ZMAX);
      if (Math.abs(z - self.zoom) < 1e-4 && !e.ctrlKey) return;
      e.preventDefault(); e.stopImmediatePropagation();
      self.userAct(); self.setZoom(z);
    }, { capture: true, passive: false });
    // hover cursor: grab over the globe disc only
    st.addEventListener('pointermove', function (e) {
      if (e.pointerType !== 'mouse' || drag) return;
      var on = onGlobe(e); if (on !== self._hov) { self._hov = on; st.classList.toggle('hg-hover', on); }
    });
  };
  // drag by (dx, dy) px: the surface under the pointer follows it (radians per px = 1 / R). Returns deg moved.
  P.dragBy = function (dx, dy) {
    var k = 1 / (this.R * D), dl = -dx * k, dp = dy * k;
    this.lam = ((this.lam + dl + 540) % 360) - 180; this.phi = clamp(this.phi + dp, -89, 89);
    this.moved = true; this.dirty = true;
    return [dl, dp];
  };
  P.rotateBy = function (dl, dp) {
    this.userAct();
    this.lam = ((this.lam + dl + 540) % 360) - 180; this.phi = clamp(this.phi + dp, -89, 89);
    this.moved = true; this.draw();
  };
  // any user gesture: stop the auto-rotate ease, inertia and the idle drift
  P.userAct = function () { this.anim = null; this.inertia = null; this.idleAt = performance.now(); };
  // inverse orthographic projection: canvas (x, y) -> [lon, lat] or null outside the disc
  P.unproj = function (x, y) {
    var vx = (x - this.cx) / this.R, vy = (this.cy - y) / this.R, q = 1 - vx * vx - vy * vy; if (q < 0) return null;
    var vz = Math.sqrt(q), p0 = this.phi * D;
    var lat = Math.asin(clamp(vy * Math.cos(p0) + vz * Math.sin(p0), -1, 1)) / D;
    var lon = this.lam + Math.atan2(vx, vz * Math.cos(p0) - vy * Math.sin(p0)) / D;
    return [((lon + 540) % 360) - 180, lat];
  };
  // double-click / double-tap: zoom by f and turn the clicked point toward the focus point
  P.zoomAt = function (x, y, f) {
    this.userAct();
    var ll = f > 1 ? this.unproj(x, y) : null, z1 = clamp(this.zoom * f, ZMIN, ZMAX);
    var tl = ll ? ll[0] : this.lam, tp = ll ? clamp(ll[1] - this.beta, -89, 89) : this.phi;
    this.moved = true;
    if (this.reduced()) { this.lam = tl; this.phi = tp; this.setZoom(z1); return; }
    var dl = ((tl - this.lam + 540) % 360) - 180;
    this.anim = { l0: this.lam, p0: this.phi, dl: dl, dp: tp - this.phi, z0: this.zoom, dz: z1 - this.zoom, t0: performance.now(), dur: 450 };
  };
  // turn back to the selected civilization (keeps the zoom)
  P.recenter = function () {
    if (!this.target) return;
    this.inertia = null; this.moved = false;
    var tl = this.target.lon, tp = this.target.lat - this.beta;
    if (this.reduced()) { this.anim = null; this.lam = tl; this.phi = tp; this.draw(); return; }
    var dl = ((tl - this.lam + 540) % 360) - 180;
    this.anim = { l0: this.lam, p0: this.phi, dl: dl, dp: tp - this.phi, t0: performance.now(), dur: 900 };
  };

  // Globe-only styles (kept here so halo-timeline.css stays untouched). Style C holographic: translucent
  // lapis panel, gold hairline + glow, mono uppercase label, pale-gold thumb; follows the civ theme tokens.
  var styled = false;
  function injectStyle() {
    if (styled || document.getElementById('hg-zoom-style')) { styled = true; return; }
    styled = true;
    var css = [
      '.hg-zoom{position:absolute;right:10px;bottom:10px;z-index:3;display:flex;align-items:center;gap:8px;padding:0 10px 0 6px;min-height:44px;',
      'border-radius:999px;border:1px solid var(--ht-panel-border,rgba(212,166,74,.45));',
      'background:color-mix(in srgb,var(--ht-surface,#0B1A3A) 55%,rgba(5,7,13,.78));',
      'box-shadow:0 0 0 3px rgba(5,7,13,.55),0 0 14px color-mix(in srgb,var(--ht-glow,#F1DFAF) 22%,transparent);',
      'color:var(--ht-accent-strong,#F1DFAF);font:11px var(--ht-font-mono,ui-monospace,monospace);letter-spacing:.14em;text-transform:uppercase;',
      'touch-action:none;user-select:none;-webkit-user-select:none;cursor:default;}',
      '.hg-zoom-label{white-space:nowrap;cursor:pointer;padding-left:6px;}',
      '.hg-zoom-val{min-width:4.2ch;text-align:right;color:var(--ht-accent-text,var(--ht-accent,#D4A64A));font-variant-numeric:tabular-nums;}',
      '.hg-zoom-range{-webkit-appearance:none;appearance:none;width:132px;height:44px;margin:0;background:transparent;cursor:pointer;touch-action:none;}',
      '.hg-zoom-range::-webkit-slider-runnable-track{height:4px;border-radius:2px;',
      'background:linear-gradient(90deg,var(--ht-accent,#D4A64A) var(--hg-fill,20%),color-mix(in srgb,var(--ht-accent,#D4A64A) 25%,transparent) var(--hg-fill,20%));',
      'box-shadow:0 0 6px color-mix(in srgb,var(--ht-accent,#D4A64A) 45%,transparent);}',
      '.hg-zoom-range::-moz-range-track{height:4px;border-radius:2px;background:color-mix(in srgb,var(--ht-accent,#D4A64A) 25%,transparent);}',
      '.hg-zoom-range::-moz-range-progress{height:4px;border-radius:2px;background:var(--ht-accent,#D4A64A);}',
      '.hg-zoom-range::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:22px;height:22px;margin-top:-9px;border-radius:50%;',
      'background:var(--ht-medallion-fill,#0B1A3A);border:2px solid var(--ht-accent-strong,#F1DFAF);',
      'box-shadow:0 0 0 3px rgba(5,7,13,.7),0 0 12px 2px color-mix(in srgb,var(--ht-glow,#F1DFAF) 55%,transparent);}',
      '.hg-zoom-range::-moz-range-thumb{width:18px;height:18px;border-radius:50%;background:var(--ht-medallion-fill,#0B1A3A);',
      'border:2px solid var(--ht-accent-strong,#F1DFAF);box-shadow:0 0 12px 2px color-mix(in srgb,var(--ht-glow,#F1DFAF) 55%,transparent);}',
      '.hg-zoom-range:focus{outline:none;}',
      '.hg-zoom:focus-within{box-shadow:0 0 0 3px rgba(5,7,13,.55),0 0 0 5px var(--ht-focus,#F1DFAF);}',
      '.hg-zoom-range:focus-visible::-webkit-slider-thumb{border-color:var(--ht-focus,#F1DFAF);box-shadow:0 0 0 3px rgba(5,7,13,.8),0 0 0 5px var(--ht-focus,#F1DFAF);}',
      /* recenter: round icon button at the pill's left end, same gold hairline + glow */
      '.hg-recenter{display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;padding:0;margin:0;border-radius:50%;cursor:pointer;',
      'border:1px solid var(--ht-accent,#D4A64A);background:color-mix(in srgb,var(--ht-accent,#D4A64A) 12%,transparent);color:var(--ht-accent-strong,#F1DFAF);',
      'box-shadow:0 0 8px color-mix(in srgb,var(--ht-glow,#F1DFAF) 30%,transparent);}',
      '.hg-recenter[hidden]{display:none;}',
      '.hg-recenter:hover{background:color-mix(in srgb,var(--ht-accent,#D4A64A) 26%,transparent);}',
      '.hg-recenter[aria-disabled="true"]{opacity:.4;cursor:default;box-shadow:none;}',
      '.hg-recenter:focus{outline:none;}.hg-recenter:focus-visible{outline:2px solid var(--ht-focus,#F1DFAF);outline-offset:2px;}',
      /* focusable globe surface: transparent, never intercepts the pointer (the stage listens in capture) */
      '.hg-surface{position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;outline:none;z-index:1;}',
      '.hg-sr-only{position:absolute!important;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0;}',
      '.ht-stage.hg-hover{cursor:grab;}.ht-stage.hg-dragging{cursor:grabbing;}',
      /* no room beside the ball (narrow phones): compact (no value text) */
      '.hg-zoom.is-tucked{right:6px;bottom:36px;gap:6px;padding:0 8px 0 5px;font-size:10px;}.hg-zoom.is-tucked .hg-zoom-range{width:104px;}.hg-zoom.is-tucked .hg-zoom-val{display:none;}',
      '.hg-zoom.is-tucked .hg-recenter{width:30px;height:30px;}',
      '@media (forced-colors:active){.hg-zoom{border:1px solid CanvasText;background:Canvas;color:CanvasText;box-shadow:none;}.hg-zoom-range{forced-color-adjust:auto;-webkit-appearance:auto;appearance:auto;}',
      '.hg-recenter{border-color:ButtonText;color:ButtonText;background:ButtonFace;}.hg-surface:focus-visible{outline:2px solid Highlight;}}',
      '@media print{.hg-zoom{display:none;}}'
    ].join('');
    var el = document.createElement('style'); el.id = 'hg-zoom-style'; el.textContent = css;
    (document.head || document.documentElement).appendChild(el);
  }

  // Colours come from --ht-earth-* on the host. They may be color-mix()/var() expressions that
  // follow the civ theme, so each value is resolved through a probe element (computed colour)
  // and normalised through a 1x1 canvas into rgba() that every canvas implementation accepts.
  P.resolveColor = function (val, fb) {
    if (!val) return fb;
    var pr = this._probe;
    if (!pr) { pr = this._probe = document.createElement('i'); pr.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;visibility:hidden'; pr.setAttribute('aria-hidden', 'true'); this.host.appendChild(pr); }
    pr.style.color = ''; pr.style.color = val;
    var cs = pr.style.color ? getComputedStyle(pr).color : fb;
    var nc = this._nc || (this._nc = document.createElement('canvas').getContext('2d', { willReadFrequently: true }));
    if (!nc) return cs || fb;
    nc.canvas.width = nc.canvas.height = 1; nc.clearRect(0, 0, 1, 1);
    nc.fillStyle = '#010203'; nc.fillStyle = cs;
    if (nc.fillStyle === '#010203' && cs.replace(/\s/g, '') !== '#010203') return fb;  // canvas could not parse it
    nc.fillRect(0, 0, 1, 1);
    var d = nc.getImageData(0, 0, 1, 1).data;
    return d[3] ? 'rgba(' + d[0] + ',' + d[1] + ',' + d[2] + ',' + (d[3] / 255).toFixed(3) + ')' : 'rgba(0,0,0,0)';
  };
  P.readColors = function () {
    var st = getComputedStyle(this.host), self = this;
    var v = function (n, f) { return self.resolveColor(st.getPropertyValue(n).trim(), f); };
    this.col = { ocean: v('--ht-earth-ocean', '#0B1A3A'), ocean2: v('--ht-earth-ocean-edge', '#05070D'),
      land: v('--ht-earth-land', '#1c2a44'), coast: v('--ht-earth-coast', 'rgba(212,166,74,.35)'),
      light: v('--ht-earth-light', '#F1DFAF'), rim: v('--ht-earth-rim', 'rgba(241,223,175,.55)'),
      grid: v('--ht-earth-grid', 'rgba(212,166,74,.12)'), pin: v('--ht-earth-pin', '#D4A64A') };
    this.col.terr = v('--ht-territory', this.col.pin); this.col.terrLabel = v('--ht-territory-label', this.col.light);
    // v0.3 round 2 reference palette (deep blue-teal night Earth, amber rim); each overridable with --hg-earth-*
    var K = this.col;
    K.oc0 = v('--hg-earth-ocean', 'rgb(19,38,60)'); K.oc1 = v('--hg-earth-ocean-mid', 'rgb(12,26,42)');
    K.oc2 = v('--hg-earth-ocean-limb', 'rgb(6,13,25)'); K.oc3 = v('--hg-earth-limb', 'rgb(3,6,13)');
    K.ld0 = v('--hg-earth-land', 'rgb(44,66,88)'); K.ld1 = v('--hg-earth-land-mid', 'rgb(28,44,62)'); K.ld2 = v('--hg-earth-land-limb', 'rgb(12,20,32)');
    K.coast = v('--hg-earth-coast', 'rgba(150,196,214,.42)'); K.coastGlow = v('--hg-earth-coast-glow', 'rgba(110,180,205,.08)');
    K.grid = v('--hg-earth-grid', 'rgba(120,180,200,.075)'); K.haze = v('--hg-earth-haze', 'rgba(90,160,190,.07)');
    K.rimIn = v('--hg-earth-rim-inner', 'rgba(235,170,80,.28)'); K.rimLine = v('--hg-earth-rim-line', 'rgba(250,200,120,.55)');
    K.rimA0 = 'rgba(220,150,60,0)'; K.rimA1 = v('--hg-earth-rim', 'rgba(226,160,70,.55)'); K.rimA2 = v('--hg-earth-rim-mid', 'rgba(200,135,55,.16)');
    K.star = v('--hg-earth-star', 'rgb(210,225,235)'); K.light = v('--hg-earth-city', 'rgb(255,228,186)');
    K.terrCore = v('--hg-territory-core', 'rgb(236,240,236)'); K.focus = v('--ht-focus', '#F1DFAF');
  };
  // Called when the page theme (body[data-civ]) changes: re-read colours every frame for `ms`
  // so the globe eases with the CSS transition of the theme tokens (instant when ms = 0).
  P.themeChanged = function (ms) {
    this.colorsUntil = performance.now() + (ms || 0);
    this.readColors(); this.draw();
  };

  // orthographic projection centered on (lam, phi); returns [x, y, visible]
  P.proj = function (lon, lat) {
    var l = (lon - this.lam) * D, p = lat * D, p0 = this.phi * D;
    var cosc = Math.sin(p0) * Math.sin(p) + Math.cos(p0) * Math.cos(p) * Math.cos(l);
    var x = Math.cos(p) * Math.sin(l), y = Math.cos(p0) * Math.sin(p) - Math.sin(p0) * Math.cos(p) * Math.cos(l);
    if (cosc < 0) { var n = Math.sqrt(x * x + y * y) || 1; x /= n; y /= n; }  // clamp to the limb
    return [this.cx + this.R * x, this.cy - this.R * y, cosc >= 0];
  };

  // sparse background stars (deterministic), regenerated per geometry
  P.seedStars = function () {
    var n = Math.round(this.W * this.H / 7000), seed = 11, rnd = function () { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, s = [];
    for (var i = 0; i < n; i++) s.push([rnd() * this.W, rnd() * this.H, 0.15 + rnd() * 0.45, rnd() < 0.08 ? 1.6 : 1]);
    this.stars = s;
  };
  // radial gradient through the reference's limb darkening: bright at the visible centre, near-black at the limb
  P.grad = function (stops) {
    var g = this.ctx.createRadialGradient(this.cx, this.cy, 0, this.cx, this.cy, this.R);
    stops.forEach(function (s) { g.addColorStop(s[0], s[1]); }); return g;
  };

  P.draw = function () {
    if (!this.W) return;
    this.dirty = false;
    var c = this.ctx, R = this.R, cx = this.cx, cy = this.cy, self = this, K = this.col, W = this.W, H = this.H;
    c.clearRect(0, 0, W, H);
    // stars (outside the ball; the ball covers the rest)
    c.fillStyle = K.star;
    for (var i = 0; i < this.stars.length; i++) { var s = this.stars[i]; c.globalAlpha = s[2]; c.fillRect(s[0], s[1], s[3], s[3]); }
    c.globalAlpha = 1;
    // amber atmospheric rim: brightest at the limb, fading outward over ~3.5% of R (the reference's halo band)
    var rw = clamp(R * 0.045, 10, 54), g = c.createRadialGradient(cx, cy, R * 0.985, cx, cy, R + rw);
    g.addColorStop(0, K.rimA0); g.addColorStop((R * 0.015) / (R * 0.015 + rw), K.rimA1);
    g.addColorStop(0.45, K.rimA2); g.addColorStop(1, K.rimA0);
    c.fillStyle = g; c.beginPath(); c.arc(cx, cy, R + rw, 0, Math.PI * 2); c.fill();
    // ocean with limb darkening
    c.save(); c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2);
    c.fillStyle = this.grad([[0, K.oc0], [0.62, K.oc0], [0.86, K.oc1], [0.96, K.oc2], [1, K.oc3]]); c.fill(); c.clip();
    // graticule
    c.strokeStyle = K.grid; c.lineWidth = 0.7;
    for (var lat = -75; lat <= 75; lat += 15) this.line(function (t) { return [t, lat]; }, -180, 180, 3);
    for (var lon = -180; lon < 180; lon += 15) this.line(function (t) { return [lon, t]; }, -90, 90, 3);
    // land: one path (even-odd keeps lakes / inland seas open), lit fill, coast glow + crisp coastline
    var land = this.land || (this.data && this.data.land);
    if (land) {
      c.beginPath();
      for (var j = 0; j < land.length; j++) this.ringPath(land[j]);
      c.fillStyle = this.grad([[0, K.ld0], [0.62, K.ld0], [0.86, K.ld1], [0.96, K.ld2], [1, K.oc3]]); c.fill('evenodd');
      c.lineJoin = 'round';
      c.strokeStyle = K.coastGlow; c.lineWidth = 2.6; c.stroke();
      c.strokeStyle = K.coast; c.lineWidth = 0.7; c.stroke();
    }
    // city lights: warm points, soft halo + bright core (no shadowBlur: cheap enough to redraw while dragging)
    if (this.lights) {
      c.fillStyle = K.light;
      var sz = clamp(R / 800, 0.45, 1);   // small balls (portrait / wrap) get finer points
      this.lights.forEach(function (q) {
        var v = self.v3(q[0], q[1]); if (v[2] < 0.02) return;
        var x = cx + R * v[0], y = cy - R * v[1]; if (y > H || y < 0 || x < 0 || x > W) return;
        var big = q[2] > 0.9, d = (big ? 1.5 : 0.9) * sz + 0.3;
        if (big) { c.globalAlpha = 0.10; c.beginPath(); c.arc(x, y, 3 * sz + 0.5, 0, Math.PI * 2); c.fill(); }
        c.globalAlpha = big ? 0.8 : 0.32; c.fillRect(x - d / 2, y - d / 2, d, d);
      });
      c.globalAlpha = 1;
    }
    // territory (optional, v0.2.1): crossfade between the previous and the current shape
    if (this.terr) {
      var T = this.terr, k = T.dur ? Math.min(1, (performance.now() - T.t0) / T.dur) : 1, e = ease(k);
      if (T.prev && e < 1) this.drawTerritory(T.prev, 1 - e);
      if (T.cur) this.drawTerritory(T.cur, e);
      if (k >= 1) T.prev = null;
    }
    // inner atmosphere haze + thin amber edge just inside the limb
    var hz = c.createRadialGradient(cx, cy, R * 0.9, cx, cy, R);
    hz.addColorStop(0, 'rgba(0,0,0,0)'); hz.addColorStop(0.7, K.haze); hz.addColorStop(1, K.rimIn);
    c.fillStyle = hz; c.fillRect(Math.max(0, cx - R), Math.max(0, cy - R), Math.min(W, 2 * R), Math.min(H, 2 * R));
    c.restore();
    c.strokeStyle = K.rimLine; c.lineWidth = 1.2; c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.stroke();
    // keyboard focus ring along the limb
    if (this.surface && document.activeElement === this.surface && !this.focusByPointer) {
      c.save(); c.strokeStyle = K.focus; c.lineWidth = 2; c.setLineDash([6, 5]);
      c.beginPath(); c.arc(cx, cy, R + 5, 0, Math.PI * 2); c.stroke(); c.restore();
    }
    this.placeSurface(); this.syncRecenter();
    this.placeBoxes = [];
    if (this.terr && this.terr.cur) this.drawPlaces(this.terr.cur, this.terr.prev ? ease(Math.min(1, (performance.now() - this.terr.t0) / (this.terr.dur || 1))) : 1);
    this.drawPins();
  };
  // inside the visible globe disc (wrap mode keeps labels off the lanes); margin m px
  P.inDisc = function (x, y, m) { var dx = x - this.cx, dy = y - this.cy, r = this.R - (m || 0); return dx * dx + dy * dy <= r * r; };
  // Timeline elements the coordinates label must not cover (stage-local boxes, 3px padding): the civ medallions
  // (.ht-open), the lane / tick labels (.ht-labels text) and milestone markers. Cached for 250 ms; the loop
  // re-checks them while a pin is shown, so a halo re-render (pan / zoom / select) re-places the label.
  P.obstacles = function (force) {
    var now = performance.now(), st = this.host.parentNode;
    if (!force && this._obs && now - this._obsT < 250) return this._obs;
    var out = [], r0 = this.canvas.getBoundingClientRect();
    if (st && st.querySelectorAll) Array.prototype.forEach.call(st.querySelectorAll('.ht-open:not([hidden]), .ht-labels text, .ht-ms'), function (e) {
      var r = e.getBoundingClientRect(); if (!r.width && !r.height) return;
      out.push([r.left - r0.left - 3, r.top - r0.top - 3, r.right - r0.left + 3, r.bottom - r0.top + 3]);
    });
    this._obsT = now; var sig = out.map(function (b) { return b.map(Math.round).join(','); }).join(';');
    this._obsChanged = sig !== this._obsSig; this._obsSig = sig; this._obs = out;
    return out;
  };
  P.drawPins = function () {
    var c = this.ctx, self = this;
    if (!this.target) { this.pin.hidden = true; return; }
    var p = this.proj(this.target.lon, this.target.lat), pOk = p[2] && p[1] < this.H - 8 && p[1] > 0 && p[0] > 0 && p[0] < this.W;
    if (pOk) {
      c.strokeStyle = this.col.pin; c.fillStyle = this.col.pin; c.lineWidth = 1.5;
      c.beginPath(); c.arc(p[0], p[1], 9, 0, Math.PI * 2); c.stroke();
      c.globalAlpha = 0.5; c.beginPath(); c.arc(p[0], p[1], 15, 0, Math.PI * 2); c.stroke(); c.globalAlpha = 1;
      c.beginPath(); c.arc(p[0], p[1], 3, 0, Math.PI * 2); c.fill();
    }
    // secondary pins (multi-region civilizations): smaller pins drawn on top, no label. Sites closer than
    // ~22px to the primary (e.g. Ur/Lagash next to Uruk) are nudged outward with a short leader line.
    var dots = [];
    (this.others || []).forEach(function (o, i) {
      var q = self.proj(o.lon, o.lat); if (!q[2] || q[1] > self.H - 4) return;
      var x = q[0], y = q[1];
      if (pOk) {
        var dx = x - p[0], dy = y - p[1], d = Math.sqrt(dx * dx + dy * dy), min = 22;
        if (d < min) {
          var ang = d > 0.5 ? Math.atan2(dy, dx) : -Math.PI / 2 + i * 2.1;
          x = p[0] + Math.cos(ang) * min; y = p[1] + Math.sin(ang) * min;
          c.strokeStyle = self.col.pin; c.globalAlpha = 0.7; c.lineWidth = 1;
          c.beginPath(); c.moveTo(q[0], q[1]); c.lineTo(x, y); c.stroke(); c.globalAlpha = 1;
        }
      }
      dots.push([x, y]);
      c.fillStyle = 'rgba(5,7,13,.85)'; c.beginPath(); c.arc(x, y, 5.5, 0, Math.PI * 2); c.fill();
      c.strokeStyle = self.col.pin; c.lineWidth = 1.4; c.beginPath(); c.arc(x, y, 4.5, 0, Math.PI * 2); c.stroke();
      c.fillStyle = self.col.pin; c.beginPath(); c.arc(x, y, 1.8, 0, Math.PI * 2); c.fill();
    });
    if (!pOk) { this.pin.hidden = true; return; }
    // coordinates label: beside the pin, moved above/below if it would cover a secondary pin, the chip, the zoom
    // pill or place names; with the wrapping halo (.is-wrap) it must also stay inside the globe disc.
    var box = function (el) { return el && !el.hidden && el.offsetWidth ? [el.offsetLeft - 4, el.offsetTop - 4, el.offsetLeft + el.offsetWidth + 4, el.offsetTop + el.offsetHeight + 4] : null; };
    this.pin.hidden = false; var pw = this.pin.offsetWidth, ph = this.pin.offsetHeight || 20, W = this.W, H = this.H;
    var right = p[0] + 20 + pw <= W - 4, bx = right ? p[0] + 20 : p[0] - 20 - pw, ox = right ? p[0] - 20 - pw : p[0] + 20;
    var cx2 = Math.max(4, Math.min(W - 4 - pw, p[0] - pw / 2));
    var cb = box(this.chip), zb = box(this.zoomUi), wrap = this.wrap, obs = this.obstacles();
    // candidate grid: beside the pin (preferred side first, then the other), centred above / below, in several rows
    var xs = [bx, ox, cx2], ys = [p[1] - 10, p[1] + 20, p[1] - 22 - ph, p[1] + 34, p[1] - 34 - ph, p[1] + 48, p[1] - 46 - ph], cands = [];
    ys.forEach(function (y) { xs.forEach(function (x) { cands.push([x, y]); }); });
    // ... plus the same rows slid/clamped inside the globe disc (fallback that keeps it off the lanes)
    ys.slice(0, 4).forEach(function (y) {
      var yy = clamp(y, self.cy - self.R + 4, Math.min(self.cy + self.R, H) - ph - 4), hm = Math.max(Math.abs(yy - self.cy), Math.abs(yy + ph - self.cy));
      var half = Math.sqrt(Math.max(0, (self.R - 6) * (self.R - 6) - hm * hm));
      var lo = Math.max(4, self.cx - half), hi = Math.min(W - 4, self.cx + half) - pw;
      if (hi >= lo) cands.push([clamp(bx, lo, hi), yy], [clamp(cx2, lo, hi), yy], [clamp(ox, lo, hi), yy]);
    });
    // ... plus centred spots just outside the disc (below the chip / above the limb): on a small wrapped globe
    // the label cannot fit inside the disc, and the halo's open bottom is usually free of medallions
    var gx = clamp(this.cx - pw / 2, 4, W - 4 - pw), cbt = cb ? cb[3] + 2 : this.cy + this.R + 4;
    [cbt, this.cy + this.R + 6, this.cy - this.R - 6 - ph, cbt + 14].forEach(function (y) { cands.push([gx, y]); });
    var ov = function (L, b) { return Math.max(0, Math.min(L[0] + pw, b[2]) - Math.max(L[0], b[0])) * Math.max(0, Math.min(L[1] + ph, b[3]) - Math.max(L[1], b[1])); };
    var pick = cands[0], best = Infinity, pb = this.placeBoxes;
    for (var k = 0; k < cands.length; k++) {
      var L = cands[k], sc = 0;
      if (dots.some(function (d) { return d[0] > L[0] - 7 && d[0] < L[0] + pw + 7 && d[1] > L[1] - 7 && d[1] < L[1] + ph + 7; })) sc += 1e6;
      if (L[0] < p[0] + 10 && L[0] + pw > p[0] - 10 && L[1] < p[1] + 10 && L[1] + ph > p[1] - 10) sc += 1e6;   // never on the pin itself
      if (cb && ov(L, cb) > 0) sc += 1e7;
      if (zb && ov(L, zb) > 0) sc += 1e7;
      if (L[0] < 4 || L[0] + pw > W - 4 || L[1] < 2 || L[1] + ph > H - 2) sc += 5e6;   // clipped by the canvas
      if (wrap) { var outN = 0; [[L[0], L[1]], [L[0] + pw, L[1]], [L[0], L[1] + ph], [L[0] + pw, L[1] + ph]].forEach(function (q) { if (!self.inDisc(q[0], q[1], 3)) outN++; }); sc += outN * 5e5; }
      for (var q = 0; q < pb.length; q++) sc += ov(L, pb[q]);
      // halo medallions / lane labels / milestones outrank the in-disc rule: any hit costs more than a label
      // fully outside the disc, so the label only covers one when nothing else is free (then least overlap wins)
      for (var o = 0; o < obs.length; o++) { var oa = ov(L, obs[o]); if (oa > 0) sc += 3e6 + oa * 100; }
      sc += k * 0.01;   // stable preference order on ties
      if (sc < best) { best = sc; pick = L; }
      if (sc < 1) break;
    }
    this.pin.style.transform = 'translate(' + Math.max(4, pick[0]).toFixed(1) + 'px,' + pick[1].toFixed(1) + 'px)';
  };
  // rotate lon/lat into view space: x right, y up, z toward the viewer (visible if z >= 0)
  P.v3 = function (lon, lat) {
    var l = (lon - this.lam) * D, p = lat * D, p0 = this.phi * D;
    return [Math.cos(p) * Math.sin(l), Math.cos(p0) * Math.sin(p) - Math.sin(p0) * Math.cos(p) * Math.cos(l),
            Math.sin(p0) * Math.sin(p) + Math.cos(p0) * Math.cos(p) * Math.cos(l)];
  };
  // clip a land ring to the visible hemisphere (Sutherland-Hodgman on z >= 0) and join
  // exit/entry points along the limb, then fill
  P.fillRing = function (ring) {
    var c = this.ctx; c.beginPath();
    if (!this.ringPath(ring)) return;
    c.closePath(); c.fill(); c.stroke();
  };
  // adds one clipped ring as a sub-path of the current canvas path; false when it is fully hidden
  P.ringPath = function (ring) {
    var out = [], n = ring.length, self = this, exitA = null;
    var limbA = function (a, b) { var t = a[2] / (a[2] - b[2]), x = a[0] + t * (b[0] - a[0]), y = a[1] + t * (b[1] - a[1]); return Math.atan2(y, x); };
    var pts = ring.map(function (q) { return self.v3(q[0], q[1]); });
    if (!pts.some(function (v) { return v[2] >= 0; })) return;
    for (var i = 0; i < n; i++) {
      var a = pts[i], b = pts[(i + 1) % n], ain = a[2] >= 0, bin = b[2] >= 0;
      if (ain && bin) out.push(b);
      else if (ain && !bin) { exitA = limbA(a, b); out.push([Math.cos(exitA), Math.sin(exitA), 0]); }
      else if (!ain && bin) {
        var enA = limbA(a, b);
        if (exitA != null) { var d = ((enA - exitA + 3 * Math.PI) % (2 * Math.PI)) - Math.PI, steps = Math.ceil(Math.abs(d) / 0.08);
          for (var k = 1; k < steps; k++) { var an = exitA + d * k / steps; out.push([Math.cos(an), Math.sin(an), 0]); } }
        else this._pendingEntry = enA;
        out.push([Math.cos(enA), Math.sin(enA), 0]); out.push(b); exitA = null;
      }
    }
    if (exitA != null && this._pendingEntry != null) { // ring started outside: close exit -> first entry
      var d2 = ((this._pendingEntry - exitA + 3 * Math.PI) % (2 * Math.PI)) - Math.PI, st2 = Math.ceil(Math.abs(d2) / 0.08);
      for (var k2 = 1; k2 < st2; k2++) { var an2 = exitA + d2 * k2 / st2; out.push([Math.cos(an2), Math.sin(an2), 0]); }
    }
    this._pendingEntry = null;
    if (out.length < 3) return false;
    var c = this.ctx;
    out.forEach(function (v, j) { var x = self.cx + self.R * v[0], y = self.cy - self.R * v[1]; j ? c.lineTo(x, y) : c.moveTo(x, y); });
    c.closePath();
    return true;
  };
  // GeoJSON Polygon / MultiPolygon -> one canvas path (holes via even-odd). Clipping is done on the sphere
  // (z >= 0 in view space), so shapes crossing the antimeridian or the limb need no special casing.
  P.geoPath = function (g) {
    var c = this.ctx, polys = !g ? [] : g.type === 'MultiPolygon' ? g.coordinates : g.type === 'Polygon' ? [g.coordinates] : [], any = false, self = this;
    c.beginPath();
    polys.forEach(function (poly) { poly.forEach(function (ring) { if (ring && ring.length > 2 && self.ringPath(ring)) any = true; }); });
    return any;
  };
  // glowing holographic outline + translucent fill: civ accent glow (--ht-territory) with a pale core line, as in
  // the reference (bright white-ish outline on the dark Earth)
  P.drawTerritory = function (t, a) {
    if (!t || a <= 0.01) return;
    var c = this.ctx, col = this.col.terr, self = this;
    c.save();
    if (this.geoPath(t.geometry)) {
      c.globalAlpha = 0.16 * a; c.fillStyle = col; c.fill('evenodd');
      c.globalAlpha = 0.10 * a; c.fillStyle = this.col.terrCore; c.fill('evenodd');
      c.globalAlpha = 0.6 * a; c.strokeStyle = col; c.lineWidth = 4; c.shadowColor = col; c.shadowBlur = 14; c.lineJoin = 'round'; c.stroke();
      c.shadowBlur = 0; c.globalAlpha = 0.95 * a; c.lineWidth = 1.4; c.strokeStyle = this.col.terrCore; c.stroke();
    }
    (t.subdivisions || []).forEach(function (sd) {          // subtle: thin dashed outlines, no fill
      if (!self.geoPath(sd.geometry)) return;
      c.globalAlpha = 0.5 * a; c.strokeStyle = col; c.lineWidth = 0.8; c.setLineDash([3, 3]); c.stroke(); c.setLineDash([]);
    });
    c.restore();
  };
  // places: tiny dots with small labels, flipped / clamped to stay inside the visible area (and, with the wrapping
  // halo, inside the disc); a label that would collide with an earlier one is skipped
  P.drawPlaces = function (t, a) {
    var c = this.ctx, boxes = [], self = this, zu = this.zoomUi;
    if (!t.places || !t.places.length || a <= 0.01) return;
    if (zu && zu.offsetWidth) boxes.push([zu.offsetLeft - 4, zu.offsetTop - 4, zu.offsetLeft + zu.offsetWidth + 4, zu.offsetTop + zu.offsetHeight + 4]);   // keep labels off the zoom slider
    if (this.target) { var tp0 = this.proj(this.target.lon, this.target.lat); if (tp0[2]) boxes.push([tp0[0] - 16, tp0[1] - 16, tp0[0] + 16, tp0[1] + 16]); }   // the primary pin's rings
    c.save(); c.font = '10px ' + (this.font || 'ui-monospace, monospace'); c.textBaseline = 'middle';
    t.places.forEach(function (pl) {
      if (!isFinite(pl.lon) || !isFinite(pl.lat)) return;
      var v = self.v3(pl.lon, pl.lat); if (v[2] < 0.05) return;
      var p = self.proj(pl.lon, pl.lat); if (p[1] > self.H - 6 || p[1] < 6 || p[0] < 2 || p[0] > self.W - 2) return;
      var nm = pl.approx ? '\u2248 ' + pl.name : pl.name;   // v0.2.2: \u2248 = approximate place, period name unsourced (gazetteer)
      var w = c.measureText(nm).width, y = p[1], lo = 4, hi = self.W - 4;
      if (self.wrap) { var hh = Math.sqrt(Math.max(0, (self.R - 4) * (self.R - 4) - (y - self.cy) * (y - self.cy))); lo = Math.max(lo, self.cx - hh); hi = Math.min(hi, self.cx + hh); }
      // candidates: right, left, clear of the primary pin's rings, then below / above; first free one wins
      var cands = [[p[0] + 5, y], [p[0] - 5 - w, y], [p[0] + 19, y], [p[0] - 19 - w, y], [p[0] - w / 2, y + 13], [p[0] - w / 2, y - 13], [p[0] - w / 2, y + 24]], b = null;
      c.globalAlpha = a; c.fillStyle = self.col.terr; c.beginPath(); c.arc(p[0], p[1], 2, 0, Math.PI * 2); c.fill();
      for (var ci = 0; ci < cands.length && !b; ci++) {
        var x = cands[ci][0], yy = cands[ci][1], bb = [x - 2, yy - 7, x + w + 2, yy + 7], l2 = lo, h2 = hi;
        if (self.wrap && yy !== y) { var h3 = Math.sqrt(Math.max(0, (self.R - 4) * (self.R - 4) - (yy - self.cy) * (yy - self.cy))); l2 = Math.max(4, self.cx - h3); h2 = Math.min(self.W - 4, self.cx + h3); }
        if (bb[0] < l2 || bb[2] > h2 || bb[1] < 2 || bb[3] > self.H - 2) continue;
        if (boxes.some(function (o) { return bb[0] < o[2] && bb[2] > o[0] && bb[1] < o[3] && bb[3] > o[1]; })) continue;
        b = bb; b.x = x; b.y = yy;
      }
      if (!b) return;
      var x = b.x; y = b.y;
      boxes.push(b); self.placeBoxes.push(b);
      c.globalAlpha = 0.75 * a; c.fillStyle = 'rgba(5,7,13,.8)'; c.fillRect(b[0], b[1], b[2] - b[0], b[3] - b[1]);
      c.globalAlpha = a; c.fillStyle = self.col.terrLabel; c.fillText(nm, x, y);
    });
    c.restore();
  };
  // t = {id, geometry, subdivisions?, places?} or null. Crossfades over ms (default 600; reduced motion = instant).
  P.setTerritory = function (t, ms) {
    var T = this.terr || (this.terr = { cur: null, prev: null, t0: 0, dur: 0 });
    if ((T.cur && T.cur.id) === (t && t.id)) return;
    var dur = this.reduced() ? 0 : (ms == null ? 600 : ms);
    T.prev = dur ? T.cur : null; T.cur = t || null; T.t0 = performance.now(); T.dur = dur;
    if (!T.cur && !T.prev) this.terr = null;
    if (this.chip) this.chip.hidden = !T.cur;
    this.draw();
  };
  P.line = function (fn, a, b, step) {
    var c = this.ctx, pen = false; c.beginPath();
    for (var t = a; t <= b; t += step) { var q = fn(t), p = this.proj(q[0], q[1]); if (p[2]) { pen ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]); pen = true; } else pen = false; }
    c.stroke();
  };

  // loc: {lat, lon} or an array of them (first = primary; the globe turns to it, others get small pins)
  P.focus = function (loc, label) {
    var list = Array.isArray(loc) ? loc : (loc ? [loc] : []);
    loc = list[0];
    this.inertia = null; this.moved = false;
    if (!loc || !isFinite(loc.lat)) { this.target = null; this.others = []; this.anim = null; this.draw(); return; }
    this.target = { lat: loc.lat, lon: loc.lon }; this.others = list.slice(1);
    if (loc.label && label && loc.label !== label) label = label + ' · ' + loc.label;
    var fl = global.HaloTimeline ? global.HaloTimeline.fmtLat : String, fo = global.HaloTimeline ? global.HaloTimeline.fmtLon : String;
    this.pin.textContent = (label ? label + ' · ' : '') + (loc.approx ? 'approx. ' : '') + fl(loc.lat) + ' ' + fo(loc.lon);
    if (this.recBtn) this.recBtn.title = 'Recenter on ' + (label || 'selected civilization');
    this._obsT = 0;
    var tl = loc.lon, tp = loc.lat - (this.beta || 0);
    if (this.reduced()) { this.lam = tl; this.phi = tp; this.anim = null; this.draw(); return; }
    var dl = ((tl - this.lam + 540) % 360) - 180;  // shortest way round
    this.anim = { l0: this.lam, p0: this.phi, dl: dl, dp: tp - this.phi, t0: performance.now(), dur: 1200 };
  };

  P.loop = function () {
    if (this._looping) return; this._looping = true;
    var self = this, last = performance.now();
    var tick = function (now) {
      var dt = Math.min(64, now - last); last = now;
      var recolor = self.colorsUntil && now <= self.colorsUntil + 50, need = self.dirty;
      if (recolor) { self.readColors(); need = true; } else self.colorsUntil = 0;
      if (self.anim) {
        var a = self.anim, k = Math.min(1, (now - a.t0) / a.dur), e = ease(k);
        self.lam = ((a.l0 + a.dl * e + 540) % 360) - 180; self.phi = a.p0 + a.dp * e;
        if (a.dz) { self.zoom = clamp(a.z0 + a.dz * e, ZMIN, ZMAX); self.applyZoom(); self.syncZoomUi(); if (self.onZoom) self.onZoom(self.zoom); }
        need = true;
        if (k >= 1) self.anim = null;
      } else if (self.inertia) {
        var I = self.inertia;
        self.lam = ((self.lam + I.vl * dt + 540) % 360) - 180; self.phi = clamp(self.phi + I.vp * dt, -89, 89);
        var f = Math.pow(0.93, dt / 16); I.vl *= f; I.vp *= f; need = true;
        if (Math.hypot(I.vl, I.vp) < 0.0015) self.inertia = null;
      } else if (!self.target && !self.reduced() && now - self.idleAt > 4000) {
        self.lam = (self.lam + dt * 0.004 + 540) % 360 - 180; need = true;   // slow idle drift (~4 deg/s)
      }
      if (self.terr && self.terr.dur && now - self.terr.t0 <= self.terr.dur + 50) need = true;
      if (!need && self.target && !self.pin.hidden && now - (self._obsT || 0) > 300) { self.obstacles(true); if (self._obsChanged) need = true; }
      if (need) self.draw();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  global.HaloGlobe = HaloGlobe;
})(window);
