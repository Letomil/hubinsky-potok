// Úsek potoka (km od horného konca línie v OSM) → línia v S-JTSK, obdĺžnik na export z MAPKA a náhľad.
// node section_extent.mjs [od_km=2.0] [do_km=2.8] [okraj_m=80]
//   → data/usek_<od>-<do>.geojson (línia potoka, S-JTSK), data/preview/export_<od>-<do>.png
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import proj4 from "proj4";
import sharp from "sharp";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const A = Number(process.argv[2] ?? 2.0) * 1000, B = Number(process.argv[3] ?? 2.8) * 1000, M = Number(process.argv[4] ?? 80);
// S-JTSK (JTSK03) Krovak East-North, ako v ZBGIS (wkid 5514)
proj4.defs("EPSG:5514", "+proj=krovak +lat_0=49.5 +lon_0=24.83333333333333 +alpha=30.28813972222222 +k=0.9999 +x_0=0 +y_0=0 +ellps=bessel +towgs84=485.021,169.465,483.839,7.786342,4.397554,4.102655,0 +units=m +no_defs");
const toS = (lon, lat) => proj4("EPSG:4326", "EPSG:5514", [lon, lat]);
const toW = (x, y) => proj4("EPSG:5514", "EPSG:4326", [x, y]);

const osm = JSON.parse(fs.readFileSync(here("../data/raw/osm_hubinsky_potok.json")));
let line = osm.elements.find((e) => e.id === 142374921).geometry.map(({ lon, lat }) => toS(lon, lat));
if (toW(...line[0])[0] < toW(...line.at(-1))[0]) line.reverse(); // od východu (horný koniec)

// vystrihnúť úsek A..B podľa dĺžky v S-JTSK
const cut = []; let acc = 0;
for (let i = 1; i < line.length; i++) {
  const [p, q] = [line[i - 1], line[i]], L = Math.hypot(q[0] - p[0], q[1] - p[1]);
  const at = (s) => [p[0] + (q[0] - p[0]) * (s - acc) / L, p[1] + (q[1] - p[1]) * (s - acc) / L];
  if (acc + L >= A && acc <= B) {
    if (!cut.length) cut.push(at(Math.max(A, acc)));
    cut.push(acc + L <= B ? q : at(B));
  }
  acc += L;
}
const xs = cut.map((p) => p[0]), ys = cut.map((p) => p[1]);
const bb = [Math.min(...xs) - M, Math.min(...ys) - M, Math.max(...xs) + M, Math.max(...ys) + M].map((v) => Math.round(v));
const area = (bb[2] - bb[0]) * (bb[3] - bb[1]) / 1e6;
const tag = `${A / 1000}-${B / 1000}`.replace(/\./g, ",");
fs.writeFileSync(here(`../data/usek_${tag}.geojson`), JSON.stringify({
  type: "FeatureCollection", crs: { type: "name", properties: { name: "EPSG:5514" } },
  features: [{ type: "Feature", properties: { od_m: A, do_m: B, okraj_m: M, bbox: bb }, geometry: { type: "LineString", coordinates: cut.map((p) => p.map((v) => +v.toFixed(2))) } }],
}));

// náhľad
const PX = Math.min(2, 4000 / (Math.max(bb[2] - bb[0], bb[3] - bb[1]) + 60)), W = Math.round((bb[2] - bb[0] + 60) * PX), H = Math.round((bb[3] - bb[1] + 60) * PX);
const X0 = bb[0] - 30, Y1 = bb[3] + 30;
const img = Buffer.from(await (await fetch(`https://zbgis.skgeodesy.sk/zbgis/rest/services/Ortofoto/MapServer/export?bbox=${X0},${Y1 - H / PX},${X0 + W / PX},${Y1}&bboxSR=5514&imageSR=5514&size=${W},${H}&format=jpg&f=image`)).arrayBuffer());
const P = ([x, y]) => `${((x - X0) * PX).toFixed(1)},${((Y1 - y) * PX).toFixed(1)}`;
const t = (x, y, s, txt) => `<text x="${x}" y="${y}" font-size="${s}" font-family="Arial" font-weight="bold" fill="#fff" stroke="#000" stroke-width="4" paint-order="stroke">${txt}</text>`;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">` +
  `<polygon points="${[[bb[0], bb[1]], [bb[2], bb[1]], [bb[2], bb[3]], [bb[0], bb[3]]].map(P).join(" ")}" fill="none" stroke="#ff5252" stroke-width="4" stroke-dasharray="14 8"/>` +
  `<polyline points="${cut.map(P).join(" ")}" fill="none" stroke="#29b6f6" stroke-width="5"/>` +
  t(...P(cut[0]).split(",").map(Number), 30, `${A / 1000} km`.replace(".", ",")) + t(...P(cut.at(-1)).split(",").map(Number), 30, `${B / 1000} km`.replace(".", ",")) +
  t(20, 40, 28, `Export LLS: ${bb[2] - bb[0]} × ${bb[3] - bb[1]} m = ${area.toFixed(2).replace(".", ",")} km²`) +
  t(20, H - 16, 18, "Ortofoto © ÚGKK SR (CC BY 4.0) · potok © prispievatelia OpenStreetMap") + `</svg>`;
await sharp(img).composite([{ input: Buffer.from(svg) }]).png().toFile(here(`../data/preview/export_${tag}.png`));

const corners = { SZ: toW(bb[0], bb[3]), JV: toW(bb[2], bb[1]) };
console.log(`úsek ${A}–${B} m, línia ${cut.length} bodov, okraj ${M} m`);
console.log(`S-JTSK obdĺžnik: X ${bb[0]} .. ${bb[2]}, Y ${bb[1]} .. ${bb[3]}  (${area.toFixed(3)} km²)`);
for (const [k, [lon, lat]] of Object.entries(corners)) console.log(`${k} roh WGS84: ${lat.toFixed(6)}, ${lon.toFixed(6)}`);
