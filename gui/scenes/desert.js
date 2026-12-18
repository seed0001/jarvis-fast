// Scene 3: the Desert Oasis. Erg Chebbi, Morocco (31.1° N): a small spring-fed pool ringed by date palms on a flat of
// dark stony ground, and behind it the sea of dunes, up to 150 m, looking west so the sun sets over them. Sand blows off
// the crests in the wind; the dunes' shadows reach across the whole field at sunset. The darkest, clearest sky of all
// the scenes: no haze, the Milky Way at its best.
const between = (a, b) => (life) => (a < b ? life.hour >= a && life.hour < b : life.hour >= a || life.hour < b);

export const desert = {
  id: 'desert',
  name: 'The Desert Oasis',
  place: { lat: 31.15, lon: -3.97, heading: 255 },
  eye: [0, 4.3, 0], // standing on the rise (ground 2.6 m)
  pitch: -0.1,
  water: { level: 0, waves: 0.018, freq: 1.3, count: 10, clarity: 0.7, foam: 0, shore: 0.15, caustic: 0.7, far: 200, chop: 1.4, deep: [0.004, 0.018, 0.014], scatter: [0.02, 0.075, 0.05], dir: -30 },
  air: { fog: 0.000012, fogHeight: 900, haze: 0.2, turbid: 0.85 },
  clouds: { cover: 0.12, vary: 0.2, kind: 1, base: 3200, top: 4200, cirrus: 0.45, wind: [1.2, 0.2] },
  sky: { limit: 7.0, dark: 1.25, milky: 0.065, twinkle: 0.7 },
  rings: { speak: [0, 25], hear: [3, 18] },
  shadowBox: { x: 0, z: 26, r: 45 },
  async build(ctx) {
    const { fbm, ridged } = ctx.noise(31);
    const sm = ctx.smooth;
    const crestZ = (x) => 330 + 30 * Math.sin(x * 0.004);
    const dune = (x, z) => {
      // long dunes with sharp crests and a steep lee face, star dunes rising out of them, and the caravan's ridge
      const wx = x + 70 * fbm(x * 0.002, z * 0.002, 3), wz = z + 70 * fbm(z * 0.002 + 5, x * 0.002, 3);
      const a = (wx * 0.6 + wz * 0.8) * 0.0055;
      const f = a - Math.floor(a);
      const ridge = f < 0.7 ? Math.pow(f / 0.7, 1.6) : Math.pow((1 - f) / 0.3, 1.3); // gentle windward, steep lee
      const star = Math.pow(ridged(x * 0.0011, z * 0.0011, 4), 2.2);
      const along = Math.exp(-((z - crestZ(x)) ** 2) / (2 * 22 * 22));
      return 34 * ridge * (0.6 + 0.4 * fbm(x * 0.003, z * 0.003, 2)) + 125 * star + 42 * along;
    };
    const height = (x, z) => {
      const r = Math.hypot(x, z);
      // you stand on a low rise of stony ground looking down into the hollow with the pool
      let h = 1.0 + 0.25 * fbm(x * 0.02, z * 0.02, 3) + 1.6 * sm(14, 2, r);
      h += dune(x, z) * sm(55, 240, r);
      // the pool, in a hollow
      const e = Math.hypot(x / 13, (z - 24) / 9);
      h -= 2.0 * sm(1.3, 0.3, e);
      return h;
    };
    await ctx.terrain({
      height,
      layers: ['red_sand', 'sand_01', 'damp_beach_sand', 'dry_ground_rocks'],
      scales: [0.12, 0.3, 0.35, 0.25],
      tints: [[1.55, 1.48, 1.32], [1.22, 0.98, 0.84], [1.05, 0.9, 0.8], [1.15, 1.0, 0.9]], // Erg Chebbi's orange-pink sand
      rMax: 40000,
      weights: (x, z, h, slope, r) => {
        const wet = sm(0.35, 0.05, h);
        const stony = sm(80, 40, r) * (1 - wet) * sm(0.45, 0.75, fbm(x * 0.06, z * 0.06, 3)) * 0.8;
        const pale = sm(0.3, 0.7, fbm(x * 0.004, z * 0.004, 3)) * 0.5;
        const sand = Math.max(0, 1 - wet - stony);
        return [sand * (1 - pale), sand * pale, wet, stony];
      },
    });
    // date palms round the pool, green tufts at the water's edge, a few rocks scoured by the wind
    // the palms stand round the far side and the flanks of the pool (the near side open, so the water is in view)
    const palmSpots = [];
    for (let i = 0; i < 22; i++) {
      const a = -1.75 + (i / 21) * 3.5 + Math.sin(i * 3.1) * 0.12, rr = 1.3 + 0.45 * Math.abs(Math.sin(i * 1.7));
      palmSpots.push({ x: Math.sin(a) * 13 * rr, z: 24 + Math.cos(a) * 9 * rr });
    }
    palmSpots.push({ x: 13, z: 9, height: 12 }, { x: -15, z: 11, height: 10 }, { x: 22, z: 44 }, { x: -26, z: 40 }, { x: 30, z: 28 }, { x: -9, z: 52, height: 14 });
    await ctx.palms(palmSpots, { height: 11, date: true });
    ctx.grass({ count: 26000, radius: 44, minR: 3, height: [0.18, 0.5], width: 0.02, color: [[0.17, 0.2, 0.07], [0.34, 0.34, 0.15]], density: (x, z) => { const e = Math.hypot(x / 13, (z - 24) / 9); return sm(0.88, 1.0, e) * sm(1.8, 1.15, e); } });
    await ctx.scatter('rock_face_01', [{ x: 34, z: 58, scale: 1.4 }, { x: -40, z: 66, scale: 1.8 }, { x: 52, z: 30, scale: 1.1 }], { sink: 0.6 });
    const away = (x, z) => Math.hypot(x / 13, (z - 24) / 9);
    await ctx.scatter('namaqualand_boulders_01', ctx.spots({ count: 60, rMin: 4, rMax: 60, seed: 9, where: (x, z) => away(x, z) > 1.5 }), { scale: [1.5, 4] });
    await ctx.scatter('wild_rooibos_bush', ctx.spots({ count: 30, rMin: 8, rMax: 80, seed: 11, where: (x, z) => away(x, z) > 1.6 }), { scale: [0.6, 1.2], wind: 0.5, tint: 0x8c8a6a });

    const F = ctx.fauna;
    // a camel caravan along the dune ridge, morning and evening, in single file
    const cpath = []; for (let x = 520; x >= -520; x -= 40) cpath.push([x, crestZ(x)]);
    F.herd('camel', { n: 7, mode: 'cross', path: cpath, file: 4.6, speed: 1.3, every: [500, 1400], when: (l) => between(16.3, 19.2)(l) || between(6.2, 8.5)(l) });
    F.ground('dove', { n: 6, area: [[-8, 8], [12.6, 14.6]], when: 'day', from: [12, 10, 40], every: [40, 160], stay: [40, 140] });
    F.flock('sparrow', { n: 14, center: [0, 5, 26], box: [34, 4, 22], speed: 6, when: 'day' });
    F.herd('fennec', { n: 2, path: [[60, 150], [20, 70], [4, 33.8]], spread: 2, linger: [60, 160], every: [200, 600], when: 'night', eyes: true });
    F.soar('hawk', { n: 1, center: [40, 70, 300], radius: 50 });
    F.flock('bat', { n: 12, center: [0, 4, 26], box: [30, 4, 20], speed: 7, when: (l) => l.sun[1] < -0.02 && l.sun[1] > -0.3 });
    F.jumpers('fish', { area: [[-7, 7], [20, 28]], every: [40, 160], height: 0.2, scale: 0.5 });
    // sand blowing off the crests, lit by the sun, when there is wind
    const crests = ctx.spots({ count: 400, rMin: 90, rMax: 900, seed: 13, where: (x, z, h) => h > height(x + 6, z + 8) + 0.8 && h > height(x - 6, z - 8) + 0.8 && h > 6 });
    const rr = ctx.rng(5);
    F.field((life, P) => {
      if (life.sun[1] < -0.05 || !crests.length) return;
      const gust = 0.5 + 0.5 * Math.sin(life.t * 0.13);
      for (let i = 0; i < 6 * gust; i++) {
        const c = crests[Math.floor(rr() * crests.length)];
        P.list.push({ x: c.x + (rr() - 0.5) * 6, y: ctx.heightAt(c.x, c.z) + 0.3, z: c.z, vx: -3 - rr() * 3, vy: 0.4, vz: 1.5 * rr(), born: life.t, life: 3 + rr() * 2, size: 3 + rr() * 5, color: [0.62, 0.42, 0.26], lit: true, drag: 0.2, rise: 0.12, grow: 1.5 });
      }
    });
  },
};
