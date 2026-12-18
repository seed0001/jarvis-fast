// Scene 2: the Watering Hole. Amboseli, Kenya (2.6° S): a raised deck over a muddy waterhole on the open grass plain,
// flat-topped acacias, a kopje of boulders, and Kilimanjaro's snowcap 45 km off to the left. The animals come on a
// real day's rhythm: zebras and wildebeest in the morning, elephants at midday, giraffes, impala, warthogs and buffalo
// through the day, lions at dusk, hyenas at night; a crocodile in the water, egrets at the edge, vultures circling.
const between = (a, b) => (life) => (a < b ? life.hour >= a && life.hour < b : life.hour >= a || life.hour < b);

export const wateringhole = {
  id: 'wateringhole',
  name: 'The Watering Hole',
  place: { lat: -2.65, lon: 37.26, heading: 235 },
  eye: [0, 4.3, 0],
  pitch: -0.1,
  water: { level: 0, waves: 0.05, freq: 0.9, count: 14, clarity: 2.5, foam: 0, shore: 0.45, far: 400, chop: 1.2, deep: [0.012, 0.0095, 0.006], scatter: [0.05, 0.04, 0.02], dir: -60 },
  air: { fog: 0.000042, fogHeight: 1800, haze: 0.5, turbid: 1.35 },
  clouds: { cover: 0.34, vary: 0.3, kind: 1, base: 2200, top: 4200, cirrus: 0.4, wind: [0.8, 0.5] },
  sky: { limit: 6.5, dark: 1.0, milky: 0.05, twinkle: 0.8 },
  rings: { speak: [0, 44], hear: [6, 32] },
  shadowBox: { x: 0, z: 55, r: 75 },
  async build(ctx) {
    const { fbm, ridged } = ctx.noise(7);
    const sm = ctx.smooth;
    const KX = 22500, KZ = 38970; // Kibo, Kilimanjaro's summit cone, 45 km at 30° left of the view
    const height = (x, z) => {
      const r = Math.hypot(x, z);
      let h = 0.75 + fbm(x * 0.004, z * 0.004, 4) * 2.2 * sm(60, 900, r) + fbm(x * 0.03, z * 0.03, 3) * 0.22;
      h += 45 * sm(3000, 10000, r) * (0.5 + 0.5 * fbm(x * 0.0003, z * 0.0003, 4));
      // the waterhole: a shallow bowl, its mud shelving gently into the water
      const e = Math.hypot(x / 30, (z - 42) / 16);
      h -= 2.45 * sm(1.3, 0.3, e) + 0.25 * fbm(x * 0.15, z * 0.15, 2) * sm(1.4, 0.9, e);
      // the kopje: a low granite hump under the boulders
      const k = Math.hypot(x - 34, z - 96);
      h += 5 * Math.exp(-(k * k) / 220);
      // Kilimanjaro: Kibo's broad cone with its flat summit and crater, Mawenzi's jagged peak to its east
      const kd = Math.hypot(x - KX, z - KZ);
      let kh = 4800 * Math.pow(Math.max(0, 1 - kd / 31000), 1.7);
      if (kh > 4550) kh = 4550 + (kh - 4550) * 0.12;
      kh -= 90 * sm(1500, 300, kd);
      kh += 420 * ridged(x * 0.00022, z * 0.00022, 5) * sm(300, 2500, kh);
      const md = Math.hypot(x - (KX + 9000), z - (KZ - 4000));
      kh = Math.max(kh, 4200 * Math.pow(Math.max(0, 1 - md / 9000), 1.4) * (0.75 + 0.5 * ridged(x * 0.0009, z * 0.0009, 4)));
      return h + kh;
    };
    await ctx.terrain({
      height,
      layers: ['withered_grass', 'mud_cracked_dry_03', 'brown_mud', 'snow_02'],
      scales: [0.22, 0.16, 0.3, 0.004],
      snowLayer: 3,
      rMax: 60000,
      // the plain: dry grass, bare earth in patches and around the water, wet mud at its edge; the mountain in its
      // real belts: savanna, then dark montane forest, then grey-brown moorland, then the snow and ice on top
      weights: (x, z, h, slope) => {
        const snow = sm(3850, 4150, h + 260 * fbm(x * 0.0008, z * 0.0008, 3) - slope * 300);
        const forest = sm(1500, 1900, h) * sm(3000, 2700, h);
        const moor = sm(2700, 3000, h) * (1 - snow);
        const wet = sm(0.45, 0.08, h);
        const bare = (Math.max(sm(0.62, 0.38, h), sm(0.62, 0.78, fbm(x * 0.05, z * 0.05, 3)) * 0.65) * (1 - wet) + moor) * (1 - snow);
        return [Math.max(0, 1 - bare - wet - forest - snow), bare, wet + forest * (1 - snow), snow];
      },
    });
    // the tall dry grass, moving in waves
    ctx.grass({ count: 110000, radius: 75, minR: 1.2, height: [0.35, 1.05], width: 0.028, color: [[0.42, 0.34, 0.17], [0.68, 0.57, 0.33]], density: (x, z) => sm(0.45, 0.68, height(x, z)) * (0.45 + 0.55 * sm(0.3, 0.6, fbm(x * 0.06, z * 0.06, 3))) });
    // acacias over the plain, and bush
    await ctx.acacias(ctx.spots({ count: 46, rMin: 45, rMax: 1800, seed: 3, where: (x, z, h) => h > 0.55 && Math.hypot(x / 40, (z - 42) / 24) > 1 }), { height: 7.5, crown: 6 });
    await ctx.acacias([{ x: -26, z: 78, height: 9, crown: 7.5 }, { x: 40, z: 120, height: 8 }]);
    await ctx.scatter('shrub_02', ctx.spots({ count: 40, rMin: 18, rMax: 400, seed: 5, where: (x, z, h) => h > 0.55 && Math.hypot(x / 34, (z - 42) / 20) > 1 }), { scale: [0.7, 1.4], wind: 0.4, tint: 0x9a8a66 });
    // the kopje's boulders
    const kop = [];
    for (let i = 0; i < 16; i++) { const a = i * 2.4, rr = 3 + (i % 5) * 2.2; kop.push({ x: 34 + Math.cos(a) * rr, z: 96 + Math.sin(a) * rr * 0.8, scale: 2.2 + (i % 4) * 0.9 }); }
    await ctx.scatter('namaqualand_boulder_02', kop, { sink: 0.25 });
    await ctx.scatter('boulder_01', kop.slice(0, 8).map((p, i) => ({ x: p.x + 4 - i, z: p.z + 3, scale: 1.6 + i * 0.3 })), { sink: 0.3 });

    const F = ctx.fauna;
    const dust = [0.5, 0.36, 0.24];
    F.herd('elephant', { n: 7, path: [[260, 420], [150, 250], [60, 120], [14, 63], [5, 58.5]], spread: 10, linger: [150, 300], every: [500, 1100], when: between(10, 16.5), dust, spray: true });
    F.herd('zebra', { n: 9, path: [[-300, 380], [-150, 200], [-40, 90], [-10, 60]], spread: 8, linger: [90, 200], every: [300, 700], when: between(6, 11), dust });
    F.herd('wildebeest', { n: 12, path: [[-420, 300], [-200, 180], [-60, 95], [-20, 59]], spread: 10, linger: [80, 180], every: [300, 800], when: between(6.5, 11.5), dust });
    F.herd('giraffe', { n: 4, path: [[350, 150], [180, 110], [60, 70], [25, 52]], spread: 7, linger: [100, 220], every: [400, 900], when: between(8, 17) });
    F.herd('impala', { n: 12, mode: 'graze', spot: [-70, 140], spread: 14, when: 'day' });
    F.herd('warthog', { n: 3, path: [[120, 300], [40, 120], [-6, 58]], spread: 3, linger: [60, 140], every: [300, 700], when: between(9, 17), dust });
    F.herd('buffalo', { n: 10, path: [[-200, 600], [-80, 250], [-26, 58]], spread: 9, linger: [120, 240], every: [600, 1300], when: between(15, 18.5), dust });
    F.herd('monkey', { n: 9, mode: 'graze', spot: [40, 104], spread: 10, scale: 1.5, when: 'day' });
    F.herd('lioness', { n: 3, path: [[150, 500], [60, 180], [16, 60]], spread: 5, linger: [120, 300], every: [500, 1200], when: between(17.3, 20.5), eyes: true });
    F.herd('lion', { n: 1, path: [[160, 505], [66, 182], [21, 61]], spread: 1, linger: [120, 300], every: [500, 1200], when: between(17.3, 20.5), eyes: true });
    F.herd('hyena', { n: 4, path: [[-150, 400], [-30, 120], [-8, 59]], spread: 4, linger: [100, 240], every: [300, 800], when: 'night', eyes: true });
    F.surfacer('gator', { area: [[-14, 14], [36, 48]], every: [60, 220], stay: [40, 140], depth: 0.25, swim: 0.15 });
    F.waders('egret', { spots: [{ x: -21, z: 34 }, { x: 19, z: 49 }, { x: -11, z: 56 }, { x: 25, z: 40 }] });
    F.soar('vulture', { n: 5, center: [-200, 320, 900], radius: 120 });
    F.flock('sparrow', { n: 16, center: [24, 7, 72], box: [50, 5, 30], speed: 6, when: 'day' });
  },
};
