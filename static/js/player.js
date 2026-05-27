(() => {
  const audio = document.getElementById("audio");
  const playBtn = document.getElementById("play");
  const prevBtn = document.getElementById("prev");
  const nextBtn = document.getElementById("next");
  const seek = document.getElementById("seek");
  const volume = document.getElementById("volume");
  const titleEl = document.getElementById("title");
  const metaEl = document.getElementById("meta");
  const elapsedEl = document.getElementById("elapsed");
  const durationEl = document.getElementById("duration");
  const listEl = document.getElementById("list");
  const searchInput = document.getElementById("search");
  const searchBtn = document.getElementById("search-btn");
  const statsEl = document.getElementById("stats");
  const pagePrev = document.getElementById("page-prev");
  const pageNext = document.getElementById("page-next");
  const pageInfo = document.getElementById("page-info");
  const crumbEl = document.getElementById("crumb");
  const navTabs = document.querySelectorAll(".nav-tab");
  const defaultCountEl = document.getElementById("default-count");
  const vizCanvas = document.getElementById("viz");
  const vizModeSelect = document.getElementById("viz-mode");
  const VIZ_LEGACY = { radial: "diamond-radial" };
  let storedViz = sessionStorage.getItem("vizMode") || "diamond-radial";
  if (VIZ_LEGACY[storedViz]) storedViz = VIZ_LEGACY[storedViz];
  let webVizStyle = storedViz;

  let currentId = null;
  let playlistTotal = 0;
  const pageSize = 100;
  let listOffset = 0;
  let listTotal = 0;
  let view = "genres";
  let drill = null;
  let userPaused = false;
  let wakeLock = null;
  let keepAliveOsc = null;

  const fmt = (s) => {
    if (!isFinite(s) || s < 0) return "0:00";
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec.toString().padStart(2, "0")}`;
  };

  const escapeHtml = (s) => {
    const d = document.createElement("div");
    d.textContent = s;
    return d.innerHTML;
  };

  const setNowPlaying = (t) => {
    titleEl.textContent = t.title || "—";
    metaEl.textContent = [t.creator, t.album, t.genre].filter(Boolean).join(" · ") || t.path || "—";
    document.querySelectorAll(".browse-list li.track-row").forEach((li) => {
      li.classList.toggle("active", Number(li.dataset.id) === t.id);
    });
    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title || "—",
        artist: t.creator || "",
        album: t.album || "",
      });
    }
  };

  const requestWakeLock = async () => {
    if (!("wakeLock" in navigator)) return;
    try {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
    } catch (_) { /* unsupported or denied */ }
  };

  const releaseWakeLock = async () => {
    if (!wakeLock) return;
    try { await wakeLock.release(); } catch (_) { /* ignore */ }
    wakeLock = null;
  };

  const startKeepAlive = () => {
    initAudioGraph();
    if (!audioCtx || keepAliveOsc) return;
    keepAliveOsc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    gain.gain.value = 0.0001;
    keepAliveOsc.connect(gain);
    gain.connect(audioCtx.destination);
    keepAliveOsc.start();
  };

  const stopKeepAlive = () => {
    if (!keepAliveOsc) return;
    try { keepAliveOsc.stop(); } catch (_) { /* already stopped */ }
    keepAliveOsc.disconnect();
    keepAliveOsc = null;
  };

  const playNextGlobal = async () => {
    if (currentId == null) return;
    let nextId = currentId + 1;
    while (nextId < playlistTotal) {
      const res = await fetch(`/api/track/${nextId}`);
      if (res.ok) {
        const t = await res.json();
        if (t.exists) {
          await loadTrack(nextId);
          return;
        }
      }
      nextId += 1;
    }
    playBtn.textContent = "▶";
  };

  const loadTrack = async (id, autoplay = true) => {
    const res = await fetch(`/api/track/${id}`);
    if (!res.ok) return;
    const t = await res.json();
    if (!t.exists) {
      metaEl.textContent = "file missing on server";
      return;
    }
    currentId = id;
    setNowPlaying(t);

    audio.src = `/api/stream/${id}`;
    if (autoplay) {
      try { await audio.play(); } catch (_) { /* gesture */ }
    }
    playBtn.textContent = audio.paused ? "▶" : "❚❚";
  };

  const updateCrumb = () => {
    if (!drill) {
      crumbEl.classList.add("hidden");
      crumbEl.innerHTML = "";
      return;
    }
    const label = drill.type === "genre" ? "Genres" : "Artists";
    crumbEl.classList.remove("hidden");
    crumbEl.innerHTML = `<button type="button" id="crumb-back">← ${label}</button> · ${escapeHtml(drill.name)}`;
    document.getElementById("crumb-back").addEventListener("click", () => {
      drill = null;
      listOffset = 0;
      updateCrumb();
      loadBrowse();
    });
  };

  const setView = (v) => {
    view = v;
    drill = null;
    listOffset = 0;
    navTabs.forEach((tab) => tab.classList.toggle("active", tab.dataset.view === v));
    updateCrumb();
    loadBrowse();
  };

  const renderGroups = (items, label) => {
    const q = searchInput.value.trim().toLowerCase();
    const filtered = q
      ? items.filter((g) => g.name.toLowerCase().includes(q))
      : items;
    listEl.innerHTML = "";
    filtered.forEach((g) => {
      const li = document.createElement("li");
      li.innerHTML = `<span class="label">${escapeHtml(g.name)}</span><span class="count">${g.count}</span>`;
      li.addEventListener("click", () => {
        drill = { type: view === "artists" ? "artist" : "genre", name: g.name };
        listOffset = 0;
        updateCrumb();
        loadBrowse();
      });
      listEl.appendChild(li);
    });
    pagePrev.disabled = pageNext.disabled = true;
    pageInfo.textContent = q ? `${label} · ${filtered.length} match` : `${label} · ${filtered.length}`;
  };

  const refreshDefaultCount = async () => {
    try {
      const res = await fetch("/api/playlists/DEFAULT");
      if (!res.ok) return;
      const data = await res.json();
      if (defaultCountEl) defaultCountEl.textContent = `(${data.count})`;
    } catch (_) { /* ignore */ }
  };

  const addToDefault = async (trackId, btn) => {
    btn.disabled = true;
    try {
      const res = await fetch("/api/playlists/DEFAULT/add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ track_id: trackId }),
      });
      if (!res.ok) return;
      btn.textContent = "✓";
      btn.classList.add("added");
      setTimeout(() => {
        btn.textContent = "+";
        btn.classList.remove("added");
        btn.disabled = false;
      }, 900);
      refreshDefaultCount();
    } catch (_) {
      btn.disabled = false;
    }
  };

  const renderTracks = (items, totalLabel) => {
    listEl.innerHTML = "";
    items.forEach((t) => {
      const li = document.createElement("li");
      li.className = "track-row";
      li.dataset.id = t.id;
      if (!t.exists) li.classList.add("missing");
      const sub = [t.creator, t.genre].filter(Boolean).join(" · ");
      const main = document.createElement("div");
      main.className = "track-main";
      main.innerHTML = `<span class="idx">${String(t.id).padStart(5, "0")}</span><span class="label">${escapeHtml(t.title)}${sub ? " — " + escapeHtml(sub) : ""}</span>`;
      main.addEventListener("click", () => loadTrack(t.id));
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "track-add-btn";
      addBtn.title = "Add to DEFAULT";
      addBtn.textContent = "+";
      addBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        addToDefault(t.id, addBtn);
      });
      li.appendChild(main);
      li.appendChild(addBtn);
      listEl.appendChild(li);
    });
    pageInfo.textContent = totalLabel;
    pagePrev.disabled = listOffset <= 0;
    pageNext.disabled = listOffset + pageSize >= listTotal;
  };

  const buildTrackUrl = () => {
    const q = searchInput.value.trim();
    const params = new URLSearchParams({
      offset: String(listOffset),
      limit: String(pageSize),
    });
    if (q) params.set("q", q);

    if (drill) {
      if (drill.type === "genre") params.set("genre", drill.name);
      else params.set("artist", drill.name);
      return `/api/browse/tracks?${params}`;
    }
    if (q || view === "all") {
      if (q) return `/api/playlist?${params}`;
      return `/api/playlist?${params}`;
    }
    return null;
  };

  const loadBrowse = async () => {
    const q = searchInput.value.trim();

    if (view === "default") {
      const params = new URLSearchParams({
        offset: String(listOffset),
        limit: String(pageSize),
      });
      const q = searchInput.value.trim();
      if (q) params.set("q", q);
      const res = await fetch(`/api/playlists/DEFAULT?${params}`);
      if (!res.ok) {
        pageInfo.textContent = "load error";
        return;
      }
      const data = await res.json();
      listTotal = data.total;
      const label = q
        ? `DEFAULT · search · ${data.total} hits · ${listOffset + 1}–${listOffset + data.items.length}`
        : `DEFAULT · ${listOffset + 1}–${listOffset + data.items.length} / ${data.total}`;
      renderTracks(data.items, label);
      return;
    }

    if (drill || view === "all" || q) {
      const url = buildTrackUrl();
      if (!url) return;
      const res = await fetch(url);
      if (!res.ok) {
        pageInfo.textContent = "load error";
        return;
      }
      const data = await res.json();
      listTotal = data.total;
      let label;
      if (q) {
        label = `search · ${data.total} hits · ${listOffset + 1}–${listOffset + data.items.length}`;
      } else if (drill) {
        label = `${drill.name} · ${listOffset + 1}–${listOffset + data.items.length} / ${data.total}`;
      } else {
        label = `all · ${listOffset + 1}–${listOffset + data.items.length} / ${data.total}`;
      }
      renderTracks(data.items, label);
      return;
    }

    const endpoint = view === "artists" ? "/api/browse/artists" : "/api/browse/genres";
    const res = await fetch(endpoint);
    const data = await res.json();
    renderGroups(data.items, view === "artists" ? "artists" : "genres");
  };

  const fetchStats = async () => {
    const res = await fetch("/api/stats");
    const s = await res.json();
    playlistTotal = s.total;
    statsEl.textContent = `${s.existing}/${s.total} tracks`;
  };

  playBtn.addEventListener("click", async () => {
    if (!audio.src) return;
    if (audio.paused) {
      userPaused = false;
      audio.play();
    } else {
      userPaused = true;
      audio.pause();
    }
  });

  audio.addEventListener("play", () => {
    playBtn.textContent = "❚❚";
    initAudioGraph();
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
    startKeepAlive();
    requestWakeLock();
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing";
  });

  audio.addEventListener("pause", () => {
    if (document.hidden && !userPaused && audio.src && !audio.ended) {
      audio.play().catch(() => { /* iOS may block */ });
      return;
    }
    playBtn.textContent = "▶";
    stopKeepAlive();
    releaseWakeLock();
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused";
  });

  prevBtn.addEventListener("click", async () => {
    if (currentId == null) return;
    loadTrack(Math.max(0, currentId - 1));
  });

  nextBtn.addEventListener("click", async () => {
    if (currentId == null) return;
    playNextGlobal();
  });

  audio.addEventListener("ended", () => {
    if (currentId == null) return;
    playNextGlobal();
  });

  volume.addEventListener("input", () => {
    audio.volume = volume.value / 100;
  });
  audio.volume = volume.value / 100;

  seek.addEventListener("input", () => {
    if (!audio.duration) return;
    audio.currentTime = (seek.value / 1000) * audio.duration;
  });

  audio.addEventListener("timeupdate", () => {
    if (!audio.duration) return;
    seek.value = Math.floor((audio.currentTime / audio.duration) * 1000);
    seek.dataset.durationSec = String(audio.duration);
    elapsedEl.textContent = fmt(audio.currentTime);
    durationEl.textContent = fmt(audio.duration);
  });

  audio.addEventListener("loadedmetadata", () => {
    durationEl.textContent = fmt(audio.duration);
    seek.dataset.durationSec = String(audio.duration);
  });

  const runSearch = () => {
    listOffset = 0;
    loadBrowse();
  };

  searchBtn.addEventListener("click", runSearch);
  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") runSearch();
  });

  pagePrev.addEventListener("click", () => {
    listOffset = Math.max(0, listOffset - pageSize);
    loadBrowse();
  });
  pageNext.addEventListener("click", () => {
    listOffset += pageSize;
    loadBrowse();
  });

  navTabs.forEach((tab) => {
    tab.addEventListener("click", () => setView(tab.dataset.view));
  });

  if (vizModeSelect) {
    vizModeSelect.value = webVizStyle;
    vizModeSelect.addEventListener("change", () => {
      webVizStyle = vizModeSelect.value;
      sessionStorage.setItem("vizMode", webVizStyle);
    });
  }

  let audioCtx, analyser, source, vizAnim;
  const vizCtx = vizCanvas.getContext("2d");
  let vizLogicalW = 640;
  let vizLogicalH = 72;

  const resizeViz = () => {
    const rect = vizCanvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    vizLogicalW = Math.floor(rect.width) || 640;
    vizLogicalH = 72;
    vizCanvas.width = Math.max(1, Math.floor(vizLogicalW * dpr));
    vizCanvas.height = Math.max(1, Math.floor(vizLogicalH * dpr));
    vizCanvas.style.width = `${vizLogicalW}px`;
    vizCanvas.style.height = `${vizLogicalH}px`;
    vizCtx.setTransform(1, 0, 0, 1, 0, 0);
    vizCtx.scale(dpr, dpr);
    vizCtx.imageSmoothingEnabled = true;
    if ("imageSmoothingQuality" in vizCtx) vizCtx.imageSmoothingQuality = "high";
  };
  window.addEventListener("resize", resizeViz);
  resizeViz();

  const initAudioGraph = () => {
    if (audioCtx) return;
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.78;
    source = audioCtx.createMediaElementSource(audio);
    source.connect(analyser);
    analyser.connect(audioCtx.destination);
  };

  const VIZ_COLOR = {
    blue: { r: 42, g: 107, b: 255 },
    green: { r: 42, g: 212, b: 122 },
    white: { r: 245, g: 248, b: 255 },
  };

  const lerp = (a, b, t) => a + (b - a) * t;
  const lerpRgb = (c0, c1, t) => ({
    r: Math.round(lerp(c0.r, c1.r, t)),
    g: Math.round(lerp(c0.g, c1.g, t)),
    b: Math.round(lerp(c0.b, c1.b, t)),
  });
  const rgbCss = (c) => `rgb(${c.r},${c.g},${c.b})`;

  const diamondEdgeRadius = (angle, rx, ry) => {
    const c = Math.abs(Math.cos(angle));
    const s = Math.abs(Math.sin(angle));
    const denom = c / rx + s / ry;
    return denom > 0 ? 1 / denom : Math.min(rx, ry);
  };

  const clipDiamond = (ctx, cx, cy, rx, ry) => {
    ctx.beginPath();
    ctx.moveTo(cx, cy - ry);
    ctx.lineTo(cx + rx, cy);
    ctx.lineTo(cx, cy + ry);
    ctx.lineTo(cx - rx, cy);
    ctx.closePath();
    ctx.clip();
  };

  const strokeDiamondOutline = (ctx, cx, cy, rx, ry, alpha) => {
    ctx.beginPath();
    ctx.moveTo(cx, cy - ry);
    ctx.lineTo(cx + rx, cy);
    ctx.lineTo(cx, cy + ry);
    ctx.lineTo(cx - rx, cy);
    ctx.closePath();
    ctx.strokeStyle = `rgba(120, 200, 255, ${alpha})`;
    ctx.lineWidth = 1;
    ctx.stroke();
  };

  const drawDiamondRadial = (ctx, analyser, w, h, buf) => {
    const cx = w / 2;
    const cy = h / 2;
    const rx = w * 0.46;
    const ry = h * 0.9;
    const bars = 96;
    const inner = 3;
    const t = performance.now() * 0.00032;
    const fade = (Math.sin(t) + 1) * 0.5;
    let energy = 0;
    for (let i = 0; i < buf.length; i += 4) energy += buf[i];
    energy = energy / ((buf.length / 4) * 255);

    ctx.save();
    clipDiamond(ctx, cx, cy, rx, ry);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    for (let i = 0; i < bars; i++) {
      const idx = Math.floor((i / bars) * (buf.length - 1));
      const v = buf[idx] / 255;
      const angle = (i / bars) * Math.PI * 2 - Math.PI / 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const maxR = diamondEdgeRadius(angle, rx, ry);
      const outer = inner + v * (maxR - inner) * (0.88 + energy * 0.12);
      const hueT = (i / bars + t * 0.04) % 1;
      const vibrant = lerpRgb(
        lerpRgb(VIZ_COLOR.blue, VIZ_COLOR.green, hueT),
        VIZ_COLOR.white,
        fade
      );
      ctx.strokeStyle = rgbCss(vibrant);
      ctx.lineWidth = Math.max(1.1, (w / bars) * 0.9);
      ctx.beginPath();
      ctx.moveTo(cx + cos * inner, cy + sin * inner);
      ctx.lineTo(cx + cos * outer, cy + sin * outer);
      ctx.stroke();
    }
    ctx.restore();
    strokeDiamondOutline(ctx, cx, cy, rx, ry, 0.12 + fade * 0.08);
  };

  const drawWaveform = (ctx, analyser, w, h) => {
    ctx.beginPath();
    ctx.strokeStyle = "#3d8f7a";
    ctx.lineWidth = 1;
    const wave = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(wave);
    for (let i = 0; i < w; i++) {
      const v = wave[Math.floor((i / w) * wave.length)] / 255;
      const y = h / 2 + (v - 0.5) * h * 0.8;
      if (i === 0) ctx.moveTo(i, y);
      else ctx.lineTo(i, y);
    }
    ctx.stroke();
  };

  const drawBarModes = (ctx, w, h, buf, mode) => {
    const bars = 64;
    const step = Math.floor(buf.length / bars);
    const gap = 1;
    const bw = (w - bars * gap) / bars;
    for (let i = 0; i < bars; i++) {
      const v = buf[i * step] / 255;
      const bh = Math.max(2, v * h * 0.92);
      const x = i * (bw + gap);
      if (mode === "mirror-bars") {
        ctx.fillStyle = "#3d8f7a";
        ctx.fillRect(x, h / 2 - bh / 2, bw, bh / 2);
        ctx.fillRect(x, h / 2, bw, bh / 2);
      } else if (mode === "peak-meters") {
        ctx.fillStyle = v > 0.6 ? "#5fbf9f" : "#2a5f52";
        ctx.fillRect(x, h - bh, bw, 3);
      } else {
        const g = ctx.createLinearGradient(0, h, 0, h - bh);
        g.addColorStop(0, "#1a3d34");
        g.addColorStop(1, "#3d8f7a");
        ctx.fillStyle = g;
        ctx.fillRect(x, h - bh, bw, bh);
      }
    }
  };

  const drawViz = () => {
    const w = vizLogicalW;
    const h = vizLogicalH;
    vizCtx.fillStyle = "#08090a";
    vizCtx.fillRect(0, 0, w, h);

    if (!analyser) {
      vizAnim = requestAnimationFrame(drawViz);
      return;
    }

    const buf = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(buf);

    if (webVizStyle === "diamond-radial") {
      drawDiamondRadial(vizCtx, analyser, w, h, buf);
    } else if (webVizStyle === "waveform") {
      drawWaveform(vizCtx, analyser, w, h);
    } else {
      drawBarModes(vizCtx, w, h, buf, webVizStyle);
    }
    vizAnim = requestAnimationFrame(drawViz);
  };

  if ("mediaSession" in navigator) {
    navigator.mediaSession.setActionHandler("play", () => {
      userPaused = false;
      if (audio.src) audio.play().catch(() => {});
    });
    navigator.mediaSession.setActionHandler("pause", () => {
      userPaused = true;
      audio.pause();
    });
    navigator.mediaSession.setActionHandler("previoustrack", () => prevBtn.click());
    navigator.mediaSession.setActionHandler("nexttrack", () => nextBtn.click());
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden || userPaused || !audio.src) return;
    if (audio.paused && !audio.ended) audio.play().catch(() => {});
  });

  drawViz();
  fetchStats();
  refreshDefaultCount();
  setView("genres");
})();
