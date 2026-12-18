// Gets everything the water view's scenes draw with, into gui/scenes/assets/, and makes it ready to load.
// Run once (and again after adding to the lists): node scripts/scene-assets.mjs. What is already there is kept.
//
//   sky/stars.bin   the HYG star catalogue (v4.1, astronexus, CC BY-SA 4.0): every star to magnitude 8.0, as
//                   [right ascension, declination (radians), magnitude, B-V colour index] float32 each
//   sky/milkyway.jpg + milkyway.json   NASA SVS Deep Star Maps 2020, milkyway_2020_8k (public domain): the Milky
//                   Way's own light with the stars taken out, celestial coordinates. Stored as 8-bit with a curve
//                   (the json holds it) so the page can turn it back into light.
//   sky/moon.jpg    NASA SVS CGI Moon Kit, lroc_color_2k (public domain)
//   tex/<set>/      Poly Haven texture sets (CC0): colour, normal (OpenGL), arm (ambient occlusion, roughness, metal)
//   models/<name>/  Poly Haven models (CC0), glTF with their textures
import { createWriteStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUI = path.join(ROOT, 'gui');
const OUT = path.join(GUI, 'scenes', 'assets');
const CACHE = path.join(ROOT, 'data', 'scene-downloads'); // big originals (the EXR), kept out of the window's folder

// Texture sets: name -> resolution. 4k for what is right in front of you.
export const TEXTURES = {
  marble_01: '4k', seaworn_stone_tiles: '4k',
  coast_sand_01: '2k', damp_beach_sand: '2k', aerial_sand: '2k', sand_01: '2k', red_sand: '2k',
  snow_02: '2k', snow_field_aerial: '2k',
  aerial_rocks_02: '2k', rock_face: '2k', cliff_side: '2k', rock_boulder_dry: '2k', sandstone_cracks: '2k', dark_rock: '2k',
  lichen_rock: '2k', mossy_rock: '2k', coast_land_rocks_01: '2k',
  mud_cracked_dry_03: '2k', brown_mud_dry: '2k', brown_mud: '2k', red_dirt_mud_01: '2k', dry_ground_rocks: '2k',
  forest_ground_04: '2k', forest_leaves_02: '2k', leafy_grass: '2k', sparse_grass: '2k', withered_grass: '2k',
  aerial_grass_rock: '2k', mud_forest: '2k', river_small_rocks: '2k', raked_dirt: '2k', coast_sand_05: '2k',
  japanese_stone_wall: '2k', old_stone_wall: '2k', mossy_stone_wall: '2k', white_plaster_rough_01: '2k',
  wood_planks: '2k', palm_bark: '2k', pine_bark: '2k', bark_willow: '2k',
};
export const MODELS = [
  'shrub_01', 'shrub_02', 'shrub_03', 'shrub_04', 'fern_02', 'grass_medium_01', 'grass_medium_02', 'boulder_01',
  'rock_moss_set_01', 'rock_moss_set_02', 'coast_rocks_01', 'coast_rocks_05', 'coastal_cliff_01', 'dead_tree_trunk',
  'tree_stump_01', 'quiver_tree_01', 'namaqualand_boulder_02', 'namaqualand_boulders_01', 'namaqualand_cliff_01',
  'modular_wooden_pier', 'wild_rooibos_bush', 'dry_branches_medium_01', 'rock_07', 'rock_09', 'stone_01',
  'mountainside', 'rock_face_01', 'root_cluster_01', 'fir_sapling', 'pine_sapling_small', 'celandine_01',
  'dandelion_01', 'periwinkle_plant', 'nettle_plant', 'moss_01',
];
const NASA = 'https://assets.science.nasa.gov/content/dam/science/cds/svs/a000000';

async function get(url, file, size) {
  if (existsSync(file) && (!size || statSync(file).size === size)) return false;
  mkdirSync(path.dirname(file), { recursive: true });
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      await pipeline(Readable.fromWeb(r.body), createWriteStream(file + '.part'));
      const { renameSync } = await import('node:fs');
      renameSync(file + '.part', file);
      return true;
    } catch (err) { if (attempt >= 3) throw err; await new Promise((ok) => setTimeout(ok, 2000 * attempt)); }
  }
}
const json = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(`${r.status} ${url}`); return r.json(); };
async function pool(items, n, fn) { const q = [...items]; await Promise.all(Array.from({ length: n }, async () => { while (q.length) await fn(q.shift()); })); }

// ---- the stars ----
async function stars() {
  const out = path.join(OUT, 'sky', 'stars.bin');
  if (existsSync(out)) return console.log('stars: there');
  const csv = path.join(CACHE, 'hygdata_v41.csv');
  await get('https://raw.githubusercontent.com/astronexus/HYG-Database/main/hyg/CURRENT/hygdata_v41.csv', csv);
  const lines = readFileSync(csv, 'utf8').split(/\r?\n/);
  const head = lines[0].split(',').map((h) => h.replace(/"/g, ''));
  const col = (n) => head.indexOf(n);
  const [iRa, iDec, iMag, iCi, iId] = ['ra', 'dec', 'mag', 'ci', 'id'].map(col);
  const rows = [];
  for (const line of lines.slice(1)) {
    if (!line) continue;
    const f = line.split(',').map((v) => v.replace(/"/g, ''));
    const mag = +f[iMag];
    if (f[iId] === '0' || !(mag <= 8.0)) continue; // not the Sun; to magnitude 8
    const ci = f[iCi] === '' ? 0.6 : +f[iCi];
    rows.push([(+f[iRa]) * 15 * Math.PI / 180, (+f[iDec]) * Math.PI / 180, mag, ci]);
  }
  rows.sort((a, b) => a[2] - b[2]); // brightest first
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, Buffer.from(new Float32Array(rows.flat()).buffer));
  console.log(`stars: ${rows.length} to magnitude 8`);
}

// ---- the Milky Way: EXR -> 8-bit with a curve ----
async function milkyway() {
  const out = path.join(OUT, 'sky', 'milkyway.jpg');
  if (existsSync(out)) return console.log('milky way: there');
  const exr = path.join(CACHE, 'milkyway_2020_8k.exr');
  console.log('milky way: downloading 137 MB...');
  await get(`${NASA}/a004800/a004851/milkyway_2020_8k.exr`, exr);
  const three = pathToFileURL(path.join(GUI, 'node_modules', 'three', 'build', 'three.module.js')).href;
  const THREE = await import(three);
  const { EXRLoader } = await import(pathToFileURL(path.join(GUI, 'node_modules', 'three', 'examples', 'jsm', 'loaders', 'EXRLoader.js')).href);
  const loader = new EXRLoader(); loader.setDataType(THREE.FloatType);
  const buf = readFileSync(exr);
  const { width, height, data } = loader.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const ch = data.length / (width * height);
  // the curve: v = (L / top) ^ (1/2.4), top at the 99.97th percentile of luminance (the bright core stays in range)
  const lum = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) lum[i] = 0.2126 * data[i * ch] + 0.7152 * data[i * ch + 1] + 0.0722 * data[i * ch + 2];
  const sorted = Float32Array.from(lum.filter((_, i) => i % 7 === 0)).sort();
  const top = sorted[Math.floor(sorted.length * 0.9997)];
  const px = Buffer.alloc(width * height * 3);
  const g = 1 / 2.4;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, o = ((height - 1 - y) * width + x) * 3; // EXR rows come bottom-up from the loader
    for (let c = 0; c < 3; c++) px[o + c] = Math.round(255 * Math.min(1, Math.max(0, data[i * ch + c] / top)) ** g);
  }
  const { createRequire } = await import('node:module');
  const sharp = createRequire(path.join(GUI, 'package.json'))('sharp');
  mkdirSync(path.dirname(out), { recursive: true });
  await sharp(px, { raw: { width, height, channels: 3 } }).jpeg({ quality: 93, chromaSubsampling: '4:4:4' }).toFile(out);
  writeFileSync(path.join(OUT, 'sky', 'milkyway.json'), JSON.stringify({ top, gamma: 2.4, width, height, source: 'NASA SVS 4851 milkyway_2020_8k.exr' }));
  console.log(`milky way: ${width}x${height}, top ${top}`);
}

async function moon() {
  const out = path.join(OUT, 'sky', 'moon.jpg');
  if (await get(`${NASA}/a004700/a004720/lroc_color_2k.jpg`, out)) console.log('moon: got'); else console.log('moon: there');
}

// ---- Poly Haven ----
async function textures() {
  await pool(Object.entries(TEXTURES), 6, async ([name, res]) => {
    const files = await json(`https://api.polyhaven.com/files/${name}`);
    const want = { color: files.Diffuse, normal: files.nor_gl, arm: files.arm };
    for (const [kind, f] of Object.entries(want)) {
      const e = f?.[res]?.jpg ?? f?.['2k']?.jpg;
      if (!e) { console.log(`texture ${name}: no ${kind}`); continue; }
      if (await get(e.url, path.join(OUT, 'tex', name, `${kind}.jpg`), e.size)) console.log(`texture ${name} ${kind} ${res}`);
    }
  });
}
async function models() {
  await pool(MODELS, 4, async (name) => {
    const files = await json(`https://api.polyhaven.com/files/${name}`);
    const g = files.gltf['1k'].gltf;
    const dir = path.join(OUT, 'models', name);
    let got = await get(g.url, path.join(dir, `${name}.gltf`), g.size);
    for (const [rel, e] of Object.entries(g.include)) got = (await get(e.url, path.join(dir, rel), e.size)) || got;
    if (got) console.log(`model ${name}`);
  });
}

const only = process.argv[2];
const steps = { stars, milkyway, moon, textures, models };
for (const [name, step] of Object.entries(steps)) if (!only || only === name) await step();
console.log('done');
