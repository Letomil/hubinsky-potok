// Návrh trasy chodníka po severnej (cestnej) terase nad potokom + odbočky k vode.
// node trail_route.mjs [odbocky_km=2.25,2.30,2.60] [variant=hrana|svah]
//   hrana – po hornej hrane brehu (úroveň cesty, 2–5 m nad vodou), takmer bez zemných prác
//   udolie – dnom údolia 1–3 m nad vodou na tej strane, kde je rovina, cez potok po lávkach
//   svah  – v svahu 1,5–3 m nad vodou, v poraste ďalej od cesty, treba zarezať lavicu do svahu
// Vstup: data/grid*.f32, data/koryto.geojson, data/stromy.geojson, data/raw/osm_cesty.json
// Výstup: data/chodnik_<variant>.geojson (S-JTSK; trasa + odbočky so staničením a výškou), štatistika do konzoly
//
// Hľadanie najlacnejšej cesty (Dijkstra) v mriežke 0,5 m. Cena bunky:
//   sklon terénu (nad 8 % rastie, nad 35 % takmer zakázané), výška nad dnom koryta (cieľ 2–5 m,
//   pod 1,5 m hrozí zaplavenie), budovy a cesty pre autá zakázané, kmeň veľkého stromu sa obchádza,
//   ďaleko od potoka (nad 22 m) sa trasa nemá túlať.
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import proj4 from "proj4";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const MODE = process.argv[3] || "hrana", SVAH = MODE === "svah", UD = MODE === "udolie";
const SPURS = (process.argv[2] || "2.25,2.30,2.60").split(",").map((v) => Math.round(Number(v) * 1000));
proj4.defs("EPSG:5514", "+proj=krovak +lat_0=49.5 +lon_0=24.83333333333333 +alpha=30.28813972222222 +k=0.9999 +x_0=0 +y_0=0 +ellps=bessel +towgs84=485.021,169.465,483.839,7.786342,4.397554,4.102655,0 +units=m +no_defs");
const meta = JSON.parse(fs.readFileSync(here("../data/grid.json")));
const { w: W, h: H, x0, y0, cell } = meta, N = W * H;
const L = (n) => new Float32Array(fs.readFileSync(here(`../data/grid_${n}.f32`)).buffer.slice(0));
const ground = L("ground"), build = L("build");
const id = (i, j) => j * W + i, ok = (i, j) => i >= 0 && j >= 0 && i < W && j < H;
const cx = (i) => x0 + (i + 0.5) * cell, cy = (j) => y0 + (j + 0.5) * cell;
const toIJ = (x, y) => [Math.floor((x - x0) / cell), Math.floor((y - y0) / cell)];
const gAt = (x, y) => { const [i, j] = toIJ(x, y); return ok(i, j) ? ground[id(i, j)] : NaN; };

const bed = JSON.parse(fs.readFileSync(here("../data/koryto.geojson"))).features[0].geometry.coordinates; // x,y,z,st
const trees = JSON.parse(fs.readFileSync(here("../data/stromy.geojson"))).features
  .filter((f) => f.properties.velky).map((f) => ({ x: f.geometry.coordinates[0], y: f.geometry.coordinates[1], h: f.properties.height_m }));
const roads = JSON.parse(fs.readFileSync(here("../data/raw/osm_cesty.json"))).elements
  .filter((e) => ["tertiary", "residential", "service"].includes(e.tags.highway))
  .map((e) => ({ type: e.tags.highway, pts: e.geometry.map(({ lon, lat }) => proj4("EPSG:4326", "EPSG:5514", [lon, lat])) }));

// --- najbližší bod koryta pre každú bunku (cez hrubú mriežku 2 m), so stranou (+ sever / − juh)
const near = new Int32Array(N).fill(-1), side = new Float32Array(N);
const segInfo = (x, y) => {
  let best = [Infinity, 0, 0];
  for (let k = 1; k < bed.length; k++) {
    const a = bed[k - 1], b = bed[k], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2));
    const d = Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
    if (d < best[0]) best = [d, t < 0.5 ? k - 1 : k, Math.sign(dx * (y - a[1]) - dy * (x - a[0]))];
  }
  return best;
};
// smer toku je na západ (km rastie), sever je vpravo od smeru toku (cross < 0), side > 0 = sever
const C = 4;
for (let j = 0; j < H; j += C) for (let i = 0; i < W; i += C) {
  const [d, k, s] = segInfo(cx(i + C / 2), cy(j + C / 2));
  for (let b = 0; b < C; b++) for (let a = 0; a < C; a++) if (ok(i + a, j + b)) { near[id(i + a, j + b)] = k; side[id(i + a, j + b)] = -s * d; }
}

// --- zakázané a drahé bunky
const block = new Uint8Array(N), extra = new Float32Array(N), road = new Uint8Array(N);
const stamp = (x, y, r, fn) => { const [i0, j0] = toIJ(x, y), R = Math.ceil(r / cell);
  for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) if (ok(i0 + a, j0 + b) && Math.hypot(a, b) * cell <= r) fn(id(i0 + a, j0 + b)); };
for (let k = 0; k < N; k++) if (build[k] > 0) block[k] = 1;
for (const r of roads) {
  const half = r.type === "tertiary" ? 4.5 : 3;
  for (let s = 1; s < r.pts.length; s++) {
    const [a, b] = [r.pts[s - 1], r.pts[s]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5);
    for (let t = 0; t <= n; t++) stamp(a[0] + (b[0] - a[0]) * t / n, a[1] + (b[1] - a[1]) * t / n, half, (k) => (block[k] = road[k] = 1));
  }
}
// vzdialenosť od cesty (BFS po bunkách), do 12 m od okraja cesty rastie cena: chodník má ísť porastom, nie popri ceste
const RD = Math.round(12 / cell), rdist = new Uint16Array(N).fill(65535), bq = [];
for (let k = 0; k < N; k++) if (road[k]) { rdist[k] = 0; bq.push(k); }
for (let q = 0; q < bq.length; q++) { const k = bq[q], i = k % W, j = (k - i) / W; if (rdist[k] >= RD) continue;
  for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const ii = i + a, jj = j + b; if (!ok(ii, jj)) continue; const nk = id(ii, jj);
    if (rdist[nk] > rdist[k] + 1) { rdist[nk] = rdist[k] + 1; bq.push(nk); } } }
for (let k = 0; k < N; k++) if (!road[k] && rdist[k] < RD) extra[k] += (RD - rdist[k]) * cell * 0.35;
for (const t of trees) stamp(t.x, t.y, 1.2, (k) => (extra[k] += 15)); // kmeň a koreňový náběh
const slopeAt = (i, j) => { // sklon na 2 m
  const g = (a, b) => ground[id(Math.max(0, Math.min(W - 1, a)), Math.max(0, Math.min(H - 1, b)))];
  return Math.hypot(g(i + 2, j) - g(i - 2, j), g(i, j + 2) - g(i, j - 2)) / (4 * cell);
};
const hab = (k, i, j) => ground[k] - bed[near[k]][2]; // výška nad dnom
const cost = (i, j, spur) => {
  const k = id(i, j); if (block[k] || near[k] < 0) return Infinity;
  const s = slopeAt(i, j), h = hab(k, i, j), d = side[k];
  if (!spur && !UD && (d < 2 || d > 32)) return Infinity; // len severná strana, nie v koryte
  if (UD && !spur && Math.abs(d) > 32) return Infinity;
  let c = 1 + extra[k];
  const sl = spur ? 0.25 : SVAH ? 0.2 : UD ? 0.1 : 0.08; // odbočka môže byť strmšia (schody)
  if (s > sl) c += (s - sl) * 60;
  if (s > (spur ? 0.9 : SVAH ? 0.6 : 0.35)) c += 200;
  if (!spur) {
    const top = SVAH || UD ? 3 : 5;
    if (UD && Math.abs(d) < 3) c += 30; // lávka: drahá, ale možná (výška nad vodou sa pri prechode neráta)
    if (UD && Math.abs(d) < 3) {} else if (h < (UD ? 1 : 1.5)) c += ((UD ? 1 : 1.5) - h) * 30; else if (h > top) c += (h - top) * (SVAH ? 4 : 2);
    if (d > 22) c += (d - 22) * 1.5;
  }
  return c;
};

// --- Dijkstra s binárnou haldou
function route(starts, isGoal, spur) {
  const dist = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1);
  const heap = []; const push = (k, d) => { heap.push([d, k]); let i = heap.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0;
    for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
      if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  for (const k of starts) { dist[k] = 0; push(k, 0); }
  while (heap.length) {
    const [d, k] = pop(); if (d > dist[k]) continue;
    if (isGoal(k)) { const path = []; for (let q = k; q >= 0; q = prev[q]) path.push(q); return path.reverse(); }
    const i = k % W, j = (k - i) / W;
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const ii = i + a, jj = j + b; if (!ok(ii, jj)) continue;
      const c = cost(ii, jj, spur); if (!isFinite(c)) continue;
      const nk = id(ii, jj), nd = d + c * Math.hypot(a, b) * cell;
      if (nd < dist[nk]) { dist[nk] = nd; prev[nk] = k; push(nk, nd); }
    }
  }
  return null;
}
// štart a cieľ: prístupné bunky na severnej strane pri začiatku a konci úseku
const cellsNear = (st, r) => { const p = bed.find((q) => q[3] >= st); const out = [];
  const [i0, j0] = toIJ(p[0], p[1]), R = Math.ceil(r / cell);
  for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) if (ok(i0 + a, j0 + b) && isFinite(cost(i0 + a, j0 + b, false))) out.push(id(i0 + a, j0 + b));
  return out; };
const startSt = bed[0][3] + 15, endSt = bed.at(-1)[3] - 15;
const goal = new Set(cellsNear(endSt, 14));
const path = route(cellsNear(startSt, 14), (k) => goal.has(k), false);
if (!path) throw new Error("Trasa sa nenašla");

// vyhladenie a zjednodušenie
let pts = path.map((k) => [cx(k % W), cy(Math.floor(k / W))]);
for (let pass = 0; pass < 4; pass++) pts = pts.map((p, n) => { const nb = pts.slice(Math.max(0, n - 4), n + 5);
  return [nb.reduce((s, q) => s + q[0], 0) / nb.length, nb.reduce((s, q) => s + q[1], 0) / nb.length]; });
const simp = [pts[0]]; for (const p of pts) if (Math.hypot(p[0] - simp.at(-1)[0], p[1] - simp.at(-1)[1]) >= 2) simp.push(p);
if (simp.at(-1) !== pts.at(-1)) simp.push(pts.at(-1));
const withProfile = (line) => { let s = 0; return line.map((p, n) => { if (n) s += Math.hypot(p[0] - line[n - 1][0], p[1] - line[n - 1][1]);
  return [+p[0].toFixed(2), +p[1].toFixed(2), +gAt(p[0], p[1]).toFixed(2), +s.toFixed(1)]; }); };
const trail = withProfile(simp);

// odbočky: z najbližšieho bodu trasy k danému km dolu k vode (bunky do 1 m od dna)
const spurs = [];
for (const st of SPURS) {
  const p = bed.reduce((a, q) => Math.abs(q[3] - st) < Math.abs(a[3] - st) ? q : a);
  const t = trail.reduce((a, q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < Math.hypot(a[0] - p[0], a[1] - p[1]) ? q : a);
  const water = new Set(); stamp(p[0], p[1], 1.5, (k) => water.add(k));
  const sp = route([id(...toIJ(t[0], t[1]))], (k) => water.has(k), true);
  if (!sp) { console.log(`odbočka ${st}: nenašla sa`); continue; }
  const line = withProfile(sp.map((k) => [cx(k % W), cy(Math.floor(k / W))]).filter((_, n, a) => n % 3 === 0 || n === a.length - 1));
  spurs.push({ st, line, drop: line[0][2] - line.at(-1)[2], len: line.at(-1)[3] });
}

// stromy pri trase (do 2 m od osi) – tie treba obísť, nie rúbať
const distLine = (x, y, line) => { let d = Infinity; for (let k = 1; k < line.length; k++) { const a = line[k - 1], b = line[k], dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))); d = Math.min(d, Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy)); } return d; };
const close = trees.filter((t) => distLine(t.x, t.y, trail) < 2);
// sklony úsekov po 10 m
const grades = []; for (let n = 0, m = 0; m < trail.length; m++) if (trail[m][3] - trail[n][3] >= 10 || m === trail.length - 1) {
  if (m > n) grades.push(Math.abs(trail[m][2] - trail[n][2]) / (trail[m][3] - trail[n][3])); n = m; }
grades.sort((a, b) => a - b);
let up = 0, down = 0; for (let n = 1; n < trail.length; n++) { const dz = trail[n][2] - trail[n - 1][2]; if (dz > 0) up += dz; else down -= dz; }

fs.writeFileSync(here(`../data/chodnik_${MODE}.geojson`), JSON.stringify({
  type: "FeatureCollection", crs: { type: "name", properties: { name: "EPSG:5514" } },
  features: [
    { type: "Feature", properties: { druh: "chodnik", variant: MODE, popis: "severný breh; súradnice x, y, z Bpv, vzdialenosť m", dlzka_m: trail.at(-1)[3] }, geometry: { type: "LineString", coordinates: trail } },
    ...spurs.map((s) => ({ type: "Feature", properties: { druh: "odbocka", km_potoka: s.st / 1000, dlzka_m: s.len, pokles_m: +s.drop.toFixed(1) }, geometry: { type: "LineString", coordinates: s.line } })),
  ],
}));
console.log(`chodník: ${trail.at(-1)[3].toFixed(0)} m, výška ${trail[0][2].toFixed(1)} → ${trail.at(-1)[2].toFixed(1)} m, stúpania spolu ${up.toFixed(1)} m, klesania ${down.toFixed(1)} m`);
console.log(`sklon na 10 m: medián ${(100 * grades[grades.length >> 1]).toFixed(1)} %, 90 % úsekov do ${(100 * grades[Math.floor(grades.length * 0.9)]).toFixed(1)} %, max ${(100 * grades.at(-1)).toFixed(1)} %`);
for (const s of spurs) console.log(`odbočka pri km ${(s.st / 1000).toFixed(2)}: ${s.len.toFixed(0)} m, pokles ${s.drop.toFixed(1)} m (${(100 * s.drop / s.len).toFixed(0)} %)`);
if (UD) { const sd = trail.map((p) => side[id(...toIJ(p[0], p[1]))]); const br = [];
  let last = 0; for (let n = 0; n < sd.length; n++) { if (Math.abs(sd[n]) < 3) continue; const sg = Math.sign(sd[n]); if (last && sg !== last) br.push(trail[n][3]); last = sg; }
  let wet = 0; for (let n = 1; n < sd.length; n++) if (Math.abs(sd[n]) < 3) wet += trail[n][3] - trail[n - 1][3];
  console.log(`po koryte alebo tesne pri vode (do 3 m): ${wet.toFixed(0)} m`);
  console.log(`lávky cez potok: ${br.length} (pri ${br.map((v) => v.toFixed(0) + " m").join(", ")} trasy)`); }
console.log(`veľké stromy do 2 m od osi trasy: ${close.length} (obísť, nie rúbať)`);
