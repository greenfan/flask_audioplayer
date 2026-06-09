/**
 * Visualizer registry (stub). See docs/CUSTOM_VISUALIZERS.md.
 * Built-ins still live in player.js until refactor; this file defines the contract.
 */
(() => {
  const BUILTIN_VISUALIZERS = [
    { id: "burning-ship", label: "burning ship" },
    { id: "rndmind", label: "RNDMind" },
    { id: "radial", label: "radial" },
    { id: "diamond-radial", label: "diamond" },
    { id: "fractal-zoom", label: "fractal" },
    { id: "spectrum-bars", label: "bars" },
    { id: "waveform", label: "wave" },
    { id: "mirror-bars", label: "mirror" },
    { id: "peak-meters", label: "peaks" },
  ];

  const byId = Object.fromEntries(BUILTIN_VISUALIZERS.map((v) => [v.id, v]));

  window.VizRegistry = {
    list: () => BUILTIN_VISUALIZERS.slice(),
    get: (id) => byId[id] || BUILTIN_VISUALIZERS[0],
    populateSelect(selectEl) {
      if (!selectEl) return;
      const cur = selectEl.value;
      selectEl.innerHTML = "";
      for (const v of BUILTIN_VISUALIZERS) {
        const opt = document.createElement("option");
        opt.value = v.id;
        opt.textContent = v.label;
        selectEl.appendChild(opt);
      }
      if (byId[cur]) selectEl.value = cur;
    },
  };
})();
