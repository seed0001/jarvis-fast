// The clouds' noise: a small 3D texture that repeats seamlessly. Red: Perlin-Worley (billowy, the shapes of cumulus);
// green, blue, alpha: Worley noise at three sizes (the cauliflower detail that eats into the edges).
export function makeCloudNoise(THREE, N = 64) {
  const data = new Uint8Array(N * N * N * 4);
  // gradient (Perlin) noise with a period
  const perm = new Uint8Array(512);
  const p = Array.from({ length: 256 }, (_, i) => i);
  let seed = 1337;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 255; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const G = [[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1]];
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  function perlin(x, y, z, per) {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
    const fx = x - X, fy = y - Y, fz = z - Z;
    const u = fade(fx), v = fade(fy), w = fade(fz);
    const g = (i, j, k, dx, dy, dz) => { const h = perm[(perm[(perm[((X + i) % per + per) % per & 255] + ((Y + j) % per + per) % per) & 255] + ((Z + k) % per + per) % per) & 255] % 12; const gg = G[h]; return gg[0] * dx + gg[1] * dy + gg[2] * dz; };
    const l = (a, b, t) => a + (b - a) * t;
    return l(l(l(g(0, 0, 0, fx, fy, fz), g(1, 0, 0, fx - 1, fy, fz), u), l(g(0, 1, 0, fx, fy - 1, fz), g(1, 1, 0, fx - 1, fy - 1, fz), u), v),
      l(l(g(0, 0, 1, fx, fy, fz - 1), g(1, 0, 1, fx - 1, fy, fz - 1), u), l(g(0, 1, 1, fx, fy - 1, fz - 1), g(1, 1, 1, fx - 1, fy - 1, fz - 1), u), v), w);
  }
  // Worley: distance to the nearest of one random point per cell, cells repeating with the period
  function makeWorley(cells) {
    const pts = new Float32Array(cells * cells * cells * 3);
    for (let i = 0; i < pts.length; i++) pts[i] = rnd();
    return (x, y, z) => {
      const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
      let best = 9;
      for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const cx = X + i, cy = Y + j, cz = Z + k;
        const wx = ((cx % cells) + cells) % cells, wy = ((cy % cells) + cells) % cells, wz = ((cz % cells) + cells) % cells;
        const o = (wx + wy * cells + wz * cells * cells) * 3;
        const dx = cx + pts[o] - x, dy = cy + pts[o + 1] - y, dz = cz + pts[o + 2] - z;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < best) best = d;
      }
      return 1 - Math.min(1, Math.sqrt(best));
    };
  }
  const w1 = makeWorley(4), w2 = makeWorley(8), w3 = makeWorley(16), w4 = makeWorley(32);
  for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N, s = z / N;
    // Perlin fbm, 4 octaves, repeating
    let pf = 0, a = 1, f = 4, norm = 0;
    for (let o = 0; o < 4; o++) { pf += a * perlin(u * f, v * f, s * f, f); norm += a; a *= 0.5; f *= 2; }
    pf = pf / norm * 0.5 + 0.5;
    const wa = w1(u * 4, v * 4, s * 4) * 0.625 + w2(u * 8, v * 8, s * 8) * 0.25 + w3(u * 16, v * 16, s * 16) * 0.125;
    // Perlin-Worley: the Perlin noise pushed up by the Worley cells (Schneider's remap)
    const pw = Math.max(0, Math.min(1, (pf - (wa - 1)) / (1 - (wa - 1)) * 0.5 + pf * 0.2));
    const i = (x + y * N + z * N * N) * 4;
    data[i] = pw * 255;
    data[i + 1] = w2(u * 8, v * 8, s * 8) * 255;
    data[i + 2] = w3(u * 16, v * 16, s * 16) * 255;
    data[i + 3] = w4(u * 32, v * 32, s * 32) * 255;
  }
  const tex = new THREE.Data3DTexture(data, N, N, N);
  tex.format = THREE.RGBAFormat; tex.type = THREE.UnsignedByteType;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}
