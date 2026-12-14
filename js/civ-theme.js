/* Civ colour themes + civ hero art (v0.2.1). Classic script, no modules/fetch: works on file://.

   THEMES. css/themes/tokens-style-c.css (copied from the moodboard) defines one block per civ:
     [data-civ="<theme-id>"] { --accent; --accent-highlight; --surface; --glow }
   This script puts data-civ on <body> when a civ is selected on the halo timeline and removes it
   on deselect. Everything visual derives from those four tokens (css/themes/archive-observatory.css),
   so ADDING A CIV THEME = ADDING ONE BLOCK to the tokens file. No list to update here: whether a
   block exists is detected at runtime with a hidden probe element, and civs without a block simply
   keep the default Archive Observatory theme (no data-civ is set).
   Site ids that differ from the theme ids are mapped in ALIAS (an exact block always wins).

   HERO ART (civ detail pages). If <body data-civ-hero="../assets/civ/<id>/hero.jpg"> is present
   (written by tools/build_civ_pages.py only when the file exists), the image is load-tested with
   Image(); on success <body> gets .has-civ-hero and --civ-hero-img, and CSS paints it under a dark
   gradient. On failure nothing changes (theme gradient only; one silent request, no retries).
   Same for data-civ-pattern -> .has-civ-pattern / --civ-pattern (section dividers). */
(function (global) {
  'use strict';
  var doc = global.document, root = doc.documentElement;
  var ALIAS = { 'ancient-china': 'shang', 'ancient-greece': 'greece', 'achaemenid-persia': 'persia' };   // keep in sync with tools/build_civ_pages.py
  var cache = {}, baseAccent = null;

  if (!(global.CSS && global.CSS.registerProperty)) root.classList.add('no-at-property');

  function probeAccent(id) {
    // probe hangs off <html> (never themed) so the body's current theme cannot leak into it
    var p = doc.createElement('i');
    p.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;visibility:hidden';
    if (id) p.setAttribute('data-civ', id);
    root.appendChild(p);
    var cs = getComputedStyle(p), v = [cs.getPropertyValue('--accent'), cs.getPropertyValue('--surface'), cs.getPropertyValue('--accent-highlight')].join('|');
    root.removeChild(p);
    return v;
  }
  function hasBlock(id) {
    if (!id) return false;
    if (id in cache) return cache[id];
    if (baseAccent === null) baseAccent = probeAccent(null);
    return (cache[id] = probeAccent(id) !== baseAccent);
  }
  // site civ id -> theme id that has a block, or null
  function themeFor(id) {
    if (!id) return null;
    if (hasBlock(id)) return id;
    if (ALIAS[id] && hasBlock(ALIAS[id])) return ALIAS[id];
    return null;
  }
  function reduced() { return global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches; }

  function apply(civId, globe) {
    var body = doc.body, theme = themeFor(civId), cur = body.getAttribute('data-civ');
    if ((theme || null) === (cur || null)) return theme;
    if (theme) body.setAttribute('data-civ', theme); else body.removeAttribute('data-civ');
    body.setAttribute('data-civ-source', civId || '');
    if (!theme) body.removeAttribute('data-civ-source');
    if (globe && globe.themeChanged) globe.themeChanged(reduced() ? 0 : 950);
    return theme;
  }

  // ---- halo timeline (home page) ----
  doc.addEventListener('halo-timeline:select', function (e) {
    var d = e.detail || {}, it = d.item, tl = d.timeline;
    apply(it ? (it.civ || it.id) : null, tl && tl.globe);
  });

  // ---- civ detail pages: theme + hero art ----
  function setImage(attr, cls, prop) {
    var body = doc.body, url = body.getAttribute(attr);
    if (!url) return;
    var img = new Image();
    img.onload = function () {
      body.style.setProperty(prop, 'url("' + img.src.replace(/"/g, '%22') + '")');  // absolute URL: resolves the same on file:// and http
      body.classList.add(cls);
    };
    img.onerror = function () { body.classList.add(cls.replace('has-', 'no-')); };
    img.src = url;
  }
  function initPage() {
    // a timeline may already have a selection (e.g. ?select=rome ran before this script loaded)
    var els = doc.querySelectorAll('.halo-timeline, #timeline');
    for (var i = 0; i < els.length; i++) {
      var t = els[i].haloTimeline;
      if (t && t.selected) { apply(t.selected.civ || t.selected.id, t.globe); break; }
    }
    var body = doc.body, page = doc.querySelector('.civ-page[data-civ]');
    if (page && body.classList.contains('page-civ')) {
      // the build already wrote body[data-civ] when a block existed at build time; re-check at
      // runtime so a newly added block works without rebuilding (and a removed one is dropped)
      var want = themeFor(page.getAttribute('data-civ'));
      if (want) body.setAttribute('data-civ', want); else body.removeAttribute('data-civ');
      setImage('data-civ-hero', 'has-civ-hero', '--civ-hero-img');
      setImage('data-civ-pattern', 'has-civ-pattern', '--civ-pattern');
    }
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', initPage); else initPage();

  global.CivTheme = { apply: apply, themeFor: themeFor, hasBlock: hasBlock, ALIAS: ALIAS };
})(window);
