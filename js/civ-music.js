/* Ambient music for a civ page (v0.3.0). Up to 3 looping tracks per civ; no autoplay.
   Data: window.CIV_MUSIC[slug] from data/music/<slug>.js (tools/build_music.py <- music.json).
   Shape: { tracks: [{src, title, artist, year, license, licenseUrl, attribution, sourcePage, ...}, ...],
            caveats?: string[], ...track0 mirrors for older readers }.
   Legacy single-track objects with .src (no .tracks) still work.
   Off by default; on/off + volume remembered in localStorage (try/catch for file://).
   2–3 tracks: compact track picker (keyboard-accessible). Switching updates source + attribution;
   if playing, continues with the new track; if off, no autoplay. */
(function () {
  'use strict';
  var root = document.getElementById('civ'); if (!root) return;
  var slug = root.getAttribute('data-civ'), M = window.CIV_MUSIC && window.CIV_MUSIC[slug];
  if (!M) return;
  var tracks = (M.tracks && M.tracks.length) ? M.tracks.slice() : (M.src ? [M] : []);
  tracks = tracks.filter(function (t) { return t && t.src; });
  if (!tracks.length) return;
  var KEY_ON = 'ah.music.on', KEY_VOL = 'ah.music.volume', KEY_TR = 'ah.music.track.' + slug;
  function get(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  function set(k, v) { try { window.localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } }
  function h(tag, attrs, parent, text) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text; if (parent) parent.appendChild(e); return e;
  }
  var host = document.querySelector('.civ-hero') || root;
  var box = h('section', { 'class': 'civ-music' + (tracks[0].fake || M.fake ? ' is-fake' : ''), 'aria-label': 'Ambient music' }, host);
  var row = h('div', { 'class': 'civ-music-row' }, box);
  var btn = h('button', { type: 'button', 'class': 'civ-music-toggle', 'aria-pressed': 'false', 'aria-describedby': 'civ-music-credit' }, row);
  h('span', { 'class': 'civ-music-icon', 'aria-hidden': 'true' }, btn);
  h('span', { 'class': 'civ-music-label' }, btn, 'Ambient music');
  btn.appendChild(document.createTextNode(' '));
  var state = h('span', { 'class': 'civ-music-state' }, btn, 'off');
  var volWrap = h('label', { 'class': 'civ-music-vol' }, row);
  h('span', { 'class': 'civ-music-vol-label' }, volWrap, 'Volume');
  var vol = h('input', { type: 'range', min: '0', max: '100', step: '5' }, volWrap);
  if (M.provisional || tracks[0].provisional) h('span', { 'class': 'civ-music-prov', title: 'A stand-in track; it may be replaced' }, row, 'Provisional');

  var picker = null, pickBtns = [];
  if (tracks.length > 1) {
    picker = h('div', { 'class': 'civ-music-tracks', role: 'group', 'aria-label': 'Choose a track' }, row);
    tracks.forEach(function (t, i) {
      var b = h('button', { type: 'button', 'class': 'civ-music-track', 'aria-pressed': i === 0 ? 'true' : 'false',
        'data-i': String(i), 'aria-label': 'Track ' + (i + 1) + ' of ' + tracks.length + ': ' + (t.title || 'Untitled') }, picker, String(i + 1));
      h('span', { 'class': 'civ-music-track-title', 'aria-hidden': 'true' }, b, t.title || ('Track ' + (i + 1)));
      pickBtns.push(b);
      b.addEventListener('click', function () { select(i, true); });
    });
  }

  var credit = h('p', { 'class': 'civ-music-credit', id: 'civ-music-credit' }, box);
  var noteHost = h('div', { 'class': 'civ-music-notes' }, box);
  var live = h('span', { 'class': 'visually-hidden', 'aria-live': 'polite' }, box);

  var audio = new Audio(); audio.loop = true; audio.preload = 'none'; audio.hidden = true; box.appendChild(audio);
  var v0 = parseInt(get(KEY_VOL), 10); if (!(v0 >= 0 && v0 <= 100)) v0 = 40;
  vol.value = String(v0); audio.volume = v0 / 100; vol.setAttribute('aria-valuetext', v0 + '%');
  var on = false, waiting = null, idx = 0;
  var saved = parseInt(get(KEY_TR), 10);
  if (saved >= 0 && saved < tracks.length) idx = saved;

  function fillCredit(t) {
    credit.textContent = '';
    credit.appendChild(document.createTextNode('“' + (t.title || 'Untitled') + '”' + (t.artist ? ' by ' + t.artist : '') + (t.year ? ' (' + t.year + ')' : '')));
    if (t.attribution) h('span', { 'class': 'civ-music-attr' }, credit, t.attribution);
    var links = h('span', { 'class': 'civ-music-links' }, credit);
    var src = t.sourcePage || t.attributionUrl;
    if (src) h('a', { href: src, target: '_blank', rel: 'noopener noreferrer' }, links, 'Source');
    if (t.license) {
      if (src) links.appendChild(document.createTextNode(' · '));
      t.licenseUrl ? h('a', { href: t.licenseUrl, target: '_blank', rel: 'noopener noreferrer license' }, links, 'License: ' + t.license)
                   : links.appendChild(document.createTextNode('License: ' + t.license));
    }
    noteHost.textContent = '';
    var notes = (t.caveats && t.caveats.length) ? t.caveats : (M.caveats || []);
    notes.forEach(function (n) { h('p', { 'class': 'civ-music-note' }, noteHost, n); });
  }

  function show(isOn, msg) {
    on = isOn; btn.setAttribute('aria-pressed', String(isOn)); state.textContent = isOn ? 'on' : 'off';
    box.classList.toggle('is-on', isOn); if (msg) { live.textContent = ''; setTimeout(function () { live.textContent = msg; }, 30); }
  }
  function play(fromGesture) {
    var p; try { p = audio.play(); } catch (e) { p = null; }
    show(true, fromGesture ? 'Ambient music on' : null);
    if (p && p.catch) p.catch(function (err) {
      if (err && err.name === 'NotAllowedError' && !fromGesture) armGesture();
      else { show(false, 'Music could not be played'); box.classList.add('is-error'); }
    });
  }
  function armGesture() {
    show(false); box.classList.add('is-waiting'); state.textContent = 'off · resumes on your next click';
    waiting = function (e) { if (e.target === btn || btn.contains(e.target)) return; disarm(); play(true); };
    document.addEventListener('pointerdown', waiting, true); document.addEventListener('keydown', waiting, true);
  }
  function disarm() { if (!waiting) return; document.removeEventListener('pointerdown', waiting, true); document.removeEventListener('keydown', waiting, true); waiting = null; box.classList.remove('is-waiting'); }

  function select(i, fromUser) {
    if (i < 0 || i >= tracks.length) return;
    var wasOn = on; idx = i; set(KEY_TR, String(i));
    pickBtns.forEach(function (b, j) { b.setAttribute('aria-pressed', j === i ? 'true' : 'false'); });
    var t = tracks[i];
    fillCredit(t);
    audio.pause();
    audio.src = t.src;
    box.classList.remove('is-error');
    if (wasOn) play(!!fromUser);
    else if (fromUser) live.textContent = 'Selected track ' + (i + 1) + ': ' + (t.title || '');
  }

  btn.addEventListener('click', function () {
    disarm();
    if (on) { audio.pause(); show(false, 'Ambient music off'); set(KEY_ON, '0'); }
    else { play(true); set(KEY_ON, '1'); }
  });
  vol.addEventListener('input', function () { audio.volume = vol.value / 100; vol.setAttribute('aria-valuetext', vol.value + '%'); set(KEY_VOL, vol.value); });
  audio.addEventListener('error', function () { if (on) show(false, 'Music could not be loaded'); box.classList.add('is-error'); });

  select(idx, false);
  if (get(KEY_ON) === '1') play(false);
})();
