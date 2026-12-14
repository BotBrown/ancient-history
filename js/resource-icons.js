/*! Resource icons: a tiny self-contained line-icon set for the civ detail resource cards.
 * Data keywords (resource.icon, e.g. "wheat", "llama", "water-wheel") map to one of ~24 glyphs;
 * unknown keywords fall back to a glyph for the resource's category (food, material, luxury,
 * trade-good, currency, technology). Icons are decorative (aria-hidden): the card's name says it.
 * Themeable: stroke = currentColor (defaults to the card's category colour via --res-icon-color).
 * Classic script (no modules/fetch) so it works on file://.  API: window.ResIcons.svg(keyword, category)
 */
(function (global) {
  'use strict';
  var G = {   // 24x24, stroked paths
    grain: 'M12 21V6M12 6c-1.5-1-2-2.5-2-4 1.5.5 2 2 2 4zm0 0c1.5-1 2-2.5 2-4-1.5.5-2 2-2 4M12 11c-2 0-3.5-1.5-4-3.5 2 0 3.5 1.5 4 3.5zm0 0c2 0 3.5-1.5 4-3.5-2 0-3.5 1.5-4 3.5M12 16c-2 0-3.5-1.5-4-3.5 2 0 3.5 1.5 4 3.5zm0 0c2 0 3.5-1.5 4-3.5-2 0-3.5 1.5-4 3.5',
    tuber: 'M5 14c0-4.5 3.5-8 8-8 3.5 0 6 2.5 6 5.5 0 4.5-4 8.5-8.5 8.5C7.5 20 5 17.5 5 14zM10 11h.01M14 10h.01M12 15h.01M15.5 14h.01',
    fruit: 'M12 9a5.5 5.5 0 1 0 .01 0M12 9V5.5M12 6c1-2 3-3 5-2.5-1 2-3 3-5 2.5',
    leaf: 'M5 19C5 10.5 10.5 5 19 5c0 8.5-5.5 14-14 14zM5 19l9-9M10 14h3.5M13 11V7.5',
    animal: 'M4 12c0-2 1.5-3 3.5-3H15l1.5-4 1 .5 1 .5-.5 3.5c1 .5 1.5 1.5 1.5 2.5V14H18v6M15 14v6M7 13v7M10 14v6M4 12v2',
    feather: 'M20 4C11 4 6 9.5 6 18M6 18l-2 2M6 18c5 0 10-3.5 12-9.5M9 14h5M11 10.5h5',
    jar: 'M9 3h6M10 3v3C7 7 5.5 9.5 5.5 13c0 4.5 3 7.5 6.5 7.5s6.5-3 6.5-7.5c0-3.5-1.5-6-4.5-7V3M6 12h12',
    cloth: 'M4 5h16v14H4zM4 9.5h16M4 14.5h16M9 5v14M15 5v14',
    coin: 'M12 3a9 9 0 1 0 .01 0M12 3.5v0M12 7a5 5 0 1 0 .01 0',
    ingot: 'M3 18l2.5-6h13L21 18zM7.5 12 9 8h6l1.5 4',
    gem: 'M7 4h10l4 5-9 11L3 9zM3 9h18M9.5 4 12 20l2.5-16',
    water: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11zM9 14.5a3 3 0 0 0 3 3',
    wheel: 'M12 4a8 8 0 1 0 .01 0M12 9.5a2.5 2.5 0 1 0 .01 0M12 4v5.5M12 14.5V20M4 12h5.5M14.5 12H20M6.3 6.3l4 4M13.7 13.7l4 4M17.7 6.3l-4 4M10.3 13.7l-4 4',
    road: 'M7 21 10 3M17 21 14 3M12 5v2.5M12 10.5v2.5M12 16v3',
    building: 'M3 21h18M5 21V10l7-5 7 5v11M9.5 21v-6h5v6',
    terraces: 'M3 20h18M3 20v-4h5v-4h5V8h5V4h3',
    stone: 'M3 20h18M4 20v-5h7v5M13 20v-5h7v5M7.5 15v-5h9v5',
    book: 'M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5zM5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3M9 7h6',
    quipu: 'M3 4h18M7 4v15M12 4v17M17 4v12M7 9.5a1 1 0 1 0 .01 0M7 14.5a1 1 0 1 0 .01 0M12 8a1 1 0 1 0 .01 0M12 16a1 1 0 1 0 .01 0M17 11a1 1 0 1 0 .01 0',
    person: 'M12 4a3 3 0 1 0 .01 0M6 21c0-4.5 2.7-7.5 6-7.5s6 3 6 7.5',
    chain: 'M10 13.5 8 15.5a3 3 0 0 1-4.2-4.2L6.5 8.5a3 3 0 0 1 4.2 0M14 10.5l2-2a3 3 0 0 1 4.2 4.2l-2.7 2.8a3 3 0 0 1-4.2 0M9 15l6-6',
    salt: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12 4 7.5',
    honey: 'M12 3l7 4v8l-7 4-7-4V7zM12 8l3.5 2v4L12 16l-3.5-2v-4z',
    palette: 'M12 3a9 9 0 0 0 0 18c1.5 0 2-1 2-2s-1-1.5-1-2.5 1-1.5 2-1.5h2.5a3.5 3.5 0 0 0 3.5-3.5C21 6.5 17 3 12 3zM8 9.5h.01M12 7h.01M16 9.5h.01M7.5 14h.01',
    bag: 'M9 3h6l-1.5 3.5C17.5 8.5 20 12 20 15.5 20 18.5 18 21 15 21H9c-3 0-5-2.5-5-5.5C4 12 6.5 8.5 10.5 6.5zM9.5 6.5h5',
    gear: 'M12 8.5a3.5 3.5 0 1 0 .01 0M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1',
    dot: 'M12 6a6 6 0 1 0 .01 0',
    boat: 'M3 14h18l-2.5 4.5h-13zM12 14V4M12 5l5 7h-5',
    calendar: 'M4 6h16v14H4zM4 10h16M8 3.5v4M16 3.5v4M8 14h2M12 14h2M16 14h0M8 17h2M12 17h2',
    shield: 'M12 3l7.5 3v5.5c0 4.5-3.2 8-7.5 9.5-4.3-1.5-7.5-5-7.5-9.5V6zM12 8v8M8.5 12h7',
    fish: 'M3.5 12c3-4.5 9-5.5 13-2l3.5-3v10l-3.5-3c-4 3.5-10 2.5-13-2zM8 11.2v.01'
  };
  var A = {   // keyword -> glyph (extend freely; parts of hyphenated keywords are tried too)
    grain: 'grain wheat barley rice maize corn quinoa millet sorghum sugar cane',
    tuber: 'tuber potato oca yam cassava manioc chuno',
    fruit: 'fruit pepper chili cacao squash avocado olive grapes grape fig palm date almond nut aubergine vegetable garden',
    leaf: 'leaf sprout milpa coca herb tea medicine tobacco plant',
    animal: 'animal turkey deer dog pig llama alpaca horse sheep goat guinea pig cattle camel fur meat hide',
    feather: 'feather bird guano',
    jar: 'jar cup incense copal vase pottery pot dye bowl lustre glass amphora beer',
    cloth: 'cloth silk robe wool cotton carpet textile silkworm tiraz linen',
    coin: 'coin shell coins money silver currency dirham dinar',
    ingot: 'gold ingot copper bronze iron tin metal',
    gem: 'gem ivory beads bead rose saffron jewel pearl perfume amber',
    water: 'water irrigation canal',
    wheel: 'wheel water-wheel noria mill',
    road: 'road runner route chasqui',
    building: 'storehouse building temple palace granary',
    terraces: 'terraces terrace',
    stone: 'stone blade obsidian axe flint lime limestone masonry brick',
    book: 'scroll glyph codex book parchment paper writing',
    quipu: 'quipu khipu',
    person: 'people hands labour labor person mitimaes',
    chain: 'chain slave',
    salt: 'salt',
    honey: 'honey wax',
    palette: 'pigment ochre paint',
    bag: 'bag sack',
    boat: 'boat canoe ship',
    calendar: 'calendar',
    shield: 'shield armor armour weapon',
    fish: 'fish manatee seafood'
  };
  var CAT = { food: 'grain', material: 'stone', luxury: 'gem', 'trade-good': 'bag', currency: 'coin', technology: 'gear' };
  var KW = {};
  Object.keys(A).forEach(function (g) { A[g].split(' ').forEach(function (k) { if (!KW[k]) KW[k] = g; }); });

  function pick(keyword, category) {
    var k = String(keyword || '').toLowerCase().trim().replace(/[\s_]+/g, '-');
    if (G[k]) return k;
    if (KW[k]) return KW[k];
    var parts = k.split('-');
    for (var i = 0; i < parts.length; i++) if (KW[parts[i]]) return KW[parts[i]];
    return CAT[String(category || '').toLowerCase()] || 'dot';
  }
  function svg(keyword, category) {
    var NS = 'http://www.w3.org/2000/svg', name = pick(keyword, category);
    var e = document.createElementNS(NS, 'svg');
    e.setAttribute('viewBox', '0 0 24 24'); e.setAttribute('width', '24'); e.setAttribute('height', '24');
    e.setAttribute('aria-hidden', 'true'); e.setAttribute('focusable', 'false');
    e.setAttribute('class', 'res-icon res-icon-' + name); e.setAttribute('data-icon', name);
    var p = document.createElementNS(NS, 'path'); p.setAttribute('d', G[name]); e.appendChild(p);
    return e;
  }
  global.ResIcons = { svg: svg, pick: pick, glyphs: G, categories: CAT };
})(window);
