// Stromy a podrast v páse pozdĺž potoka z mriežok lls_grid.mjs.
// node trees_under.mjs [pas_m=60] [min_strom_m=8]
// Výstup: data/stromy.geojson (vrcholy stromov v S-JTSK: výška, koruna, terén),
//         data/koryto.geojson (dno koryta podľa terénu, staničenie od 2,0 km),
//         data/preview/podrast.png, štatistika do konzoly
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const BAND = Number(process.argv[2] || 60), MINT = Number(process.argv[3] || 8);
const meta = JSON.parse(fs.readFileSync(here("../data/grid.json")));
const { w: W, h: H, x0, y0, cell } = meta;
const L = (n) => new Float32Array(fs.readFileSync(here(`../data/grid_${n}.f32`)).buffer.slice(0));
const ground = L("ground"), chm = L("chm"), under = L("under"), build = L("build");
const id = (i, j) => j * W + i, ok = (i, j) => i >= 0 && j >= 0 && i < W && j < H;
const gAt = (x, y) => { const i = Math.floor((x - x0) / cell), j = Math.floor((y - y0) / cell); return ok(i, j) ? ground[id(i, j)] : NaN; };

// --- dno koryta: línia z OSM zahustená na 2 m, na kolmici ±20 m hľadáme najnižší terén, potom vyhladenie
const osm = JSON.parse(fs.readFileSync(here("../data/usek_2-2,8.geojson"))).features[0].geometry.coordinates;
const dense = [];
for (let k = 1; k < osm.length; k++) {
  const [a, b] = [osm[k - 1], osm[k]], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2));
  for (let t = 0; t < n; t++) dense.push([a[0] + (b[0] - a[0]) * t / n, a[1] + (b[1] - a[1]) * t / n]);
}
dense.push(osm.at(-1));
let bed = dense.map((p, k) => {
  const q = dense[Math.min(k + 3, dense.length - 1)], r = dense[Math.max(k - 3, 0)];
  const tx = q[0] - r[0], ty = q[1] - r[1], l = Math.hypot(tx, ty), nx = -ty / l, ny = tx / l;
  let best = [p[0], p[1], gAt(...p)];
  for (let s = -20; s <= 20; s += 0.5) {
    const x = p[0] + nx * s, y = p[1] + ny * s, z = gAt(x, y);
    if (z < best[2] - 0.05 * Math.abs(s) / 20) best = [x, y, z]; // mierne zvýhodniť blízkosť k OSM
  }
  return best;
});
for (let pass = 0; pass < 3; pass++) bed = bed.map((p, k) => {
  const nb = bed.slice(Math.max(0, k - 3), k + 4);
  return [nb.reduce((s, q) => s + q[0], 0) / nb.length, nb.reduce((s, q) => s + q[1], 0) / nb.length, p[2]];
});
let ch = 0;
const bedOut = bed.map((p, k) => { if (k) ch += Math.hypot(p[0] - bed[k - 1][0], p[1] - bed[k - 1][1]); return [+p[0].toFixed(2), +p[1].toFixed(2), +gAt(p[0], p[1]).toFixed(2), Math.round(2000 + ch)]; });

// vzdialenosť bunky od koryta (hrubo, cez mriežku 2 m)
const distTo = (x, y) => { let d = Infinity; for (let k = 0; k < bed.length; k += 2) d = Math.min(d, Math.hypot(bed[k][0] - x, bed[k][1] - y)); return d; };
const inBand = new Uint8Array(W * H);
for (let j = 0; j < H; j += 4) for (let i = 0; i < W; i += 4) {
  const d = distTo(x0 + (i + 2) * cell, y0 + (j + 2) * cell);
  if (d <= BAND) for (let b = 0; b < 4; b++) for (let a = 0; a < 4; a++) if (ok(i + a, j + b)) inBand[id(i + a, j + b)] = 1;
}

// --- stromy: vyhladený CHM, lokálne maximá, koruny rastom oblasti (ako v projekte pozemku)
const sm = new Float32Array(W * H);
for (let j = 1; j < H - 1; j++) for (let i = 1; i < W - 1; i++) {
  let s = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) s += chm[id(i + a, j + b)]; sm[id(i, j)] = s / 9;
}
const tops = [];
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
  const h = sm[id(i, j)]; if (h < 4 || !inBand[id(i, j)] || build[id(i, j)]) continue;
  const r = Math.round(Math.max(2.5, Math.min(6, h * 0.25)) / cell);
  let max = true;
  for (let b = -r; b <= r && max; b++) for (let a = -r; a <= r; a++)
    if ((a || b) && a * a + b * b <= r * r && ok(i + a, j + b) && sm[id(i + a, j + b)] > h) { max = false; break; }
  if (max) tops.push({ i, j, h: chm[id(i, j)] || h });
}
const owner = new Int32Array(W * H).fill(-1);
const queue = tops.map((t, n) => { owner[id(t.i, t.j)] = n; return [t.i, t.j, n]; });
for (let q = 0; q < queue.length; q++) {
  const [i, j, n] = queue[q];
  for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const ii = i + a, jj = j + b; if (!ok(ii, jj)) continue;
    const k = id(ii, jj);
    if (owner[k] >= 0 || sm[k] < Math.max(2, 0.45 * tops[n].h)) continue;
    if (Math.hypot(ii - tops[n].i, jj - tops[n].j) * cell > 9) continue;
    owner[k] = n; queue.push([ii, jj, n]);
  }
}
const area = new Array(tops.length).fill(0);
for (const o of owner) if (o >= 0) area[o]++;
const trees = tops.map((t, n) => {
  const x = x0 + (t.i + 0.5) * cell, y = y0 + (t.j + 0.5) * cell;
  return { x, y, h: t.h, crown: 2 * Math.sqrt(area[n] * cell * cell / Math.PI), g: ground[id(t.i, t.j)], d: distTo(x, y) };
});
fs.writeFileSync(here("../data/stromy.geojson"), JSON.stringify({
  type: "FeatureCollection", crs: { type: "name", properties: { name: "EPSG:5514" } },
  features: trees.map((t) => ({ type: "Feature", geometry: { type: "Point", coordinates: [+t.x.toFixed(2), +t.y.toFixed(2)] },
    properties: { height_m: +t.h.toFixed(1), crown_m: +t.crown.toFixed(1), ground_bpv: +t.g.toFixed(2), od_potoka_m: +t.d.toFixed(1), velky: t.h >= MINT } })),
}));
fs.writeFileSync(here("../data/koryto.geojson"), JSON.stringify({
  type: "FeatureCollection", crs: { type: "name", properties: { name: "EPSG:5514" } },
  features: [{ type: "Feature", properties: { popis: "dno koryta z DMR (x, y, z Bpv, staničenie m)" }, geometry: { type: "LineString", coordinates: bedOut } }],
}));

// --- štatistika pásu: podiel plochy s hustým podrastom
let cells = 0, dense2 = 0, some = 0;
for (let k = 0; k < W * H; k++) if (inBand[k] && !build[k]) { cells++; if (under[k] >= 2) some++; if (under[k] >= 6) dense2++; }
const big = trees.filter((t) => t.h >= MINT), small = trees.filter((t) => t.h < MINT);
const hs = big.map((t) => t.h).sort((a, b) => a - b);
console.log(`koryto: ${bedOut.length} bodov, dĺžka ${ch.toFixed(0)} m, spád ${(bedOut[0][2] - bedOut.at(-1)[2]).toFixed(1)} m`);
console.log(`pás ±${BAND} m: ${(cells * cell * cell / 1e4).toFixed(2)} ha; podrast aspoň riedky ${(100 * some / cells).toFixed(0)} %, hustý ${(100 * dense2 / cells).toFixed(0)} %`);
console.log(`stromy ≥${MINT} m: ${big.length} (výška medián ${hs[hs.length >> 1]?.toFixed(1)}, max ${hs.at(-1)?.toFixed(1)} m); menšie 4–${MINT} m: ${small.length}`);
console.log(`v páse ±25 m od koryta: veľké ${big.filter((t) => t.d <= 25).length}, menšie ${small.filter((t) => t.d <= 25).length}`);

// --- náhľad: hustota podrastu + obrysy korún
const shade = (i, j) => {
  const g = (a, b) => ground[id(Math.max(0, Math.min(W - 1, a)), Math.max(0, Math.min(H - 1, b)))];
  const dx = (g(i + 1, j) - g(i - 1, j)) / (2 * cell) * 2, dy = (g(i, j + 1) - g(i, j - 1)) / (2 * cell) * 2;
  return Math.max(0, (dx * 0.5 - dy * 0.5 + Math.SQRT1_2) / Math.hypot(dx, dy, 1));
};
const buf = Buffer.alloc(W * H * 3);
for (let r = 0; r < H; r++) for (let i = 0; i < W; i++) {
  const j = H - 1 - r, k = id(i, j), s = 0.4 + 0.6 * shade(i, j);
  let u = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (ok(i + a, j + b)) u += under[id(i + a, j + b)];
  const t = Math.min(1, u / 30) * (inBand[k] ? 1 : 0.35);
  let c = [205 * s, 205 * s, 195 * s];
  if (build[k]) c = [150, 150, 160];
  else if (t > 0.05) c = c.map((v, n) => v * (1 - t * 0.9) + [235, 110, 20][n] * t * 0.9);
  const o = (r * W + i) * 3; buf[o] = c[0]; buf[o + 1] = c[1]; buf[o + 2] = c[2];
}
const P = (x, y) => [((x - x0) / cell).toFixed(1), (H - (y - y0) / cell).toFixed(1)];
const txt = (x, y, s, t) => `<text x="${x}" y="${y}" font-size="${s}" font-family="Arial" font-weight="bold" fill="#fff" stroke="#000" stroke-width="4" paint-order="stroke">${t}</text>`;
let svg = `<polyline points="${bed.map((p) => P(p[0], p[1]).join(",")).join(" ")}" fill="none" stroke="#1e88e5" stroke-width="4"/>`;
for (const t of trees) {
  const [cx, cy] = P(t.x, t.y);
  svg += t.h >= MINT ? `<circle cx="${cx}" cy="${cy}" r="${(t.crown / 2 / cell).toFixed(1)}" fill="none" stroke="#0b6b2a" stroke-width="2.5"/><circle cx="${cx}" cy="${cy}" r="2.5" fill="#0b6b2a"/>`
    : `<circle cx="${cx}" cy="${cy}" r="2.5" fill="#7cb342"/>`;
}
for (let m = 2000; m <= bedOut.at(-1)[3]; m += 100) { const p = bedOut.reduce((a, q) => Math.abs(q[3] - m) < Math.abs(a[3] - m) ? q : a); const [cx, cy] = P(p[0], p[1]); svg += `<circle cx="${cx}" cy="${cy}" r="6" fill="#fff" stroke="#1e88e5" stroke-width="3"/>` + txt(+cx + 8, +cy - 8, 18, (m / 1000).toFixed(1).replace(".", ",")); }
const leg = [["#eb6e14", "podrast a nálety 0,5–4 m (hustota)"], ["#0b6b2a", `strom ${MINT} m a vyšší, obrys koruny`], ["#7cb342", `menší strom 4–${MINT} m`], ["#1e88e5", "dno koryta podľa terénu, km"]];
svg += txt(14, 34, 26, `Podrast pod korunami, pás ±${BAND} m od potoka`) + leg.map((l, n) => `<rect x="14" y="${H - 34 - n * 28}" width="18" height="18" fill="${l[0]}" stroke="#000"/>` + txt(40, H - 19 - n * 28, 18, l[1])).join("") + txt(W - 330, H - 14, 15, "LLS © ÚGKK SR (CC BY 4.0), sken 3/2023");
await sharp(buf, { raw: { width: W, height: H, channels: 3 } })
  .composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${svg}</svg>`) }])
  .png().toFile(here("../data/preview/podrast.png"));
