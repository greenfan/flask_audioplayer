# Custom HTML5 visualizers

Plan for a small plugin-style visualizer system on branch `feature/custom-visualizers`. The five existing canvas modes stay built-ins; new modes live under `static/js/visualizers/`.

## Plugin contract

Each visualizer is a plain object registered in `static/js/visualizers/registry.js`:

```js
{
  id: "spectrum-bars",       // value for <select> and sessionStorage
  label: "bars",             // short dropdown label
  draw(ctx, analyser, w, h) // called each animation frame
}
```

- `ctx` — 2D canvas context (already cleared/filled by host if needed; viz owns drawing)
- `analyser` — `AnalyserNode` from Web Audio (`fftSize` 256, smoothing 0.75)
- `w`, `h` — canvas pixel dimensions

The host (`player.js`) owns: `AudioContext`, `MediaElementSource`, `AnalyserNode`, resize, `requestAnimationFrame` loop, and persisting selected `id` in `sessionStorage` (`vizMode`).

## Registry

`registry.js` exports:

- `BUILTIN_VISUALIZERS` — array of five current modes (moved from inline `drawViz` branches)
- `getVisualizer(id)` — lookup with fallback to first built-in
- `populateVizSelect(selectEl)` — fills `<select id="viz-mode">` from registry order

Dropdown is auto-populated on load; no manual `<option>` edits in `index.html` once refactor lands.

## Adding a new visualizer

1. Create `static/js/visualizers/my-viz.js` exporting one plugin object (or attach to a global if not using modules yet).
2. Import or list it in `registry.js` and append to the registry array.
3. Include the script in `templates/index.html` **before** `player.js` (or bundle later).
4. Reload; pick the new label in the viz dropdown.

Example skeleton:

```js
export const myViz = {
  id: "my-viz",
  label: "mine",
  draw(ctx, analyser, w, h) {
    const buf = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(buf);
    // ...
  },
};
```

## Built-in modes (current)

| id | label |
|----|-------|
| `burning-ship` | burning ship |
| `radial` | radial |
| `diamond-radial` | diamond |
| `fractal-zoom` | fractal |
| `spectrum-bars` | bars |
| `waveform` | wave |
| `mirror-bars` | mirror |
| `peak-meters` | peaks |

Canvas height is **240px** (see `#viz` in `static/css/style.css`).

### Burning Ship (pre-rendered video)

- Module: `static/js/visualizers/burning-ship.js`
- Assets: `static/assets/burning-ship-preview.webm` (preview), `burning-ship-zoom.webm` (full, generated locally)
- Render: `make render-burning-ship` / `scripts/render-burning-ship.py`

## Optional later

- **External viz**: `VIZ_CONFIG_URL` or a JSON manifest listing script URLs + plugin metadata; load scripts dynamically and merge into registry (CSP and trust boundaries TBD).
- **Per-user default**: read `localStorage` before `sessionStorage`.
- **No Web Audio**: keep canvas idle or a static stealth pattern when analyser is unavailable.

## Refactor scope (not done yet)

Target ~50 lines moved out of `player.js` `drawViz`:

- Replace `webVizStyle` string branches with `const viz = getVisualizer(webVizStyle); viz.draw(...)`.
- Remove hard-coded `<option>` list from `index.html`; call `populateVizSelect` on DOM ready.

Until that refactor, `registry.js` is a stub documenting the contract; `player.js` still contains inline mode logic.

## Branch workflow

```bash
git checkout feature/custom-visualizers
# experiment: add static/js/visualizers/*.js, extend registry.js, wire script tags
# test in browser with gunicorn on 0.0.0.0:8888
git checkout main   # or merge when stable
```

Keep viz experiments on this branch so DEFAULT playlist / API work on `main` can ship independently.
