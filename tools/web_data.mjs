// Dáta pre prehliadačku terénu (mapa/): vrstvy ako PNG, stromy, koryto, stupne v koryte a mriežka na dotazy.
// node web_data.mjs → mapa/data/
//   meta.json       rozsah mriežky, rohy v WGS84, legendy
//   grid.bin        terén u16 (cm nad 150 m), porast u8 (0,2 m), podrast u8 (počet bodov), budova u8 – riadky od juhu
//   relief.png, nad_vodou.png, sklon.png, porast.png, podrast.png  – vrstvy 0,5 m/px, sever hore
//   stromy.geojson, koryto.geojson, stupne.geojson, cesty.geojson   – WGS84
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import proj4 from "proj4";
import sharp from "sharp";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const OUT = here("../mapa/data/");
fs.mkdirSync(OUT, { recursive: true });
proj4.defs("EPSG:5514", "+proj=krovak +lat_0=49.5 +lon_0=24.83333333333333 +alpha=30.28813972222222 +k=0.9999 +x_0=0 +y_0=0 +ellps=bessel +towgs84=485.021,169.465,483.839,7.786342,4.397554,4.102655,0 +units=m +no_defs");
const toW = (x, y) => proj4("EPSG:5514", "EPSG:4326", [x, y]).map((v) => +v.toFixed(7));
const fromW = (lon, lat) => proj4("EPSG:4326", "EPSG:5514", [lon, lat]);

const meta = JSON.parse(fs.readFileSync(here("../data/grid.json")));
const { w: W, h: H, x0, y0, cell } = meta, N = W * H;
const L = (n) => new Float32Array(fs.readFileSync(here(`../data/grid_${n}.f32`)).buffer.slice(0));
const ground = L("ground"), chm = L("chm"), under = L("under"), build = L("build");
const id = (i, j) => j * W + i, cl = (i, j) => id(Math.max(0, Math.min(W - 1, i)), Math.max(0, Math.min(H - 1, j)));
const bed = JSON.parse(fs.readFileSync(here("../data/koryto.geojson"))).features[0].geometry.coordinates;

// --- výška nad dnom koryta (najbližší bod dna), do 70 m od potoka
const hand = new Float32Array(N).fill(NaN), C = 2;
for (let j = 0; j < H; j += C) for (let i = 0; i < W; i += C) {
  const x = x0 + (i + 1) * cell, y = y0 + (j + 1) * cell;
  let best = Infinity, bz = 0;
  for (const p of bed) { const d = (p[0] - x) ** 2 + (p[1] - y) ** 2; if (d < best) { best = d; bz = p[2]; } }
  if (best > 70 * 70) continue;
  for (let b = 0; b < C; b++) for (let a = 0; a < C; a++) if (i + a < W && j + b < H) hand[id(i + a, j + b)] = ground[id(i + a, j + b)] - bz;
}
// --- sklon na 1 m
const slope = new Float32Array(N);
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++)
  slope[id(i, j)] = Math.hypot(ground[cl(i + 1, j)] - ground[cl(i - 1, j)], ground[cl(i, j + 1)] - ground[cl(i, j - 1)]) / (2 * cell);

// --- obrázky (riadok 0 = sever)
const png = async (name, fn) => {
  const buf = Buffer.alloc(N * 4);
  for (let r = 0; r < H; r++) for (let i = 0; i < W; i++) { const c = fn(id(i, H - 1 - r), i, H - 1 - r), o = (r * W + i) * 4; buf[o] = c[0]; buf[o + 1] = c[1]; buf[o + 2] = c[2]; buf[o + 3] = c[3]; }
  await sharp(buf, { raw: { width: W, height: H, channels: 4 } }).png({ compressionLevel: 9 }).toFile(OUT + name);
};
const ramp = (stops, v) => { // stops: [[hodnota, [r,g,b,a]], ...]
  if (v <= stops[0][0]) return stops[0][1];
  for (let n = 1; n < stops.length; n++) if (v <= stops[n][0]) { const [a, ca] = stops[n - 1], [b, cb] = stops[n], t = (v - a) / (b - a); return ca.map((c, k) => Math.round(c + (cb[k] - c) * t)); }
  return stops.at(-1)[1];
};
const classes = (cls, v) => { for (const [lim, c] of cls) if (v < lim) return c; return cls.at(-1)[1]; };

// tieňovaný reliéf: svetlo z viacerých smerov, prevýšenie 1,5×
await png("relief.png", (k, i, j) => {
  const dx = (ground[cl(i + 1, j)] - ground[cl(i - 1, j)]) / (2 * cell) * 1.5, dy = (ground[cl(i, j + 1)] - ground[cl(i, j - 1)]) / (2 * cell) * 1.5;
  const n = Math.hypot(dx, dy, 1); let s = 0;
  for (const [az, wgt] of [[315, 0.5], [270, 0.2], [0, 0.2], [225, 0.1]]) { const a = az * Math.PI / 180, lx = Math.sin(a) * 0.7, ly = Math.cos(a) * 0.7;
    s += wgt * Math.max(0, (-dx * lx - dy * ly + 0.714) / n); }
  const v = Math.round(40 + 215 * Math.min(1, s / 0.75)); return [v, v, v, 255];
});
const HAND = [[0.5, [13, 71, 161, 210]], [1, [30, 136, 229, 200]], [2, [77, 208, 225, 190]], [3, [129, 199, 132, 180]], [5, [255, 235, 59, 170]], [8, [255, 152, 0, 160]], [Infinity, [121, 85, 72, 110]]];
await png("nad_vodou.png", (k) => isNaN(hand[k]) ? [0, 0, 0, 0] : classes(HAND, hand[k]));
const SLOPE = [[0.06, [76, 175, 80, 150]], [0.0833, [205, 220, 57, 170]], [0.12, [255, 193, 7, 180]], [0.25, [255, 87, 34, 190]], [0.5, [198, 40, 40, 200]], [Infinity, [74, 20, 140, 210]]];
await png("sklon.png", (k) => build[k] > 0 ? [120, 120, 130, 200] : classes(SLOPE, slope[k]));
await png("porast.png", (k) => chm[k] < 2 ? [0, 0, 0, 0] : ramp([[2, [200, 230, 120, 120]], [8, [100, 190, 70, 170]], [16, [30, 130, 50, 200]], [28, [5, 70, 30, 220]]], chm[k]));
await png("podrast.png", (k, i, j) => {
  let u = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) u += under[cl(i + a, j + b)];
  return u < 3 ? [0, 0, 0, 0] : ramp([[3, [255, 183, 77, 90]], [15, [245, 124, 0, 180]], [40, [191, 54, 12, 230]]], u);
});

// --- mriežka na dotazy
const bin = Buffer.alloc(N * 5);
for (let k = 0; k < N; k++) {
  bin.writeUInt16LE(Math.max(0, Math.min(65535, Math.round((ground[k] - 150) * 100))), 2 * k);
  bin[2 * N + k] = Math.min(255, Math.round(chm[k] / 0.2));
  bin[3 * N + k] = Math.min(255, under[k]);
  bin[4 * N + k] = build[k] > 0 ? 1 : 0;
}
fs.writeFileSync(OUT + "grid.bin", bin);

// --- vektory
const fc = (features) => ({ type: "FeatureCollection", features });
const trees = JSON.parse(fs.readFileSync(here("../data/stromy.geojson"))).features;
fs.writeFileSync(OUT + "stromy.geojson", JSON.stringify(fc(trees.map((f) => ({ type: "Feature",
  geometry: { type: "Point", coordinates: toW(...f.geometry.coordinates) },
  properties: { h: f.properties.height_m, r: +(f.properties.crown_m / 2).toFixed(1), z: f.properties.ground_bpv, d: f.properties.od_potoka_m } })))));
fs.writeFileSync(OUT + "koryto.geojson", JSON.stringify(fc([
  { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: bed.map((p) => toW(p[0], p[1])) } },
  ...bed.filter((p, n) => n === 0 || Math.floor(p[3] / 50) !== Math.floor(bed[n - 1][3] / 50))
    .map((p) => ({ type: "Feature", properties: { km: (Math.round(p[3] / 50) * 50 / 1000).toFixed(2).replace(".", ",") }, geometry: { type: "Point", coordinates: toW(p[0], p[1]) } })),
])));
// stupne v koryte: pokles dna aspoň 0,7 m na 8 m (hate, prahy, priepusty) – kandidáti na overenie v teréne
const steps = [];
for (let n = 0; n < bed.length; n++) {
  const m = bed.findIndex((q) => q[3] >= bed[n][3] + 8); if (m < 0) break;
  const drop = bed[n][2] - bed[m][2];
  if (drop >= 0.7 && !steps.some((s) => Math.abs(s.st - bed[n][3]) < 15)) {
    const k = Math.round((n + m) / 2); steps.push({ st: bed[k][3], drop, p: bed[k] });
  } else if (drop >= 0.7) { const s = steps.at(-1); if (drop > s.drop) { s.drop = drop; } }
}
fs.writeFileSync(OUT + "stupne.geojson", JSON.stringify(fc(steps.map((s) => ({ type: "Feature",
  geometry: { type: "Point", coordinates: toW(s.p[0], s.p[1]) },
  properties: { km: (s.st / 1000).toFixed(3).replace(".", ","), pokles: +s.drop.toFixed(1), txt: `stupeň ${s.drop.toFixed(1).replace(".", ",")} m` } })))));
const roads = JSON.parse(fs.readFileSync(here("../data/raw/osm_cesty.json"))).elements;
fs.writeFileSync(OUT + "cesty.geojson", JSON.stringify(fc(roads.map((e) => ({ type: "Feature",
  properties: { typ: e.tags.highway, nazov: e.tags.name || "" },
  geometry: { type: "LineString", coordinates: e.geometry.map(({ lon, lat }) => [+lon.toFixed(7), +lat.toFixed(7)]) } })))));

const X1 = x0 + W * cell, Y1 = y0 + H * cell;
fs.writeFileSync(OUT + "meta.json", JSON.stringify({
  source: meta.source, crs: "EPSG:5514", x0, y0, cell, w: W, h: H,
  corners: [toW(x0, Y1), toW(X1, Y1), toW(X1, y0), toW(x0, y0)], // SZ, SV, JV, JZ
  center: toW(x0 + W * cell / 2, y0 + H * cell / 2),
  bed: bed.map((p) => [+(p[0] - x0).toFixed(2), +(p[1] - y0).toFixed(2), p[2], p[3]]), // lokálne x, y od rohu mriežky
  legend: {
    nad_vodou: HAND.map(([l, c], n) => [n ? HAND[n - 1][0] : 0, l, c]),
    sklon: SLOPE.map(([l, c], n) => [n ? SLOPE[n - 1][0] : 0, l, c]),
  },
}));
console.log(`vrstvy ${W}×${H}, stromov ${trees.length}, stupňov v koryte ${steps.length}:`, steps.map((s) => `${(s.st / 1000).toFixed(3)} km −${s.drop.toFixed(1)} m`).join(", "));
