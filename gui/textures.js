// The window's drawn textures (Travis, 2026-12-18: "all the themes need much more detail ... very high definition").
// skin.css's first textures are CSS patterns; these are painted on a canvas at the screen's own resolution, once per
// theme and window size, so they carry real detail: machined swirl marks, a carbon weave with a sheen, tread plate,
// a perforated grille, hull panels with seams, bolts and stencils, a drafting sheet with dimensioned parts, a circuit
// board, a honeycomb, survey contours, a starfield, a radar scope and sea-floor isolines.
//   window.textures.names                        which textures are drawn here
//   window.textures.paint(canvas, name, opt)     opt: { w, h (CSS px), dpr, light, accent [r,g,b], accent2 [r,g,b], scale }
// backdrop.js paints the window's; Settings / Look paints each theme's small picture with scale < 1.
// Every texture is drawn from a fixed seed, so it is the same picture each time and only re-laid on a resize.
(() => {
  const TAU = Math.PI * 2;
  const rng = (seed) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const col = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(1, a)).toFixed(3)})`;

  // A small tile, drawn once and laid across the whole canvas.
  function tile(g, w, h, tw, th, dpr, draw) {
    const c = document.createElement('canvas');
    c.width = Math.max(2, Math.round(tw * dpr)); c.height = Math.max(2, Math.round(th * dpr));
    const t = c.getContext('2d');
    t.scale(c.width / tw, c.height / th);
    draw(t);
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = g.createPattern(c, 'repeat');
    g.fillRect(0, 0, w * dpr, h * dpr);
    g.restore();
  }
  // A broad band of light across the sheet, as on any real surface under a lamp.
  function sheen(g, w, h, K, angle = 0.35, a = 0.05) {
    const dx = Math.cos(angle) * w, dy = Math.sin(angle) * w;
    const s = g.createLinearGradient(0, 0, dx, dy);
    s.addColorStop(0, K.hi(0)); s.addColorStop(0.3, K.hi(a)); s.addColorStop(0.45, K.hi(a * 0.2)); s.addColorStop(0.7, K.hi(a * 0.8)); s.addColorStop(1, K.hi(0));
    g.fillStyle = s; g.fillRect(0, 0, w, h);
  }
  // Smooth noise, for the contours.
  function noise(R) {
    const N = 64, v = new Float32Array(N * N);
    for (let i = 0; i < v.length; i++) v[i] = R();
    const at = (x, y) => v[((y % N + N) % N) * N + ((x % N + N) % N)];
    const one = (x, y) => {
      const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
      const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
      const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
      return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
    };
    return (x, y) => one(x, y) * 0.55 + one(x * 2.1 + 9, y * 2.1 + 4) * 0.3 + one(x * 4.3 + 2, y * 4.3 + 7) * 0.15;
  }

  const DRAW = {
    // Machined metal: fine lines the way the cutter ran, overlapping swirl marks, a few scratches.
    machined(g, w, h, K, R, s) {
      for (let y = 0; y < h; y += 1) {
        g.fillStyle = R() > 0.5 ? K.hi(0.015 + R() * 0.05) : K.lo(0.02 + R() * 0.07);
        const x = R() * w * 0.3;
        g.fillRect(x - w * 0.3, y, w * (0.7 + R() * 0.9), 1);
      }
      g.lineWidth = 1;
      const rad = 46 * s;
      for (let cy = -rad; cy < h + rad; cy += rad * 1.5) for (let cx = -rad; cx < w + rad; cx += rad * 0.75) {
        g.strokeStyle = K.hi(0.03 + R() * 0.03);
        g.beginPath(); g.arc(cx + (R() - 0.5) * 4, cy, rad, 0.15, Math.PI - 0.15); g.stroke();
        g.strokeStyle = K.lo(0.05);
        g.beginPath(); g.arc(cx, cy + 1.5, rad, 0.15, Math.PI - 0.15); g.stroke();
      }
      for (let i = 0; i < (w * h) / 9000; i++) {
        const x = R() * w, y = R() * h, len = (20 + R() * 120) * s, a = (R() - 0.5) * 0.12;
        g.strokeStyle = K.hi(0.04 + R() * 0.07);
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); g.stroke();
      }
      sheen(g, w, h, K, 0.2, 0.07);
    },
    // Carbon fibre: a two-by-two twill, each tow lit along its length, clear coat over it.
    weave(g, w, h, K, R, s, dpr) {
      const c = 7 * s;
      tile(g, w, h, c * 4, c * 4, dpr, (t) => {
        for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
          const across = ((i + j) % 4) < 2;
          const x = i * c, y = j * c;
          const gr = across ? t.createLinearGradient(x, y, x + c, y) : t.createLinearGradient(x, y, x, y + c);
          gr.addColorStop(0, K.lo(0.55)); gr.addColorStop(0.5, K.hi(across ? 0.16 : 0.07)); gr.addColorStop(1, K.lo(0.55));
          t.fillStyle = gr; t.fillRect(x, y, c, c);
          t.strokeStyle = K.hi(0.035); t.lineWidth = 0.5;
          for (let k = 1; k < 4; k++) { t.beginPath(); if (across) { t.moveTo(x, y + (c * k) / 4); t.lineTo(x + c, y + (c * k) / 4); } else { t.moveTo(x + (c * k) / 4, y); t.lineTo(x + (c * k) / 4, y + c); } t.stroke(); }
        }
      });
      sheen(g, w, h, K, 0.9, 0.09); sheen(g, w, h, K, 2.3, 0.05);
    },
    // Tread plate: raised lozenges, each catching the light on one edge and throwing a shadow on the other.
    tread(g, w, h, K, R, s, dpr) {
      const p = 46 * s;
      tile(g, w, h, p, p, dpr, (t) => {
        const loz = (cx, cy, rot) => {
          t.save(); t.translate(cx, cy); t.rotate(rot);
          const L = p * 0.36, W = p * 0.085;
          t.fillStyle = K.lo(0.5); t.beginPath(); t.ellipse(1.2 * s, 1.6 * s, L, W, 0, 0, TAU); t.fill();
          const gr = t.createLinearGradient(0, -W, 0, W);
          gr.addColorStop(0, K.hi(0.34)); gr.addColorStop(0.5, K.hi(0.1)); gr.addColorStop(1, K.lo(0.3));
          t.fillStyle = gr; t.beginPath(); t.ellipse(0, 0, L, W, 0, 0, TAU); t.fill();
          t.strokeStyle = K.hi(0.2); t.lineWidth = 0.6; t.beginPath(); t.ellipse(0, -W * 0.35, L * 0.8, W * 0.3, 0, Math.PI, TAU); t.stroke();
          t.restore();
        };
        loz(p / 2, p / 2, Math.PI / 4);
        for (const [x, y] of [[0, 0], [p, 0], [0, p], [p, p]]) loz(x, y, -Math.PI / 4);
      });
      for (let i = 0; i < (w * h) / 26000; i++) {
        const x = R() * w, y = R() * h, len = (30 + R() * 160) * s, a = R() * TAU;
        g.strokeStyle = R() > 0.5 ? K.hi(0.05) : K.lo(0.12); g.lineWidth = 0.6 + R();
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); g.stroke();
      }
      sheen(g, w, h, K, 0.5, 0.06);
    },
    // A perforated grille: staggered holes, each with a lit lower rim.
    grille(g, w, h, K, R, s, dpr) {
      const p = 13 * s;
      tile(g, w, h, p, p * 1.732, dpr, (t) => {
        const hole = (x, y) => {
          t.fillStyle = K.lo(0.6); t.beginPath(); t.arc(x, y, p * 0.3, 0, TAU); t.fill();
          t.strokeStyle = K.hi(0.2); t.lineWidth = 0.7; t.beginPath(); t.arc(x, y, p * 0.3, 0.2, Math.PI - 0.2); t.stroke();
          t.strokeStyle = K.lo(0.35); t.beginPath(); t.arc(x, y, p * 0.34, Math.PI + 0.2, TAU - 0.2); t.stroke();
        };
        hole(p / 2, p * 0.433); hole(0, p * 1.299); hole(p, p * 1.299);
      });
      sheen(g, w, h, K, 0.3, 0.08); sheen(g, w, h, K, 1.9, 0.04);
    },
    // Hull plating: plates of different sizes, a bevelled seam round each, bolts, stencils, vents, wear.
    hull(g, w, h, K, R, s) {
      const plates = [];
      const cut = (x, y, pw, ph, depth) => {
        const min = 150 * s;
        if (depth > 5 || (pw < min * 2 && ph < min * 2) || (depth > 1 && R() < 0.16)) { plates.push([x, y, pw, ph]); return; }
        if (pw > ph ? pw >= min * 2 : ph < min * 2) { const k = Math.round((pw * (0.35 + R() * 0.3)) / (10 * s)) * 10 * s; cut(x, y, k, ph, depth + 1); cut(x + k, y, pw - k, ph, depth + 1); }
        else { const k = Math.round((ph * (0.35 + R() * 0.3)) / (10 * s)) * 10 * s; cut(x, y, pw, k, depth + 1); cut(x, y + k, pw, ph - k, depth + 1); }
      };
      cut(0, 0, w, h, 0);
      g.font = `600 ${Math.round(11 * s)}px "JetBrains Mono", monospace`; g.textBaseline = 'top';
      plates.forEach(([x, y, pw, ph], n) => {
        g.fillStyle = R() > 0.5 ? K.hi(R() * 0.03) : K.lo(R() * 0.1); g.fillRect(x, y, pw, ph);
        const br = g.createLinearGradient(x, y, x, y + ph);
        br.addColorStop(0, K.hi(0.035)); br.addColorStop(1, K.lo(0.08)); g.fillStyle = br; g.fillRect(x, y, pw, ph);
        g.lineWidth = 1;
        g.strokeStyle = K.lo(0.6); g.strokeRect(x + 0.5, y + 0.5, pw - 1, ph - 1);
        g.strokeStyle = K.hi(0.1); g.beginPath(); g.moveTo(x + 2.5, y + ph - 2.5); g.lineTo(x + 2.5, y + 2.5); g.lineTo(x + pw - 2.5, y + 2.5); g.stroke();
        const b = 11 * s, step = Math.max(60 * s, Math.min(pw, ph) / 3);
        const bolt = (bx, by) => {
          g.fillStyle = K.lo(0.55); g.beginPath(); g.arc(bx + 0.8, by + 0.8, 2.6 * s, 0, TAU); g.fill();
          g.fillStyle = K.hi(0.2); g.beginPath(); g.arc(bx, by, 2.2 * s, 0, TAU); g.fill();
          g.fillStyle = K.hi(0.3); g.beginPath(); g.arc(bx - 0.6 * s, by - 0.6 * s, 0.8 * s, 0, TAU); g.fill();
        };
        const inc = Math.max(20 * s, (pw - 2 * b) / Math.max(1, Math.round((pw - 2 * b) / step)));
        for (let bx = x + b; bx <= x + pw - b + 1; bx += inc) { bolt(bx, y + b); bolt(bx, y + ph - b); }
        for (let by = y + b + step; by < y + ph - b - step / 2; by += step) { bolt(x + b, by); bolt(x + pw - b, by); }
        const pick = R();
        if (pick < 0.3 && pw > 120 * s) { g.fillStyle = K.hi(0.13); g.fillText(`${'ABCDEFHK'[n % 8]}-${String(10 + ((n * 37) % 89))}`, x + b * 2.2, y + b * 2); }
        else if (pick < 0.45 && pw > 170 * s && ph > 110 * s) { // a vent
          const vx = x + pw * 0.55, vy = y + ph * 0.3, vw = Math.min(110 * s, pw * 0.3);
          for (let k = 0; k < 7; k++) { g.fillStyle = K.lo(0.55); g.fillRect(vx, vy + k * 7 * s, vw, 3 * s); g.fillStyle = K.hi(0.1); g.fillRect(vx, vy + k * 7 * s + 3 * s, vw, 1); }
        } else if (pick < 0.55 && pw > 150 * s && ph > 150 * s) { // an access hatch
          const hw = Math.min(pw, ph) * 0.4, hx = x + pw / 2 - hw / 2, hy = y + ph / 2 - hw / 2;
          g.strokeStyle = K.lo(0.55); g.lineWidth = 2; g.beginPath(); g.roundRect(hx, hy, hw, hw, 10 * s); g.stroke();
          g.strokeStyle = K.hi(0.09); g.lineWidth = 1; g.beginPath(); g.roundRect(hx + 2, hy + 2, hw - 4, hw - 4, 9 * s); g.stroke();
          g.fillStyle = K.ac(0.16); g.fillRect(hx + hw * 0.42, hy + hw - 9 * s, hw * 0.16, 3 * s);
        } else if (pick < 0.62) { g.fillStyle = K.ac(0.14); for (let k = 0; k < 4; k++) { g.beginPath(); g.moveTo(x + b * 2 + k * 12 * s, y + ph - b * 2.4); g.lineTo(x + b * 2 + 7 * s + k * 12 * s, y + ph - b * 2.4); g.lineTo(x + b * 2 + 1 * s + k * 12 * s, y + ph - b * 1.4); g.lineTo(x + b * 2 - 6 * s + k * 12 * s, y + ph - b * 1.4); g.fill(); } }
      });
      for (let i = 0; i < (w * h) / 14000; i++) {
        const x = R() * w, y = R() * h, len = (15 + R() * 90) * s, a = R() * TAU;
        g.strokeStyle = R() > 0.4 ? K.hi(0.045) : K.lo(0.14); g.lineWidth = 0.5 + R() * 0.8;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); g.stroke();
      }
      sheen(g, w, h, K, 0.4, 0.05);
    },
    // A drafting sheet: fine and heavy grid, dimensioned parts, centre lines, hatching, a title block.
    drafting(g, w, h, K, R, s) {
      const f = 12 * s, m = 96 * s;
      g.lineWidth = 1;
      for (let x = 0; x < w; x += f) { g.strokeStyle = x % m < 1 ? K.ac(0.22) : K.ac(0.075); g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, h); g.stroke(); }
      for (let y = 0; y < h; y += f) { g.strokeStyle = y % m < 1 ? K.ac(0.22) : K.ac(0.075); g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(w, y + 0.5); g.stroke(); }
      g.font = `500 ${Math.round(10 * s)}px "JetBrains Mono", monospace`; g.textBaseline = 'middle'; g.textAlign = 'center';
      for (let x = m, n = 1; x < w; x += m, n++) { g.fillStyle = K.ac(0.3); g.fillText(String(n), x - m / 2, 9 * s); }
      for (let y = m, n = 0; y < h; y += m, n++) { g.fillStyle = K.ac(0.3); g.fillText('ABCDEFGHJKLMNP'[n % 14], 9 * s, y - m / 2); }
      const arrow = (x, y, a) => { g.beginPath(); g.moveTo(x, y); g.lineTo(x - Math.cos(a - 0.35) * 7 * s, y - Math.sin(a - 0.35) * 7 * s); g.lineTo(x - Math.cos(a + 0.35) * 7 * s, y - Math.sin(a + 0.35) * 7 * s); g.fill(); };
      const dim = (x1, y1, x2, y2, label) => {
        g.strokeStyle = K.hi(0.2); g.fillStyle = K.hi(0.28); g.setLineDash([]);
        g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
        const a = Math.atan2(y2 - y1, x2 - x1); arrow(x2, y2, a); arrow(x1, y1, a + Math.PI);
        g.fillText(label, (x1 + x2) / 2, (y1 + y2) / 2 - 8 * s);
      };
      const parts = Math.max(3, Math.round((w * h) / 380000));
      for (let i = 0; i < parts; i++) {
        const cx = m * (1.2 + Math.floor(R() * Math.max(1, w / m - 2.4))), cy = m * (1.2 + Math.floor(R() * Math.max(1, h / m - 2.4)));
        const kind = i % 3;
        g.strokeStyle = K.hi(0.3); g.lineWidth = 1.4; g.setLineDash([]);
        if (kind === 0) { // a flange: rings and a bolt circle
          const r = m * (0.7 + R() * 0.5);
          g.beginPath(); g.arc(cx, cy, r, 0, TAU); g.stroke(); g.beginPath(); g.arc(cx, cy, r * 0.42, 0, TAU); g.stroke();
          g.lineWidth = 1; g.setLineDash([10 * s, 4 * s, 2 * s, 4 * s]); g.strokeStyle = K.ac(0.4);
          g.beginPath(); g.arc(cx, cy, r * 0.72, 0, TAU); g.stroke();
          g.beginPath(); g.moveTo(cx - r * 1.25, cy); g.lineTo(cx + r * 1.25, cy); g.moveTo(cx, cy - r * 1.25); g.lineTo(cx, cy + r * 1.25); g.stroke();
          g.setLineDash([]); g.strokeStyle = K.hi(0.3);
          for (let k = 0; k < 6; k++) { g.beginPath(); g.arc(cx + Math.cos((k * TAU) / 6) * r * 0.72, cy + Math.sin((k * TAU) / 6) * r * 0.72, r * 0.07, 0, TAU); g.stroke(); }
          dim(cx - r, cy + r * 1.4, cx + r, cy + r * 1.4, `Ø ${(r * 2 / s).toFixed(0)}`);
        } else if (kind === 1) { // a bracket in section, hatched
          const bw = m * (1.4 + R()), bh = m * (0.7 + R() * 0.5);
          g.strokeRect(cx - bw / 2, cy - bh / 2, bw, bh);
          g.save(); g.beginPath(); g.rect(cx - bw / 2, cy - bh / 2, bw * 0.3, bh); g.clip();
          g.lineWidth = 1; g.strokeStyle = K.hi(0.14);
          for (let k = -bh; k < bw; k += 7 * s) { g.beginPath(); g.moveTo(cx - bw / 2 + k, cy + bh / 2); g.lineTo(cx - bw / 2 + k + bh, cy - bh / 2); g.stroke(); }
          g.restore();
          g.lineWidth = 1.4; g.strokeStyle = K.hi(0.3); g.beginPath(); g.arc(cx + bw * 0.2, cy, bh * 0.22, 0, TAU); g.stroke();
          dim(cx - bw / 2, cy - bh / 2 - 16 * s, cx + bw / 2, cy - bh / 2 - 16 * s, (bw / s).toFixed(0));
          dim(cx + bw / 2 + 16 * s, cy - bh / 2, cx + bw / 2 + 16 * s, cy + bh / 2, (bh / s).toFixed(0));
        } else { // an angle, with its arc
          const len = m * (1.2 + R()), a = -0.3 - R() * 0.7;
          g.beginPath(); g.moveTo(cx + len, cy); g.lineTo(cx, cy); g.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len); g.stroke();
          g.lineWidth = 1; g.strokeStyle = K.ac(0.45); g.beginPath(); g.arc(cx, cy, len * 0.4, a, 0); g.stroke();
          g.fillStyle = K.hi(0.28); g.fillText(`${Math.round((-a * 180) / Math.PI)}°`, cx + len * 0.5, cy - len * 0.14);
        }
      }
      g.setLineDash([]); g.textAlign = 'left';
      const tw = 300 * s, th = 84 * s, tx = w - tw - f * 2, ty = h - th - f * 2;
      g.strokeStyle = K.hi(0.3); g.lineWidth = 1.4; g.strokeRect(tx, ty, tw, th);
      g.lineWidth = 1; g.beginPath(); g.moveTo(tx, ty + th / 3); g.lineTo(tx + tw, ty + th / 3); g.moveTo(tx, ty + (th * 2) / 3); g.lineTo(tx + tw, ty + (th * 2) / 3); g.moveTo(tx + tw * 0.6, ty + th / 3); g.lineTo(tx + tw * 0.6, ty + th); g.stroke();
      g.fillStyle = K.hi(0.3);
      g.fillText('GENERAL ARRANGEMENT', tx + 8 * s, ty + th / 6); g.fillText('SCALE 1:1', tx + 8 * s, ty + th / 2); g.fillText('SHEET 01 / 01', tx + tw * 0.6 + 8 * s, ty + th / 2);
      g.fillText('DRAWN  CHECKED', tx + 8 * s, ty + (th * 5) / 6); g.fillText('REV A', tx + tw * 0.6 + 8 * s, ty + (th * 5) / 6);
    },
    // A circuit board: traces that run straight and turn at 45°, pads, vias, buses and a few chips.
    circuit(g, w, h, K, R, s) {
      const p = 16 * s, cols = Math.ceil(w / p), rows = Math.ceil(h / p);
      const DIR = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
      for (let x = 0; x < cols; x++) for (let y = 0; y < rows; y++) if ((x + y) % 2 === 0) { g.fillStyle = K.hi(0.02); g.fillRect(x * p, y * p, 1, 1); }
      const chips = Math.round((w * h) / 520000);
      for (let i = 0; i < chips; i++) {
        const cw = (4 + Math.floor(R() * 5)) * p, ch = (3 + Math.floor(R() * 3)) * p, x = Math.floor(R() * (cols - 12)) * p + p * 2, y = Math.floor(R() * (rows - 8)) * p + p * 2;
        g.fillStyle = K.lo(0.45); g.fillRect(x, y, cw, ch);
        g.strokeStyle = K.hi(0.16); g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, cw - 1, ch - 1);
        g.fillStyle = K.hi(0.2);
        for (let k = p / 2; k < cw; k += p / 2) { g.fillRect(x + k - 1, y - 5 * s, 2, 5 * s); g.fillRect(x + k - 1, y + ch, 2, 5 * s); }
        g.beginPath(); g.arc(x + 7 * s, y + 7 * s, 2 * s, 0, TAU); g.fill();
        g.font = `500 ${Math.round(9 * s)}px "JetBrains Mono", monospace`; g.textBaseline = 'middle'; g.textAlign = 'center';
        g.fillStyle = K.hi(0.16); g.fillText(`U${i + 1}`, x + cw / 2, y + ch / 2);
      }
      const runs = Math.round((w * h) / 7000);
      for (let i = 0; i < runs; i++) {
        let x = Math.floor(R() * cols), y = Math.floor(R() * rows), d = Math.floor(R() * 4) * 2;
        const bus = R() < 0.12 ? 2 + Math.floor(R() * 3) : 1, lit = R() < 0.16;
        const pts = [[x, y]];
        for (let k = 0, n = 5 + Math.floor(R() * 22); k < n; k++) {
          if (R() < 0.22) d = (d + (R() < 0.5 ? 1 : 7)) % 8;
          x += DIR[d][0]; y += DIR[d][1]; pts.push([x, y]);
        }
        for (let b = 0; b < bus; b++) {
          g.strokeStyle = lit ? K.ac(0.3) : K.hi(0.085); g.lineWidth = (lit ? 1.5 : 1.2) * Math.max(0.7, s); g.lineJoin = 'round';
          g.beginPath(); pts.forEach(([px, py], k) => { const X = px * p + b * 4 * s, Y = py * p + b * 4 * s; if (k) g.lineTo(X, Y); else g.moveTo(X, Y); }); g.stroke();
        }
        for (const [px, py] of [pts[0], pts[pts.length - 1]]) {
          g.strokeStyle = lit ? K.ac(0.5) : K.hi(0.17); g.lineWidth = 1.4 * Math.max(0.7, s); g.beginPath(); g.arc(px * p, py * p, 3 * s, 0, TAU); g.stroke();
          g.fillStyle = K.lo(0.5); g.beginPath(); g.arc(px * p, py * p, 1.2 * s, 0, TAU); g.fill();
        }
      }
      sheen(g, w, h, K, 0.6, 0.04);
    },
    // A honeycomb: every cell outlined, some lit, some with a second wall inside.
    hex(g, w, h, K, R, s) {
      const r = 24 * s, dx = r * 1.5, dy = r * Math.sqrt(3);
      const path = (cx, cy, rr) => { g.beginPath(); for (let k = 0; k < 6; k++) { const a = (k * TAU) / 6; if (k) g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); else g.moveTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); } g.closePath(); };
      for (let i = -1; i * dx < w + r; i++) for (let j = -1; j * dy < h + dy; j++) {
        const cx = i * dx, cy = j * dy + (i & 1 ? dy / 2 : 0), v = R();
        if (v < 0.07) { path(cx, cy, r - 2 * s); g.fillStyle = K.ac(0.05 + R() * 0.1); g.fill(); }
        else if (v < 0.2) { path(cx, cy, r - 2 * s); g.fillStyle = v < 0.13 ? K.hi(0.025) : K.lo(0.18); g.fill(); }
        path(cx, cy, r - 1); g.strokeStyle = K.hi(0.085); g.lineWidth = 1; g.stroke();
        if (v > 0.9) { path(cx, cy, r * 0.55); g.strokeStyle = K.ac(0.22); g.stroke(); }
        if (v > 0.97) { g.fillStyle = K.ac(0.4); g.beginPath(); g.arc(cx, cy, 1.8 * s, 0, TAU); g.fill(); }
      }
      sheen(g, w, h, K, 0.5, 0.045);
    },
    // Survey contours: lines of equal height over rolling ground, every fifth one heavier, spot heights, grid crosses.
    topo(g, w, h, K, R, s) {
      const nz = noise(R), step = Math.max(4, 7 * s), cols = Math.ceil(w / step) + 1, rows = Math.ceil(h / step) + 1, zoom = 0.0042 / s;
      const f = new Float32Array(cols * rows);
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) f[j * cols + i] = nz(i * step * zoom, j * step * zoom);
      const LEVELS = 22;
      for (let L = 1; L < LEVELS; L++) {
        const v = 0.15 + (L / LEVELS) * 0.7, heavy = L % 5 === 0;
        g.strokeStyle = heavy ? K.ac(0.3) : K.hi(0.09); g.lineWidth = heavy ? 1.3 : 1;
        g.beginPath();
        for (let j = 0; j < rows - 1; j++) for (let i = 0; i < cols - 1; i++) {
          const a = f[j * cols + i], b = f[j * cols + i + 1], c = f[(j + 1) * cols + i + 1], d = f[(j + 1) * cols + i];
          const code = (a > v ? 8 : 0) | (b > v ? 4 : 0) | (c > v ? 2 : 0) | (d > v ? 1 : 0);
          if (code === 0 || code === 15) continue;
          const x = i * step, y = j * step, t = (p, q) => (v - p) / (q - p);
          const T = [x + t(a, b) * step, y], Rr = [x + step, y + t(b, c) * step], B = [x + t(d, c) * step, y + step], Lf = [x, y + t(a, d) * step];
          const seg = (P, Q) => { g.moveTo(P[0], P[1]); g.lineTo(Q[0], Q[1]); };
          switch (code) {
            case 1: case 14: seg(Lf, B); break; case 2: case 13: seg(B, Rr); break; case 3: case 12: seg(Lf, Rr); break;
            case 4: case 11: seg(T, Rr); break; case 6: case 9: seg(T, B); break; case 7: case 8: seg(Lf, T); break;
            case 5: seg(Lf, T); seg(B, Rr); break; case 10: seg(Lf, B); seg(T, Rr); break;
          }
        }
        g.stroke();
      }
      const m = 160 * s;
      g.strokeStyle = K.hi(0.16); g.lineWidth = 1;
      for (let x = m; x < w; x += m) for (let y = m; y < h; y += m) { g.beginPath(); g.moveTo(x - 5 * s, y); g.lineTo(x + 5 * s, y); g.moveTo(x, y - 5 * s); g.lineTo(x, y + 5 * s); g.stroke(); }
      g.font = `500 ${Math.round(9.5 * s)}px "JetBrains Mono", monospace`; g.textBaseline = 'middle'; g.textAlign = 'left';
      for (let i = 0; i < (w * h) / 150000; i++) {
        const x = R() * w, y = R() * h, z = nz(x * zoom, y * zoom);
        g.fillStyle = K.ac(0.5); g.beginPath(); g.moveTo(x, y - 4 * s); g.lineTo(x + 4 * s, y + 3 * s); g.lineTo(x - 4 * s, y + 3 * s); g.fill();
        g.fillStyle = K.hi(0.26); g.fillText(String(Math.round(z * 2400)), x + 8 * s, y);
      }
    },
    // A starfield: thousands of faint stars, a band where they crowd, a few bright ones with glints, thin gas.
    stars(g, w, h, K, R, s) {
      for (let i = 0; i < 5; i++) {
        const x = R() * w, y = R() * h, r = (0.25 + R() * 0.35) * Math.max(w, h);
        const gr = g.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, (i % 2 ? K.ac2 : K.ac)(0.1)); gr.addColorStop(1, K.ac(0));
        g.fillStyle = gr; g.fillRect(0, 0, w, h);
      }
      const slope = 0.32, n = Math.round((w * h) / 520);
      for (let i = 0; i < n; i++) {
        let x = R() * w, y = R() * h;
        if (i % 3 === 0) y = h * 0.62 - (x - w * 0.5) * slope + (R() + R() + R() - 1.5) * h * 0.17; // the band
        const m = R(), r = (m > 0.985 ? 1.5 : m > 0.9 ? 1 : 0.55) * Math.max(0.6, s);
        g.fillStyle = m > 0.8 && R() < 0.4 ? K.ac2(0.4 + m * 0.4) : K.hi(0.12 + m * m * 0.6);
        g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
      }
      for (let i = 0; i < (w * h) / 60000; i++) {
        const x = R() * w, y = R() * h, r = (6 + R() * 12) * s;
        const gr = g.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, K.hi(0.75)); gr.addColorStop(0.2, K.ac2(0.25)); gr.addColorStop(1, K.ac(0));
        g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
        g.strokeStyle = K.hi(0.3); g.lineWidth = 0.7; g.beginPath(); g.moveTo(x - r * 1.5, y); g.lineTo(x + r * 1.5, y); g.moveTo(x, y - r * 1.5); g.lineTo(x, y + r * 1.5); g.stroke();
      }
    },
    // A radar scope: range rings with their distances, bearing spokes and ticks, a crosshair.
    radar(g, w, h, K, R, s) {
      const cx = w * 0.5, cy = h * 0.52, step = 76 * s, max = Math.hypot(w, h) / 2;
      g.font = `500 ${Math.round(9.5 * s)}px "JetBrains Mono", monospace`; g.textBaseline = 'middle'; g.textAlign = 'left';
      for (let r = step, n = 1; r < max; r += step, n++) {
        g.strokeStyle = n % 4 === 0 ? K.ac(0.3) : K.ac(0.12); g.lineWidth = n % 4 === 0 ? 1.4 : 1;
        g.beginPath(); g.arc(cx, cy, r, 0, TAU); g.stroke();
        g.fillStyle = K.ac(0.4); g.fillText(`${n * 5}`, cx + r + 4 * s, cy - 8 * s);
        g.strokeStyle = K.ac(0.2); g.lineWidth = 1;
        for (let a = 0; a < 360; a += n % 4 === 0 ? 2 : 10) { const t = (a * Math.PI) / 180, len = (a % 10 === 0 ? 7 : 3) * s; g.beginPath(); g.moveTo(cx + Math.cos(t) * r, cy + Math.sin(t) * r); g.lineTo(cx + Math.cos(t) * (r - len), cy + Math.sin(t) * (r - len)); g.stroke(); }
      }
      for (let a = 0; a < 360; a += 30) {
        const t = ((a - 90) * Math.PI) / 180;
        g.strokeStyle = a % 90 === 0 ? K.ac(0.26) : K.ac(0.1); g.lineWidth = 1;
        g.beginPath(); g.moveTo(cx + Math.cos(t) * step * 0.5, cy + Math.sin(t) * step * 0.5); g.lineTo(cx + Math.cos(t) * max, cy + Math.sin(t) * max); g.stroke();
        g.fillStyle = K.ac(0.45); g.textAlign = 'center'; g.fillText(String(a).padStart(3, '0'), cx + Math.cos(t) * step * 4.35, cy + Math.sin(t) * step * 4.35);
      }
      g.strokeStyle = K.hi(0.3); g.lineWidth = 1; g.beginPath(); g.moveTo(cx - 14 * s, cy); g.lineTo(cx + 14 * s, cy); g.moveTo(cx, cy - 14 * s); g.lineTo(cx, cy + 14 * s); g.stroke();
      for (let y = 0; y < h; y += 3) { g.fillStyle = K.lo(0.16); g.fillRect(0, y, w, 1); }
    },
    // Sea-floor isolines: long lines that swell and pinch, sounding marks between them.
    waves(g, w, h, K, R, s) {
      const gap = 13 * s, ph = [R() * 9, R() * 9, R() * 9];
      for (let y0 = -40 * s, n = 0; y0 < h + 40 * s; y0 += gap, n++) {
        const heavy = n % 6 === 0;
        g.strokeStyle = heavy ? K.ac(0.28) : K.hi(0.07 + 0.04 * Math.sin(n * 0.7)); g.lineWidth = heavy ? 1.3 : 1;
        g.beginPath();
        for (let x = -10; x <= w + 10; x += 8) {
          const u = x / s, v = y0 / s;
          const y = y0 + (Math.sin(u * 0.006 + v * 0.011 + ph[0]) * 26 + Math.sin(u * 0.017 - v * 0.007 + ph[1]) * 11 + Math.sin(u * 0.041 + v * 0.02 + ph[2]) * 3.5) * s;
          if (x < 0) g.moveTo(x, y); else g.lineTo(x, y);
        }
        g.stroke();
      }
      g.font = `500 ${Math.round(9 * s)}px "JetBrains Mono", monospace`; g.textBaseline = 'middle'; g.textAlign = 'center';
      for (let i = 0; i < (w * h) / 60000; i++) { g.fillStyle = K.hi(0.2); g.fillText(String(Math.round(40 + R() * 3800)), R() * w, R() * h); }
      const deep = g.createLinearGradient(0, 0, 0, h);
      deep.addColorStop(0, K.ac(0.07)); deep.addColorStop(0.5, K.ac(0)); deep.addColorStop(1, K.lo(0.35));
      g.fillStyle = deep; g.fillRect(0, 0, w, h);
    },
  };

  function paint(canvas, name, opt = {}) {
    const draw = DRAW[name];
    const w = opt.w ?? canvas.clientWidth, h = opt.h ?? canvas.clientHeight, dpr = opt.dpr ?? Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(w * dpr)); canvas.height = Math.max(1, Math.round(h * dpr));
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    if (!draw) return false;
    const light = !!opt.light, a1 = opt.accent ?? [91, 141, 184], a2 = opt.accent2 ?? a1;
    // hi: the light ink (white on dark, near-white on light); lo: the shadow ink; ac, ac2: the theme's accents.
    // On a light theme the "light" marks are drawn dark, so linework still reads.
    const K = {
      hi: (a) => (light ? col([20, 28, 38], a * 0.9) : col([255, 255, 255], a)),
      lo: (a) => (light ? col([255, 255, 255], a * 0.9) : col([0, 0, 0], a)),
      ac: (a) => col(a1, light ? a * 1.2 : a), ac2: (a) => col(a2, light ? a * 1.2 : a),
    };
    draw(g, w, h, K, rng(opt.seed ?? 20261218), opt.scale ?? 1, dpr);
    return true;
  }

  window.textures = { names: Object.keys(DRAW), paint };
})();
