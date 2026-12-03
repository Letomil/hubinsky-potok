// Mapa trasy na ortofote + výškový profil.
// node trail_map.mjs [variant=hrana] → data/preview/chodnik_<variant>.png
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const meta = JSON.parse(fs.readFileSync(here("../data/grid.json")));
const { w: W, h: H, x0, y0, cell } = meta;
const MODE = process.argv[2] || "hrana";
const ch = JSON.parse(fs.readFileSync(here(`../data/chodnik_${MODE}.geojson`))).features;
const trail = ch.find((f) => f.properties.druh === "chodnik").geometry.coordinates;
const spurs = ch.filter((f) => f.properties.druh === "odbocka");
const bed = JSON.parse(fs.readFileSync(here("../data/koryto.geojson"))).features[0].geometry.coordinates;
const trees = JSON.parse(fs.readFileSync(here("../data/stromy.geojson"))).features;
const spots = fs.existsSync(here("../data/miesta.geojson")) ? JSON.parse(fs.readFileSync(here("../data/miesta.geojson"))).features : [];

// výrez okolo trasy
const xs = trail.map((p) => p[0]), ys = trail.map((p) => p[1]), M = 35;
const X0 = Math.min(...xs) - M, X1 = Math.max(...xs) + M, Y0 = Math.min(...ys) - M, Y1 = Math.max(...ys) + M;
const PX = 2.2, MW = Math.round((X1 - X0) * PX), MH = Math.round((Y1 - Y0) * PX);
const ortho = Buffer.from(await (await fetch(`https://zbgis.skgeodesy.sk/zbgis/rest/services/Ortofoto/MapServer/export?bbox=${X0},${Y0},${X1},${Y1}&bboxSR=5514&imageSR=5514&size=${MW},${MH}&format=jpg&f=image`)).arrayBuffer());
const P = (x, y) => [((x - X0) * PX).toFixed(1), ((Y1 - y) * PX).toFixed(1)];
const pl = (line, st) => `<polyline points="${line.map((p) => P(p[0], p[1]).join(",")).join(" ")}" ${st}/>`;
const txt = (x, y, s, t, fill = "#fff") => `<text x="${x}" y="${y}" font-size="${s}" font-family="Arial" font-weight="bold" fill="${fill}" stroke="#000" stroke-width="4" paint-order="stroke">${t}</text>`;

// farba trasy podľa sklonu na 10 m
const gradeAt = (n) => { let a = n, b = n; while (a > 0 && trail[n][3] - trail[a][3] < 5) a--; while (b < trail.length - 1 && trail[b][3] - trail[n][3] < 5) b++;
  return Math.abs(trail[b][2] - trail[a][2]) / Math.max(1, trail[b][3] - trail[a][3]); };
const gcol = (g) => g < 0.06 ? "#ffd600" : g < 0.12 ? "#ff9100" : "#ff1744";
let svg = pl(bed, `fill="none" stroke="#29b6f6" stroke-width="4" opacity="0.8"`);
for (const f of trees) if (f.properties.velky) { const [cx, cy] = P(...f.geometry.coordinates);
  svg += `<circle cx="${cx}" cy="${cy}" r="${(f.properties.crown_m / 2 * PX).toFixed(1)}" fill="none" stroke="#b9f6ca" stroke-width="1" opacity="0.55"/>`; }
for (let n = 1; n < trail.length; n++) svg += pl([trail[n - 1], trail[n]], `stroke="${gcol(gradeAt(n))}" stroke-width="7" stroke-linecap="round"`);
for (const s of spurs) svg += pl(s.geometry.coordinates, `fill="none" stroke="#e040fb" stroke-width="5" stroke-dasharray="8 5"`);
for (let m = 0; m <= trail.at(-1)[3]; m += 100) { const p = trail.reduce((a, q) => Math.abs(q[3] - m) < Math.abs(a[3] - m) ? q : a); const [cx, cy] = P(p[0], p[1]);
  svg += `<circle cx="${cx}" cy="${cy}" r="7" fill="#fff" stroke="#000" stroke-width="2"/>` + txt(+cx + 9, +cy + 24, 20, `${m} m`); }
spots.forEach((f, n) => { const [cx, cy] = P(...f.geometry.coordinates);
  svg += `<circle cx="${cx}" cy="${cy}" r="15" fill="#2979ff" stroke="#fff" stroke-width="3"/><text x="${cx}" y="${+cy + 7}" text-anchor="middle" font-size="19" font-family="Arial" font-weight="bold" fill="#fff">${n + 1}</text>`; });
const leg = [["#ffd600", "chodník, sklon do 6 %"], ["#ff9100", "6–12 %"], ["#ff1744", "nad 12 %"], ["#e040fb", "odbočka k vode"], ["#29b6f6", "dno koryta"]];
if (spots.length) leg.push(["#2979ff", "miesto na fotenie"]);
svg += txt(16, 38, 28, `Variant „${({ svah: "v svahu nad vodou", udolie: "dnom údolia s lávkami", hrana: "po hrane brehu" })[MODE]}“: ${trail.at(-1)[3].toFixed(0)} m`) +
  leg.map((l, n) => `<rect x="16" y="${MH - 40 - n * 30}" width="20" height="20" fill="${l[0]}" stroke="#000"/>` + txt(44, MH - 23 - n * 30, 19, l[1])).join("") +
  txt(MW - 470, MH - 14, 16, "Ortofoto a LLS © ÚGKK SR (CC BY 4.0), sken 3/2023");

// profil
const PH = 300, pad = 60, zs = trail.map((p) => p[2]), zmin = Math.floor(Math.min(...zs) - 2), zmax = Math.ceil(Math.max(...zs) + 2), len = trail.at(-1)[3];
const Q = (s, z) => [(pad + s / len * (MW - 2 * pad)).toFixed(1), (MH + 30 + (zmax - z) / (zmax - zmin) * (PH - 70)).toFixed(1)];
// dno koryta premietnuté na trasu (najbližší bod)
const bedZ = trail.map((p) => bed.reduce((a, q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < Math.hypot(a[0] - p[0], a[1] - p[1]) ? q : a)[2]);
let prof = `<rect x="0" y="${MH}" width="${MW}" height="${PH}" fill="#fafafa"/>`;
for (let z = Math.ceil(zmin / 5) * 5; z <= zmax; z += 5) { const [, y] = Q(0, z);
  prof += `<line x1="${pad}" x2="${MW - pad}" y1="${y}" y2="${y}" stroke="#ddd"/><text x="${pad - 8}" y="${+y + 5}" text-anchor="end" font-size="14" font-family="Arial" fill="#555">${z}</text>`; }
for (let s = 0; s <= len; s += 100) { const [x] = Q(s, zmin); prof += `<text x="${x}" y="${MH + PH - 14}" text-anchor="middle" font-size="14" font-family="Arial" fill="#555">${s} m</text>`; }
prof += `<polyline points="${trail.map((p, n) => Q(p[3], bedZ[n]).join(",")).join(" ")}" fill="none" stroke="#29b6f6" stroke-width="2"/>`;
for (let n = 1; n < trail.length; n++) prof += `<line x1="${Q(trail[n - 1][3], trail[n - 1][2])[0]}" y1="${Q(trail[n - 1][3], trail[n - 1][2])[1]}" x2="${Q(trail[n][3], trail[n][2])[0]}" y2="${Q(trail[n][3], trail[n][2])[1]}" stroke="${gcol(gradeAt(n))}" stroke-width="4" stroke-linecap="round"/>`;
prof += `<text x="${pad}" y="${MH + 24}" font-size="17" font-family="Arial" font-weight="bold" fill="#333">Výškový profil (m n. m.): chodník farebne, dno potoka modrou</text>`;

await sharp({ create: { width: MW, height: MH + PH, channels: 3, background: "#fff" } })
  .composite([{ input: ortho, top: 0, left: 0 }, { input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${MW}" height="${MH + PH}">${svg}${prof}</svg>`), top: 0, left: 0 }])
  .png().toFile(here(`../data/preview/chodnik_${MODE}.png`));
console.log("ok", MW, MH + PH);
