/**
 * Mandelbrot outline zoom with wave-bar collisions that morph into the fractal.
 */
(() => {
  const PAD_X = 0.2;
  const MANDEL_CENTER_R = -0.7453;
  const MANDEL_CENTER_I = 0.1127;
  const MANDEL_MAX_ITER = 40;

  let mandelTime = 0;
  let collCycle = 0;
  let collFade = 0;
  let collBurst = 0;
  let lastBassHit = 0;
  let phase = 0;

  const lerp = (a, b, t) => a + (b - a) * t;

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

  const easeOutCubic = (t) => 1 - (1 - t) ** 3;
  const easeInOutQuad = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
  const smoothstep = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  const mandelEscape = (cr, ci, maxIter) => {
    let zr = 0;
    let zi = 0;
    for (let n = 0; n < maxIter; n++) {
      const tr = zr * zr - zi * zi + cr;
      const ti = 2 * zr * zi + ci;
      zr = tr;
      zi = ti;
      if (zr * zr + zi * zi > 4) return n;
    }
    return maxIter;
  };

  const drawMandelbrotOutline = (ctx, w, h, reveal, spec) => {
    const pad = w * PAD_X;
    const viewW = w - pad * 2;
    const viewH = h;
    const step = viewW > 420 ? 2 : 1;
    const gw = Math.ceil(viewW / step);
    const gh = Math.ceil(viewH / step);
    const zoom = Math.exp(mandelTime * 0.38);
    const scale = 2.35 / zoom;
    const aspect = viewW / viewH;
    const driftR = Math.sin(mandelTime * 0.17) * 0.00006 / zoom;
    const driftI = Math.cos(mandelTime * 0.13) * 0.00006 / zoom;

    const iters = new Uint16Array(gw * gh);
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        const nx = (gx / Math.max(1, gw - 1)) * 2 - 1;
        const ny = (gy / Math.max(1, gh - 1)) * 2 - 1;
        const cr = MANDEL_CENTER_R + nx * scale * aspect + driftR;
        const ci = MANDEL_CENTER_I + ny * scale + driftI;
        iters[gy * gw + gx] = mandelEscape(cr, ci, MANDEL_MAX_ITER);
      }
    }

    const baseAlpha = 0.06 + reveal * 0.52 + spec.energy * 0.04;
    const lineAlpha = Math.min(0.72, baseAlpha);

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.fillStyle = `rgba(255, 255, 255, ${lineAlpha * 0.85})`;

    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        const idx = gy * gw + gx;
        const v = iters[idx];
        const inside = v === MANDEL_MAX_ITER;
        let edge = false;

        if (gx > 0) {
          const n = iters[idx - 1];
          if ((inside && n < MANDEL_MAX_ITER) || (!inside && n === MANDEL_MAX_ITER)) edge = true;
        }
        if (!edge && gx < gw - 1) {
          const n = iters[idx + 1];
          if ((inside && n < MANDEL_MAX_ITER) || (!inside && n === MANDEL_MAX_ITER)) edge = true;
        }
        if (!edge && gy > 0) {
          const n = iters[idx - gw];
          if ((inside && n < MANDEL_MAX_ITER) || (!inside && n === MANDEL_MAX_ITER)) edge = true;
        }
        if (!edge && gy < gh - 1) {
          const n = iters[idx + gw];
          if ((inside && n < MANDEL_MAX_ITER) || (!inside && n === MANDEL_MAX_ITER)) edge = true;
        }
        if (!edge && !inside && v < MANDEL_MAX_ITER - 2) {
          if (gx > 0 && Math.abs(v - iters[idx - 1]) > 2) edge = true;
          if (gy > 0 && Math.abs(v - iters[idx - gw]) > 2) edge = true;
        }

        if (!edge) continue;
        const px = pad + gx * step;
        const py = gy * step;
        ctx.fillRect(px, py, step, step);
      }
    }

    ctx.restore();
  };

  const drawWaveCollisionBars = (ctx, analyser, w, h, spec, cx, cy) => {
    const bassHit = spec.bass > 0.48 && spec.peak > 0.34;
    if (bassHit && performance.now() - lastBassHit > 480) {
      collCycle = 0;
      collFade = 0;
      collBurst = 1;
      lastBassHit = performance.now();
    }

    collCycle = Math.min(1, collCycle + 0.014 + spec.energy * 0.011 + spec.bass * 0.008);
    if (collBurst > 0) collBurst *= 0.9;
    else if (collCycle >= 1) collFade = Math.min(1, collFade + 0.038);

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
    const fractalReveal = smoothstep(0.08, 0.92, postMeet) * (1 - dissolve * 0.35);
    const barAlpha = (0.22 + spec.peak * 0.38 + collideNow * 0.28) * (1 - dissolve) * (1 - fractalReveal * 0.65);

    if (barAlpha > 0.004) {
      const wave = new Uint8Array(analyser.fftSize);
      analyser.getByteTimeDomainData(wave);
      const travel = w * 0.5;
      const leftEnd = cx - travel * (1 - approach) + collideNow * 6;
      const rightStart = cx + travel * (1 - approach) - collideNow * 6;

      ctx.save();
      ctx.globalCompositeOperation = "screen";
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = `rgba(255, 255, 255, ${barAlpha})`;
      ctx.lineWidth = 0.9 + collideNow * 0.8 + spec.bass * 0.45;
      ctx.shadowColor = `rgba(255, 255, 255, ${barAlpha * 0.5})`;
      ctx.shadowBlur = 4 + collideNow * 10;

      const drawWaveBar = (x0, x1) => {
        if (x1 - x0 < 3) return;
        ctx.beginPath();
        const steps = Math.max(16, Math.floor((x1 - x0) / 4));
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const x = lerp(x0, x1, t);
          const wi = Math.min(wave.length - 1, Math.floor(t * wave.length));
          const amp = h * 0.09 * (1 - Math.abs(t - 0.5) * 1.6);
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
        ctx.strokeStyle = `rgba(255, 255, 255, ${barAlpha * 0.35 * (1 - fractalReveal)})`;
        ctx.lineWidth = 0.45;
        ctx.beginPath();
        ctx.moveTo(0, cy);
        ctx.lineTo(w, cy);
        ctx.stroke();
      }

      ctx.restore();
    }

    if (collBurst > 0.02 && barAlpha > 0.01) {
      ctx.save();
      ctx.globalCompositeOperation = "screen";
      const bloom = ctx.createRadialGradient(cx, cy, 0, cx, cy, h * 0.28);
      bloom.addColorStop(0, `rgba(255, 255, 255, ${collBurst * 0.35 * (1 - fractalReveal)})`);
      bloom.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = bloom;
      ctx.fillRect(cx - h * 0.3, cy - h * 0.3, h * 0.6, h * 0.6);
      ctx.restore();
    }

    return fractalReveal;
  };

  const drawExpansiveGreenBars = (ctx, w, h, buf, spec, cy, phaseVal) => {
    const bands = 14;
    const breathe = 0.5 + 0.5 * Math.sin(phaseVal * 1.2);

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.lineCap = "round";

    for (let i = 0; i <= bands; i++) {
      const t = i / bands;
      const bin = Math.min(buf.length - 1, Math.floor(t * buf.length * 0.88));
      const v = buf[bin] / 255;
      const drift = Math.sin(phaseVal * 0.75 + i * 0.31) * h * 0.005;
      const spread = (t - 0.5) * h;
      const alpha = 0.008 + v * 0.022 + breathe * 0.004;
      if (alpha < 0.005) continue;

      const rows = i === 0 ? [0] : [spread + drift, -spread - drift];
      for (const off of rows) {
        const y = cy + off;
        if (y < 1 || y > h - 1) continue;

        const grad = ctx.createLinearGradient(0, y, w, y);
        grad.addColorStop(0, "rgba(18, 42, 38, 0)");
        grad.addColorStop(0.5, `rgba(61, 143, 122, ${alpha})`);
        grad.addColorStop(1, "rgba(18, 42, 38, 0)");
        ctx.strokeStyle = grad;
        ctx.lineWidth = 0.45 + v * 0.7;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
    }
    ctx.restore();
  };

  const drawFractalZoom = (ctx, analyser, w, h) => {
    const buf = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(buf);
    const spec = spectrumEnergy(buf);
    const cx = w * 0.5;
    const cy = h * 0.5;

    phase += 0.003 + spec.energy * 0.01;
    mandelTime += 0.0016 + spec.energy * 0.0007 + spec.bass * 0.0004;

    ctx.fillStyle = "#08090a";
    ctx.fillRect(0, 0, w, h);

    drawExpansiveGreenBars(ctx, w, h, buf, spec, cy, phase);

    const fractalReveal = drawWaveCollisionBars(ctx, analyser, w, h, spec, cx, cy);
    drawMandelbrotOutline(ctx, w, h, fractalReveal, spec);
  };

  window.FractalZoomViz = {
    id: "fractal-zoom",
    label: "fractal",
    draw: drawFractalZoom,
  };
})();
