// Mračno bodov LLS → mriežky 0,5 m: terén, výška porastu (CHM), hustota podrastu a korún.
// node lls_grid.mjs [priecinok_laz=../data/raw/lls]
// Výstup: data/grid.json (popis) + data/grid_<vrstva>.f32 (Float32, riadky od juhu na sever, stĺpce od západu)
//   ground  – terén Bpv (m), prázdne bunky doplnené zo susedov
//   chm     – najvyšší bod vegetácie nad terénom (m)
//   under   – počet bodov vegetácie 0,5–4 m nad terénom (podrast, nálety)
//   canopy  – počet bodov vegetácie nad 4 m (koruny stromov)
//   build   – počet bodov budov (trieda 6)
// Sken je z 12. 3. 2023, teda bez lístia: podrast je vidieť dobre, koruny sú riedke.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLazPerf } from "laz-perf";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const dir = process.argv[2] || here("../data/raw/lls");
const CELL = 0.5, UNDER = [0.5, 4];

const Laz = await createLazPerf();
const files = fs.readdirSync(dir).filter((n) => n.endsWith(".laz"));
// rozsah z hlavičiek
let X0 = Infinity, Y0 = Infinity, X1 = -Infinity, Y1 = -Infinity, total = 0;
for (const f of files) {
  const b = fs.readFileSync(path.join(dir, f));
  X1 = Math.max(X1, b.readDoubleLE(179)); X0 = Math.min(X0, b.readDoubleLE(187));
  Y1 = Math.max(Y1, b.readDoubleLE(195)); Y0 = Math.min(Y0, b.readDoubleLE(203));
  total += b.readUInt32LE(107) || Number(b.readBigUInt64LE(247));
}
X0 = Math.floor(X0); Y0 = Math.floor(Y0);
const W = Math.ceil((X1 - X0) / CELL), H = Math.ceil((Y1 - Y0) / CELL), N = W * H;
const cellOf = (x, y) => Math.min(H - 1, Math.floor((y - Y0) / CELL)) * W + Math.min(W - 1, Math.floor((x - X0) / CELL));

// body do pamäte: bunka, z, trieda
const pc = new Int32Array(total), pz = new Float32Array(total), pk = new Uint8Array(total);
let n = 0;
const classes = {};
for (const f of files) {
  const file = new Uint8Array(fs.readFileSync(path.join(dir, f)));
  const dv = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const sc = [dv.getFloat64(131, true), dv.getFloat64(139, true), dv.getFloat64(147, true)];
  const of = [dv.getFloat64(155, true), dv.getFloat64(163, true), dv.getFloat64(171, true)];
  const ptr = Laz._malloc(file.byteLength); Laz.HEAPU8.set(file, ptr);
  const lz = new Laz.LASZip(); lz.open(ptr, file.byteLength);
  const fmt = lz.getPointFormat(), len = lz.getPointLength(), cnt = lz.getCount(), pp = Laz._malloc(len);
  for (let i = 0; i < cnt; i++) {
    lz.getPoint(pp);
    const p = new DataView(Laz.HEAPU8.buffer, pp, len);
    const cls = fmt >= 6 ? p.getUint8(16) : p.getUint8(15) & 31;
    if (cls === 7 || cls === 18) continue; // šum
    pc[n] = cellOf(p.getInt32(0, true) * sc[0] + of[0], p.getInt32(4, true) * sc[1] + of[1]);
    pz[n] = p.getInt32(8, true) * sc[2] + of[2]; pk[n] = cls; n++;
    classes[cls] = (classes[cls] || 0) + 1;
  }
  Laz._free(pp); lz.delete(); Laz._free(ptr);
  console.log(`${f}: ${cnt} bodov`);
}

// terén: priemer bodov triedy 2 v bunke, prázdne bunky dopĺňa šírenie zo susedov
const gs = new Float64Array(N), gn = new Uint16Array(N);
for (let i = 0; i < n; i++) if (pk[i] === 2) { gs[pc[i]] += pz[i]; gn[pc[i]]++; }
let ground = new Float32Array(N).fill(NaN);
for (let k = 0; k < N; k++) if (gn[k]) ground[k] = gs[k] / gn[k];
for (let pass = 0, empty = 1; empty && pass < 500; pass++) {
  const next = ground.slice(); empty = 0;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i; if (!isNaN(ground[k])) continue;
    let s = 0, c = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= W || jj >= H) continue;
      const v = ground[jj * W + ii]; if (!isNaN(v)) { s += v; c++; }
    }
    if (c) next[k] = s / c; else empty++;
  }
  ground = next;
}

const chm = new Float32Array(N), under = new Float32Array(N), canopy = new Float32Array(N), build = new Float32Array(N);
for (let i = 0; i < n; i++) {
  const k = pc[i], c = pk[i];
  if (c === 6) { build[k]++; continue; }
  if (c < 3 || c > 5) continue;
  const h = pz[i] - ground[k];
  if (h > chm[k]) chm[k] = h;
  if (h >= UNDER[0] && h < UNDER[1]) under[k]++; else if (h >= UNDER[1]) canopy[k]++;
}

const out = here("../data");
for (const [name, arr] of Object.entries({ ground, chm, under, canopy, build }))
  fs.writeFileSync(path.join(out, `grid_${name}.f32`), Buffer.from(arr.buffer));
fs.writeFileSync(path.join(out, "grid.json"), JSON.stringify({
  source: "Mračno bodov 2.0 LLS, ÚGKK SR (CC BY 4.0), sken 12. 3. 2023, S-JTSK (JTSK03) + Bpv",
  crs: "EPSG:5514", x0: X0, y0: Y0, cell: CELL, w: W, h: H, order: "riadky od juhu (y0) na sever, stĺpce od západu (x0)",
  layers: ["ground", "chm", "under", "canopy", "build"], under_m: UNDER, points: n, classes,
}, null, 1));
console.log(`mriežka ${W}×${H} po ${CELL} m, bodov ${n}, triedy`, classes);
