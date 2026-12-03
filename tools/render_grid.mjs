// Náhľady z mriežok lls_grid.mjs: tieňovaný reliéf a mapa porastu, s líniou potoka.
// node render_grid.mjs → data/preview/relief.png, data/preview/porast.png
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const meta = JSON.parse(fs.readFileSync(here("../data/grid.json")));
const { w: W, h: H, x0, y0, cell } = meta;
const L = (name) => new Float32Array(fs.readFileSync(here(`../data/grid_${name}.f32`)).buffer.slice(0));
const ground = L("ground"), chm = L("chm"), under = L("under"), canopy = L("canopy"), build = L("build");
const at = (a, i, j) => a[Math.max(0, Math.min(H - 1, j)) * W + Math.max(0, Math.min(W - 1, i))];

// obrázok: riadok 0 = sever
const px = (fn) => {
  const buf = Buffer.alloc(W * H * 3);
  for (let r = 0; r < H; r++) for (let i = 0; i < W; i++) {
    const [R, G, B] = fn(i, H - 1 - r), o = (r * W + i) * 3;
    buf[o] = R; buf[o + 1] = G; buf[o + 2] = B;
  }
  return buf;
};
// tieňovanie (svetlo zo SZ, 45°), prevýšenie 2×
const shade = (i, j) => {
  const dx = (at(ground, i + 1, j) - at(ground, i - 1, j)) / (2 * cell) * 2;
  const dy = (at(ground, i, j + 1) - at(ground, i, j - 1)) / (2 * cell) * 2;
  const nx = -dx, ny = -dy, nz = 1, l = Math.hypot(nx, ny, nz);
  const lx = -0.5, ly = 0.5, lz = Math.SQRT1_2;
  return Math.max(0, (nx * lx + ny * ly + nz * lz) / l);
};
let zmin = Infinity, zmax = -Infinity;
for (const v of ground) { zmin = Math.min(zmin, v); zmax = Math.max(zmax, v); }
const hyps = (z) => { const t = (z - zmin) / (zmax - zmin); return [90 + 120 * t, 150 + 60 * t, 110 + 40 * (1 - t)]; };

const usek = JSON.parse(fs.readFileSync(here("../data/usek_2-2,8.geojson"))).features[0].geometry.coordinates;
const P = ([x, y]) => `${((x - x0) / cell).toFixed(1)},${(H - (y - y0) / cell).toFixed(1)}`;
const txt = (x, y, s, t) => `<text x="${x}" y="${y}" font-size="${s}" font-family="Arial" font-weight="bold" fill="#fff" stroke="#000" stroke-width="4" paint-order="stroke">${t}</text>`;
const overlay = (title, legend) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">` +
  `<polyline points="${usek.map(P).join(" ")}" fill="none" stroke="#29b6f6" stroke-width="3" stroke-dasharray="10 6" opacity="0.9"/>` +
  txt(14, 34, 26, title) + legend.map((l, n) => `<rect x="14" y="${H - 34 - n * 28}" width="18" height="18" fill="${l[0]}" stroke="#000"/>` + txt(40, H - 19 - n * 28, 18, l[1])).join("") +
  txt(W - 330, H - 14, 15, "LLS © ÚGKK SR (CC BY 4.0), sken 3/2023") + `</svg>`);

const save = (buf, file, title, legend) => sharp(buf, { raw: { width: W, height: H, channels: 3 } })
  .composite([{ input: overlay(title, legend) }]).png().toFile(here(`../data/preview/${file}`));

await save(px((i, j) => { const s = 0.35 + 0.65 * shade(i, j); return hyps(at(ground, i, j)).map((c) => Math.round(c * s)); }),
  "relief.png", `Terén (DMR z LLS), ${zmin.toFixed(0)}–${zmax.toFixed(0)} m n. m., prevýšenie 2×`,
  [["#5a96ae", "nižšie"], ["#d2d29b", "vyššie"], ["#29b6f6", "potok podľa OSM"]]);

// porast: koruny (výška) zelenou, podrast oranžovou, budovy sivou, na tieňovanom teréne
await save(px((i, j) => {
  const k = j * W + i, s = 0.45 + 0.55 * shade(i, j), base = [200 * s, 200 * s, 190 * s];
  if (build[k] > 0) return [150, 150, 160];
  // susedné bunky 3×3 pre plynulejší obraz
  let u = 0, c = 0, h = 0;
  for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { u += at(under, i + a, j + b); c += at(canopy, i + a, j + b); h = Math.max(h, at(chm, i + a, j + b)); }
  const tu = Math.min(1, u / 18), tc = h >= 8 ? Math.min(1, c / 8) : 0;
  let col = base;
  if (tu > 0) col = col.map((v, n) => v * (1 - tu * 0.85) + [240, 130, 30][n] * tu * 0.85);
  if (tc > 0) { const g = Math.min(1, (h - 8) / 17); col = col.map((v, n) => v * (1 - tc * 0.8) + [[90, 200, 60], [10, 90, 30]][0][n] * (1 - g) * tc * 0.8 + [10, 90, 30][n] * g * tc * 0.8); }
  return col.map(Math.round);
}), "porast.png", "Porast: veľké stromy (nad 8 m) a podrast (0,5–4 m)",
  [["#f0821e", "podrast a nálety 0,5–4 m"], ["#5ac83c", "strom 8 m"], ["#0a5a1e", "strom 25 m a viac"], ["#9696a0", "budova"]]);
console.log("ok", W, H);
