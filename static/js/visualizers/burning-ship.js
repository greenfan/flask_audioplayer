/**
 * Pre-rendered Burning Ship fractal zoom — lite asset + frame-skipping for low CPU.
 * Collision lights fade in at mid-song / peak intensity, fade out near track end.
 */
(() => {
  const VIDEO_SOURCES = [
    "/static/assets/burning-ship-lite.webm",
    "/static/assets/burning-ship-preview.webm",
    "/static/assets/burning-ship-zoom.webm",
  ];

  let video = null;
  let audioEl = null;
  let loadState = "idle";
  let sourceIndex = 0;
  let lastEnergy = 0;
  let lastVideoFrame = -1;
  let lastDrawMs = 0;
  let energyTick = 0;
  let cacheCanvas = null;
  let cacheCtx = null;
  let lastTrackSrc = "";
  let trackPeakEnergy = 0;
  let overlayMix = 0;
  let collCycle = 0;
  let collFade = 0;
  let collBurst = 0;
  let lastBassHit = 0;

  const MIN_DRAW_MS = 80;
  const ENERGY_EVERY = 4;

  const lerp = (a, b, t) => a + (b - a) * t;
  const easeOutCubic = (t) => 1 - (1 - t) ** 3;
  const easeInOutQuad = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
  const smoothstep = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  const resetOverlay = () => {
    trackPeakEnergy = 0;
    overlayMix = 0;
    collCycle = 0;
    collFade = 0;
    collBurst = 0;
  };

  const spectrumEnergy = (buf) => {
    let sum = 0;
    let bass = 0;
    let peak = 0;
    const bassEnd = Math.max(2, Math.floor(buf.length * 0.14));
    for (let i = 0; i < buf.length; i++) {
      const v = buf[i] / 255;
      sum += v;
      if (v > peak) peak = v;
      if (i < bassEnd) bass += v;
    }
    return { energy: sum / buf.length, bass: bass / bassEnd, peak };
  };

  const updateOverlayMix = (spec) => {
    const audio = audioEl;
    if (audio?.src && audio.src !== lastTrackSrc) {
      lastTrackSrc = audio.src;
      resetOverlay();
    }

    let endFade = 1;
    let midBell = 0;
    if (audio?.duration && isFinite(audio.duration) && audio.duration > 0) {
      const progress = audio.currentTime / audio.duration;
      endFade = 1 - smoothstep(0.65, 0.995, progress);
      midBell = Math.exp(-((progress - 0.5) ** 2) / (2 * 0.13 ** 2));
    }

    trackPeakEnergy = Math.max(trackPeakEnergy * 0.9992, spec.energy);
    const rel = trackPeakEnergy > 0.012
      ? spec.energy / (trackPeakEnergy * 0.8)
      : spec.energy * 2.5;
    const intensePart = smoothstep(0.5, 0.9, Math.min(1, rel));
    const target = Math.max(midBell * 0.5, intensePart * 0.75) * endFade;
    overlayMix = overlayMix * 0.94 + target * 0.06;
    return overlayMix;
  };

  const drawCollisionLights = (ctx, analyser, w, h, spec, mix) => {
    if (mix < 0.04 || !analyser) return;

    const cx = w * 0.5;
    const cy = h * 0.5;
    const bassHit = spec.bass > 0.48 && spec.peak > 0.34;
    if (bassHit && performance.now() - lastBassHit > 520) {
      collCycle = 0;
      collFade = 0;
      collBurst = 1;
      lastBassHit = performance.now();
    }

    collCycle = Math.min(1, collCycle + (0.012 + spec.energy * 0.009) * mix);
    if (collBurst > 0) collBurst *= 0.9;
    else if (collCycle >= 1) collFade = Math.min(1, collFade + 0.032);

    if (collCycle >= 1 && collFade >= 1) {
      collCycle = 0;
      collFade = 0;
      collBurst = 0;
    }

    const meetAt = 0.44;
    const approach = collCycle < meetAt ? easeInOutQuad(collCycle / meetAt) : 1;
    const postMeet = collCycle > meetAt ? (collCycle - meetAt) / (1 - meetAt) : 0;
    const collideNow = smoothstep(0.9, 1, approach);
    const dissolve = Math.max(collFade, easeOutCubic(postMeet * 0.88));
    const barAlpha = (0.14 + spec.peak * 0.22 + collideNow * 0.18) * (1 - dissolve) * mix;
    if (barAlpha <= 0.003) return;

    const wave = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(wave);
    const travel = w * 0.5;
    const leftEnd = cx - travel * (1 - approach) + collideNow * 5;
    const rightStart = cx + travel * (1 - approach) - collideNow * 5;

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = `rgba(255, 255, 255, ${barAlpha})`;
    ctx.lineWidth = 0.7 + collideNow * 0.7 + spec.bass * 0.35 * mix;
    ctx.shadowColor = `rgba(255, 255, 255, ${barAlpha * 0.45})`;
    ctx.shadowBlur = 3 + collideNow * 8 * mix;

    const drawWaveBar = (x0, x1) => {
      if (x1 - x0 < 3) return;
      ctx.beginPath();
      const steps = Math.max(12, Math.floor((x1 - x0) / 5));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const x = lerp(x0, x1, t);
        const wi = Math.min(wave.length - 1, Math.floor(t * wave.length));
        const amp = h * 0.08 * (1 - Math.abs(t - 0.5) * 1.5);
        const y = cy + (wave[wi] / 255 - 0.5) * amp;
        if (s === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };

    drawWaveBar(0, leftEnd);
    drawWaveBar(rightStart, w);

    if (collideNow > 0.05) {
      ctx.shadowBlur = 0;
      ctx.strokeStyle = `rgba(255, 255, 255, ${barAlpha * 0.3})`;
      ctx.lineWidth = 0.4;
      ctx.beginPath();
      ctx.moveTo(0, cy);
      ctx.lineTo(w, cy);
      ctx.stroke();
    }

    const burst = Math.max(collBurst, collideNow * (1 - dissolve));
    if (burst > 0.02) {
      const bloom = ctx.createRadialGradient(cx, cy, 0, cx, cy, h * 0.26);
      bloom.addColorStop(0, `rgba(255, 255, 255, ${burst * 0.28 * mix})`);
      bloom.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = bloom;
      ctx.fillRect(cx - h * 0.28, cy - h * 0.28, h * 0.56, h * 0.56);
    }

    ctx.restore();
  };

  const ensureVideo = () => {
    if (video) return video;

    const loadNext = () => {
      if (sourceIndex >= VIDEO_SOURCES.length) {
        loadState = "missing";
        return;
      }
      loadState = sourceIndex === 0 ? "loading" : "loading-fallback";
      video.src = VIDEO_SOURCES[sourceIndex];
    };

    video = document.createElement("video");
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");
    video.preload = "auto";
    video.playbackRate = 1.55;

    const tryPlay = () => {
      if (video.readyState >= 2) video.play().catch(() => {});
    };

    video.addEventListener("loadeddata", tryPlay);
    video.addEventListener("canplay", tryPlay);
    video.addEventListener("error", () => {
      sourceIndex += 1;
      loadNext();
    });

    loadNext();
    return video;
  };

  const ensureCache = (w, h) => {
    if (cacheCanvas && cacheCanvas.width === w && cacheCanvas.height === h) return;
    cacheCanvas = document.createElement("canvas");
    cacheCanvas.width = w;
    cacheCanvas.height = h;
    cacheCtx = cacheCanvas.getContext("2d", { alpha: false });
  };

  const drawLetterbox = (ctx, w, h, vw, vh) => {
    const scale = Math.min(w / vw, h / vh);
    const dw = vw * scale;
    const dh = vh * scale;
    return { dx: (w - dw) * 0.5, dy: (h - dh) * 0.5, dw, dh };
  };

  const drawFallback = (ctx, w, h) => {
    ctx.fillStyle = "#08090a";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#5a6470";
    ctx.font = "11px JetBrains Mono, IBM Plex Mono, Consolas, monospace";
    ctx.textAlign = "center";
    ctx.fillText("burning ship footage missing", w / 2, h / 2 - 6);
    ctx.fillText("run: make render-burning-ship-lite", w / 2, h / 2 + 10);
  };

  const paintVideo = (ctx, vid, w, h) => {
    const fit = drawLetterbox(ctx, w, h, vid.videoWidth, vid.videoHeight);
    ctx.drawImage(vid, fit.dx, fit.dy, fit.dw, fit.dh);
  };

  const drawBurningShip = (ctx, analyser, w, h) => {
    const vid = ensureVideo();
    const now = performance.now();
    let spec = { energy: lastEnergy, bass: 0, peak: 0 };

    energyTick += 1;
    if (analyser && energyTick >= ENERGY_EVERY) {
      energyTick = 0;
      const buf = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(buf);
      spec = spectrumEnergy(buf);
      lastEnergy = lastEnergy * 0.85 + spec.energy * 0.15;
      const rate = 1.35 + Math.min(1, lastEnergy * 1.8) * 0.45;
      if (Math.abs(vid.playbackRate - rate) > 0.04) vid.playbackRate = rate;
    } else if (analyser) {
      spec = { energy: lastEnergy, bass: 0, peak: 0 };
    }

    if (analyser) updateOverlayMix(spec);

    if (loadState === "missing" || (vid.error && loadState !== "ready")) {
      drawFallback(ctx, w, h);
      return;
    }

    if (vid.readyState < 2 || vid.videoWidth <= 0) {
      ctx.fillStyle = "#08090a";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#5a6470";
      ctx.font = "11px JetBrains Mono, IBM Plex Mono, Consolas, monospace";
      ctx.textAlign = "center";
      ctx.fillText("loading burning ship…", w / 2, h / 2);
      return;
    }

    loadState = "ready";
    if (vid.paused) vid.play().catch(() => {});

    const frameIdx = Math.floor(vid.currentTime * 12);
    const videoAdvanced = frameIdx !== lastVideoFrame;
    const due = (now - lastDrawMs) >= MIN_DRAW_MS;

    ensureCache(w, h);
    ctx.fillStyle = "#08090a";
    ctx.fillRect(0, 0, w, h);

    if (videoAdvanced || due || !cacheCtx) {
      cacheCtx.fillStyle = "#08090a";
      cacheCtx.fillRect(0, 0, w, h);
      paintVideo(cacheCtx, vid, w, h);
      lastVideoFrame = frameIdx;
      lastDrawMs = now;
    }

    ctx.drawImage(cacheCanvas, 0, 0, w, h);

    if (analyser && overlayMix > 0.04) {
      drawCollisionLights(ctx, analyser, w, h, spec, overlayMix);
    }
  };

  window.BurningShipViz = {
    id: "burning-ship",
    label: "burning ship",
    draw: drawBurningShip,
    setAudio(el) {
      audioEl = el;
    },
  };
})();
