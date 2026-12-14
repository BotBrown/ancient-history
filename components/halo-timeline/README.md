# Halo Timeline component

Portable, dependency-free curved timeline with an optional rotating night-Earth.

```html
<link rel="stylesheet" href="components/halo-timeline/halo-timeline.css">
<script src="components/halo-timeline/halo-globe.js" defer></script>   <!-- optional -->
<script src="components/halo-timeline/halo-timeline.js" defer></script>
<div class="halo-timeline" data-halo-timeline
     data-src="components/halo-timeline/data/civilizations.json"
     data-globe="components/halo-timeline/data/earth-110m.json"
     data-label="Timeline of civilizations"></div>
```

- Theme: override `--ht-*` custom properties on `.halo-timeline` (see the top of `halo-timeline.css`; the site theme is `css/themes/archive-observatory.css`).
- Data: `halo-timeline.schema.json`. Regenerate from the Researcher's shortlist: `python3 tools/convert_shortlist.py` (it never edits the source).
- No-JS list: `python3 tools/prerender_fallback.py data/civilizations.json ../../timeline-demo.html`.
- API: listen for `halo-timeline:ready` (`e.detail.timeline`) and `halo-timeline:select` (`e.detail.item`); methods `select(id)`, `panToYear(y)`, `zoom(f)`, `setScale(cfg)`. Both events bubble. The homepage (`index.html`) accepts `?select=<id>` and `#civ-<id>`. Data: `window.HALO_DATA` (classic script, file://-safe) → inline JSON → fetch(`data-src`).
- Earth data: Natural Earth 1:110m land + populated places (public domain).

## v0.2 additions

- `zoomToItem(item)` zooms to an item's span (×1.5, clamped) and selects it silently.
- **Milestone card.** One shared card (`.ht-ms-card`, `role=group`) opens on marker hover/focus/tap. It shows the full text and a "Read in the story" link built from `item.url + '#story-' + m.storySectionId`. It falls back to `#story` when the id is missing or not in `item.storyIds`. Placement: it flips above/below the marker and clamps inside the root and viewport. A tap pins it. Escape, × or an outside tap closes it and returns focus to the marker. Tab moves from the marker into the card, and Tab past the card's last element continues to the next marker. While it is open, the marker has `aria-describedby` set to the card description and `aria-expanded=true`. Theme it with `--ht-ms-card-bg`, `--ht-accent` and `--ht-link`.
- **Short labels.** They are placed greedily (10 on desktop, 4 on phone), with staggered rows and three anchors, clamped, and they avoid medallions, markers and curved SVG names. Labels that don't fit are dropped; the card always has the full text.
- **Detail panel.** It has a "Milestones (n)" list (each entry opens the milestone panel with its story link) and "Zoom to milestones".
- **Globe.** Secondary `locations[]` are drawn as smaller pins on top of the primary pin.

## v0.2.1

- **Zoom.** It is target-based, with bounds `ZOOM_MIN` .03 and `ZOOM_MAX` 1.1. Widened spans are recomputed every frame. `.ht-ext` (the wider-dating extension) is stroke-only. The zoom buttons get `aria-disabled` at the limits.
- **Selection event.** `halo-timeline:select` fires on the root with `detail: { item, timeline }` when an item is selected, and `{ item: null, timeline }` when it is deselected. The site's `js/civ-theme.js` uses it to set `body[data-civ]`.
- **Theme tokens.**
  - `--ht-accent-text` is used for small text; it defaults to `--ht-accent`.
  - `--ht-surface`, `--ht-glow` and `--ht-glow-cool` replace the hard-coded rgba colours.
  - `globe.themeChanged(ms)` re-reads the globe colours (pin, coast, light, ocean and land) every frame for `ms` milliseconds, so the canvas follows CSS colour transitions.
- **Territory (optional).**
  - If `window.HALO_TERRITORY` exists (a classic `<script>`, so file:// works), the globe draws territories. Shape: `{ <civId>: { peak: {territoryId}, byMs: {<milestoneId>: <territoryId>}, territories: [{id, year, yearEnd, label, kind, confidence, notes, geometry, subdivisions?, places?}], attribution } }`.
  - `globe.setTerritory(t, ms = 600)` crossfades to territory `t` (or `null` to clear). It is instant under `prefers-reduced-motion`.
  - The timeline calls it on select (peak), on deselect (clear) and when a milestone opens (that milestone's shape). The `.ht-terr-cap` caption ("Approximate borders", label, years, kind, confidence, notes, attribution if non-empty) sits under the stage.
  - Colours: `--ht-territory` (defaults to `--ht-earth-pin`) and `--ht-territory-label`.
  - Without the data nothing changes: no caption, no drawing.

## v0.2.2

- **Territory chip.** `.ht-terr-chip` ("Approximate borders", `aria-hidden`; the caption carries the text for screen readers) sits on the globe stage whenever a shape is drawn (`globe.chip`).
- **Confidence.** `.ht-terr-conf[data-level]` reads "Confidence: <level>" in the caption and in the milestone card; low gets a dashed outline, not just a colour.
- **Pin label placement.** `draw()` collects place-label boxes in `globe.placeBoxes`. The pin label tries several anchors and takes the lowest score: never over the chip, then never over a secondary pin, then stay in bounds, then the least overlap with place labels.

- **v0.7 face-on halo.** The halo is a true circle concentric with the globe (no ellipse; --ht-ellipse is ignored). halo-timeline.js derives the ring from the globe (centre, radius and the zoom slider/pinch/wheel) and re-lays out on stage resize, window resize, orientation change and every globe zoom step. New tokens: --ht-globe-r-w (globe radius / stage width, 0 = fit the width) and --ht-globe-edge.

- **v0.8 time zoom and marker drags.** Two-finger pinch (touch), Ctrl+wheel / trackpad pinch and the +/- buttons zoom the TIME axis about the focal date (span clamped to ZOOM_MIN..ZOOM_MAX of the full range); the globe zoom slider, plain wheel over the globe and double-tap zoom the globe only. A drag that starts on a civ or milestone marker, bar or label pans the timeline; movement under 8 px is a tap and activates the marker, and the click after a drag is swallowed. While two fingers are down the globe is suspended (globe.suspend), so pinching never spins or zooms it.
