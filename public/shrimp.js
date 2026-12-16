// Dot-matrix shrimp. The shrimp is drawn in grayscale onto a tiny canvas where
// one pixel equals one dot, then every dot on the page grid is sized by how dark
// its pixel is — a halftone.
(function () {
  'use strict';

  const canvas = document.getElementById('art');
  const ctx = canvas.getContext('2d');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // ---------- geometry (shrimp drawn in a 1000 × 1000 space) ----------

  const SPINE = [[250, 470], [380, 420], [520, 395], [650, 420], [750, 500], [790, 610], [750, 710]];
  const WIDTH = [[0, 26], [0.04, 56], [0.12, 74], [0.24, 76], [0.31, 70], [0.335, 72], [0.55, 65], [0.8, 50], [1, 34]];
  const CARAPACE_END = 0.31;
  const SEGMENTS = 6;

  function catmull(pts, steps) {
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(i - 1, 0)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(i + 2, pts.length - 1)];
      for (let s = 0; s < steps; s++) {
        const t = s / steps, t2 = t * t, t3 = t2 * t;
        const f = (k) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 +
          (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3);
        out.push([f(0), f(1)]);
      }
    }
    out.push(pts[pts.length - 1].slice());
    return out;
  }

  function lerpKeys(keys, t) {
    for (let i = 1; i < keys.length; i++) {
      if (t <= keys[i][0]) {
        const [t0, v0] = keys[i - 1], [t1, v1] = keys[i];
        const u = (t - t0) / (t1 - t0);
        const s = u * u * (3 - 2 * u);
        return v0 + (v1 - v0) * s;
      }
    }
    return keys[keys.length - 1][1];
  }

  // Spine samples with tangent (tx,ty), normal (nx,ny → ventral side), half-width w, arc fraction t.
  const S = (() => {
    const pts = catmull(SPINE, 40);
    let len = 0;
    const acc = pts.map((p, i) => (i ? (len += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1])) : 0));
    return pts.map((p, i) => {
      const a = pts[Math.max(i - 1, 0)], b = pts[Math.min(i + 1, pts.length - 1)];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const tx = (b[0] - a[0]) / d, ty = (b[1] - a[1]) / d;
      const t = acc[i] / len;
      let w = lerpKeys(WIDTH, t);
      if (t > CARAPACE_END) {
        const f = ((t - CARAPACE_END) / (1 - CARAPACE_END)) * SEGMENTS;
        w *= 1 + 0.06 * Math.sin(Math.PI * (f % 1)); // each segment bulges a little
      }
      return { x: p[0], y: p[1], tx, ty, nx: -ty, ny: tx, w, t };
    });
  })();

  function at(t) {
    const i = Math.min(S.length - 1, Math.max(0, Math.round(t * (S.length - 1))));
    return S[i];
  }
  const add = (p, v, k) => [p[0] + v[0] * k, p[1] + v[1] * k];

  // ---------- drawing (grayscale: white = no dot, black = biggest dot) ----------

  const gray = (v) => {
    const c = Math.round(255 * (1 - v));
    return `rgb(${c},${c},${c})`;
  };

  function drawShrimp(g, px) {
    // px = width of one dot in shrimp units; strokes are sized in dots.
    g.lineCap = 'round';
    g.lineJoin = 'round';
    const stroke = (pts, dots, v) => {
      g.strokeStyle = gray(v);
      g.lineWidth = dots * px;
      g.beginPath();
      g.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
      g.stroke();
    };
    const curve = (p0, c1, c2, p1, dots, v) => {
      g.strokeStyle = gray(v);
      g.lineWidth = dots * px;
      g.beginPath();
      g.moveTo(p0[0], p0[1]);
      g.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], p1[0], p1[1]);
      g.stroke();
    };
    const ellipse = (cx, cy, rx, ry, rot, v) => {
      g.fillStyle = gray(v);
      g.beginPath();
      g.ellipse(cx, cy, rx, ry, rot, 0, Math.PI * 2);
      g.fill();
    };

    // Walking legs under the carapace.
    for (let k = 0; k < 5; k++) {
      const s = at(0.07 + k * 0.05);
      const T = [s.tx, s.ty], N = [s.nx, s.ny];
      const base = add([s.x, s.y], N, s.w * 0.8);
      const knee = add(add(base, N, 46 + k * 2), T, -(38 - k * 6));
      const foot = add(add(knee, N, 52), T, 4 + k * 7);
      stroke([base, knee, foot], 1, 0.55);
    }
    // Swimmerets under the abdomen.
    for (let k = 0; k < 5; k++) {
      const s = at(CARAPACE_END + ((k + 0.5) / SEGMENTS) * (1 - CARAPACE_END));
      const T = [s.tx, s.ty], N = [s.nx, s.ny];
      const base = add([s.x, s.y], N, s.w * 0.85);
      const mid = add(add(base, N, 34), T, -10);
      stroke([base, mid, add(add(mid, N, 22), T, -14)], 1.1, 0.6);
      stroke([mid, add(add(mid, N, 26), T, 6)], 0.9, 0.5);
    }

    // Tail fan: telson plus two pairs of uropods.
    {
      const e = S[S.length - 1];
      const T = [e.tx, e.ty];
      const base = Math.atan2(T[1], T[0]);
      const blade = (da, len, wid, v) => {
        const a = base + da;
        const c = [e.x + Math.cos(a) * len * 0.55, e.y + Math.sin(a) * len * 0.55];
        ellipse(c[0], c[1], len * 0.55, wid, a, v);
        g.strokeStyle = 'rgba(255,255,255,0.55)';
        g.lineWidth = 0.6 * px;
        g.beginPath();
        g.moveTo(e.x + Math.cos(a) * 20, e.y + Math.sin(a) * 20);
        g.lineTo(e.x + Math.cos(a) * len * 0.95, e.y + Math.sin(a) * len * 0.95);
        g.stroke();
      };
      blade(-0.72, 118, 21, 0.5);
      blade(0.72, 118, 21, 0.5);
      blade(-0.36, 140, 25, 0.66);
      blade(0.36, 140, 25, 0.66);
      g.fillStyle = gray(0.82);
      g.beginPath();
      const L = add([e.x, e.y], [e.nx, e.ny], 17), R = add([e.x, e.y], [e.nx, e.ny], -17);
      const tip = add([e.x, e.y], T, 150);
      g.moveTo(L[0], L[1]);
      g.quadraticCurveTo(...add(add([e.x, e.y], T, 90), [e.nx, e.ny], 14), tip[0], tip[1]);
      g.quadraticCurveTo(...add(add([e.x, e.y], T, 90), [e.nx, e.ny], -14), R[0], R[1]);
      g.closePath();
      g.fill();
    }

    // Body: thin slices shaded like a lit cylinder (light from above).
    for (let i = 0; i < S.length - 1; i++) {
      const a = S[i], b = S[Math.min(i + 2, S.length - 1)];
      const da = [a.x - a.nx * a.w, a.y - a.ny * a.w], va = [a.x + a.nx * a.w, a.y + a.ny * a.w];
      const db = [b.x - b.nx * b.w, b.y - b.ny * b.w], vb = [b.x + b.nx * b.w, b.y + b.ny * b.w];
      const grad = g.createLinearGradient(da[0], da[1], va[0], va[1]);
      const head = a.t < CARAPACE_END ? 0.04 : 0;
      grad.addColorStop(0, gray(0.95));
      grad.addColorStop(0.1, gray(0.72 + head));
      grad.addColorStop(0.27, gray(0.28 + head));
      grad.addColorStop(0.5, gray(0.5 + head));
      grad.addColorStop(0.8, gray(0.78));
      grad.addColorStop(1, gray(0.92));
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(da[0], da[1]);
      g.lineTo(db[0], db[1]);
      g.lineTo(vb[0], vb[1]);
      g.lineTo(va[0], va[1]);
      g.closePath();
      g.fill();
    }

    // Segment seams, curving back toward the tail.
    const seam = (t, dots, alpha) => {
      const s = at(t);
      const d = [s.x - s.nx * s.w * 1.08, s.y - s.ny * s.w * 1.08];
      const v = [s.x + s.nx * s.w * 1.08, s.y + s.ny * s.w * 1.08];
      const c = [s.x + s.tx * 16, s.y + s.ty * 16];
      g.strokeStyle = `rgba(255,255,255,${alpha})`;
      g.lineWidth = dots * px;
      g.beginPath();
      g.moveTo(d[0], d[1]);
      g.quadraticCurveTo(c[0], c[1], v[0], v[1]);
      g.stroke();
    };
    seam(CARAPACE_END, 1.4, 1);
    for (let k = 1; k < SEGMENTS; k++) seam(CARAPACE_END + (k / SEGMENTS) * (1 - CARAPACE_END), 1.25, 0.95);

    // Groove across the carapace.
    {
      const s = at(0.19);
      const d = [s.x - s.nx * s.w * 0.95, s.y - s.ny * s.w * 0.95];
      const v = [s.x + s.nx * s.w * 0.2 - s.tx * 30, s.y + s.ny * s.w * 0.2 - s.ty * 30];
      g.strokeStyle = 'rgba(255,255,255,0.45)';
      g.lineWidth = 0.7 * px;
      g.beginPath();
      g.moveTo(d[0], d[1]);
      g.quadraticCurveTo(s.x - s.tx * 4, s.y - s.ty * 4, v[0], v[1]);
      g.stroke();
    }

    // Rostrum: a serrated spike jutting forward over the eye.
    {
      const s0 = at(0), s1 = at(0.15);
      const F = [-s0.tx, -s0.ty], U = [s0.nx * -1, s0.ny * -1];
      const back = [s1.x - s1.nx * s1.w * 0.92, s1.y - s1.ny * s1.w * 0.92];
      const tip = add(add([s0.x, s0.y], F, 165), U, 46);
      const under = add(add([s0.x, s0.y], U, 8), F, 10);
      g.fillStyle = gray(0.88);
      g.beginPath();
      g.moveTo(back[0], back[1]);
      const teeth = 7;
      for (let i = 1; i <= teeth; i++) {
        const f = i / (teeth + 1);
        const p = [back[0] + (tip[0] - back[0]) * f, back[1] + (tip[1] - back[1]) * f];
        const q = [back[0] + (tip[0] - back[0]) * (f + 0.5 / (teeth + 1)), back[1] + (tip[1] - back[1]) * (f + 0.5 / (teeth + 1))];
        const up = add(p, U, 13 * (1 - f * 0.6));
        g.lineTo(up[0], up[1]);
        g.lineTo(q[0], q[1]);
      }
      g.lineTo(tip[0], tip[1]);
      g.quadraticCurveTo(...add(add([s0.x, s0.y], F, 70), U, 18), under[0], under[1]);
      g.closePath();
      g.fill();
    }

    // Antennal scale, antennules and the two long antennae.
    {
      const s0 = at(0);
      const F = [-s0.tx, -s0.ty], U = [-s0.nx, -s0.ny];
      const o = add([s0.x, s0.y], F, 8);
      const sc = add(add(o, F, 62), U, -6);
      ellipse(sc[0], sc[1], 54, 12, Math.atan2(F[1], F[0]) + 0.12, 0.55);

      const a0 = add(o, U, -14);
      const fork = add(add(a0, F, 92), U, -6);
      stroke([a0, fork, add(add(fork, F, 60), U, 24)], 1, 0.75);
      stroke([fork, add(add(fork, F, 56), U, -20)], 1, 0.7);

      curve(add(o, U, -4), [70, 540], [20, 190], [430, 105], 1, 0.85);
      curve(add(o, U, 2), [120, 430], [250, 140], [800, 92], 1, 0.85);

      // Mouthparts reaching forward and down.
      const m0 = add(add([s0.x, s0.y], [s0.nx, s0.ny], s0.w * 1.2), F, -6);
      stroke([m0, add(add(m0, F, 60), [s0.nx, s0.ny], 46), add(add(m0, F, 96), [s0.nx, s0.ny], 92)], 1, 0.6);
    }

    // Eye on a short stalk, ringed so it reads as its own shape.
    {
      const s = at(0.03);
      const c = add(add([s.x, s.y], [-s.nx, -s.ny], 14), [-s.tx, -s.ty], 6);
      g.strokeStyle = 'rgba(255,255,255,0.95)';
      g.lineWidth = 1.1 * px;
      g.beginPath();
      g.arc(c[0], c[1], 27, 0, Math.PI * 2);
      g.stroke();
      ellipse(c[0], c[1], 21, 21, 0, 1);
    }
  }

  // Bounding box of the drawing, used to centre it.
  const BOX = { x: 20, y: 85, w: 850, h: 770 };

  // ---------- layout + paint ----------

  let dots = [];   // { x, y, r, delay }
  let bgCanvas = null;
  let W = 0, H = 0, dpr = 1, gap = 7;

  function layout() {
    W = innerWidth;
    H = innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);

    const wide = W >= 900;
    gap = W < 500 ? 6 : 7;
    let size, cx, cy;
    if (wide) {
      size = Math.min(H * 0.9, W * 0.52);
      cx = W * 0.7;
      cy = H * 0.52;
    } else {
      size = Math.min(W * 1.25, H * 0.85);
      cx = W * 0.55;
      cy = H - size * 0.38;
    }
    const scale = size / Math.max(BOX.w, BOX.h);
    const left = cx - (BOX.w * scale) / 2;
    const top = cy - (BOX.h * scale) / 2;

    // Grid cell (i, j) has its dot centre at (i + 0.5) * gap.
    const i0 = Math.floor(left / gap), j0 = Math.floor(top / gap);
    const mw = Math.ceil((BOX.w * scale) / gap) + 3, mh = Math.ceil((BOX.h * scale) / gap) + 3;
    const map = document.createElement('canvas');
    map.width = mw;
    map.height = mh;
    const g = map.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, mw, mh);
    const k = scale / gap; // shrimp units → map pixels
    g.setTransform(k, 0, 0, k, (left - i0 * gap) / gap - BOX.x * k, (top - j0 * gap) / gap - BOX.y * k);
    drawShrimp(g, 1 / k);
    const px = g.getImageData(0, 0, mw, mh).data;

    const maxR = gap * 0.47;
    const minR = 0.7;
    const ccx = cx / gap, ccy = cy / gap, reach = Math.hypot(mw, mh) / 2;
    dots = [];
    for (let j = 0; j < mh; j++) {
      for (let i = 0; i < mw; i++) {
        const v = 1 - px[(j * mw + i) * 4] / 255;
        if (v < 0.06) continue;
        const gi = i0 + i, gj = j0 + j;
        const x = (gi + 0.5) * gap, y = (gj + 0.5) * gap;
        if (x < -gap || y < -gap || x > W + gap || y > H + gap) continue;
        const d = Math.hypot(gi + 0.5 - ccx, gj + 0.5 - ccy) / reach;
        dots.push({ x, y, r: minR + (maxR - minR) * Math.pow(v, 0.8), delay: Math.min(d, 1) * 0.55 });
      }
    }
    paintBackground();
  }

  function colors() {
    const cs = getComputedStyle(document.documentElement);
    return {
      ink: cs.getPropertyValue('--art-ink').trim() || '10,10,10',
      shrimp: cs.getPropertyValue('--art-shrimp').trim() || '226,45,40',
      alpha: parseFloat(cs.getPropertyValue('--art-alpha')) || 0.5,
      bgAlpha: parseFloat(cs.getPropertyValue('--art-bg-alpha')) || 0.07,
    };
  }

  // The faint full-page dot grid, cached once per layout/theme.
  function paintBackground() {
    const c = colors();
    bgCanvas = document.createElement('canvas');
    bgCanvas.width = canvas.width;
    bgCanvas.height = canvas.height;
    const g = bgCanvas.getContext('2d');
    g.scale(dpr, dpr);
    g.fillStyle = `rgba(${c.ink},${c.bgAlpha})`;
    const s = 1.2;
    for (let y = gap / 2; y < H + gap; y += gap) {
      for (let x = gap / 2; x < W + gap; x += gap) g.fillRect(x - s / 2, y - s / 2, s, s);
    }
  }

  function paint(progress) {
    const c = colors();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (bgCanvas) ctx.drawImage(bgCanvas, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = `rgba(${c.shrimp},${c.alpha})`;
    ctx.beginPath();
    for (const d of dots) {
      let r = d.r;
      if (progress < 1) {
        const u = Math.max(0, Math.min(1, (progress - d.delay) / 0.45));
        if (!u) continue;
        r *= 1 - Math.pow(1 - u, 3);
      }
      ctx.moveTo(d.x + r, d.y);
      ctx.arc(d.x, d.y, r, 0, Math.PI * 2);
    }
    ctx.fill();
  }

  function intro() {
    if (reduceMotion) return paint(1);
    const start = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - start) / 1500);
      paint(p);
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  let resizeTimer;
  addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { layout(); paint(1); }, 120);
  });

  layout();
  intro();

  window.ShrimpArt = {
    repaint() { paintBackground(); paint(1); },
  };
})();
