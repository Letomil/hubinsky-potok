// Prehľad Hubinského potoka: ortofoto ÚGKK + línia potoka z OSM + značky každých 250 m.
// node stream_overview.mjs [vstup=../data/raw/osm_hubinsky_potok.json] [vystup=../data/preview/hubinsky_potok_prehlad.png]
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const here = (p) => new URL(p, import.meta.url);
const inp = process.argv[2] || here("../data/raw/osm_hubinsky_potok.json"), out = process.argv[3] || fileURLToPath(here("../data/preview/hubinsky_potok_prehlad.png"));
const d = JSON.parse(fs.readFileSync(inp));
const R = 6378137, merc = ({ lat, lon }) => [R * lon * Math.PI / 180, R * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360))];
const way = d.elements.find((e) => e.id === 142374921);
// orient from upstream (east, higher) to downstream (west)
let pts = way.geometry.map(merc);
if (pts[0][0] < pts[pts.length - 1][0]) pts.reverse();
const k = 1 / Math.cos(48.613 * Math.PI / 180); // mercator scale → real metres
const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
const pad = 250 * k;
const X0 = Math.min(...xs) - pad, X1 = Math.max(...xs) + pad, Y0 = Math.min(...ys) - pad, Y1 = Math.max(...ys) + pad;
const W = 2400, H = Math.round(W * (Y1 - Y0) / (X1 - X0));
const url = `https://zbgis.skgeodesy.sk/zbgis/rest/services/Ortofoto/MapServer/export?bbox=${X0},${Y0},${X1},${Y1}` +
  `&bboxSR=3857&imageSR=3857&size=${W},${H}&format=jpg&f=image`;
const img = Buffer.from(await (await fetch(url)).arrayBuffer());
const P = ([x, y]) => [((x - X0) / (X1 - X0) * W).toFixed(1), ((Y1 - y) / (Y1 - Y0) * H).toFixed(1)];

let svg = `<polyline points="${pts.map((p) => P(p).join(",")).join(" ")}" fill="none" stroke="#29b6f6" stroke-width="5" stroke-opacity="0.9"/>`;
let acc = 0, next = 0, total = 0;
for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) / k;
for (let i = 0; i < pts.length; i++) {
  if (i) acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) / k;
  if (acc >= next) {
    const [x, y] = P(pts[i]);
    const lbl = next % 1000 === 0 ? `${next / 1000} km` : `${(next / 1000).toFixed(2).replace(".", ",")}`;
    const big = next % 500 === 0;
    svg += `<circle cx="${x}" cy="${y}" r="${big ? 11 : 7}" fill="#ffeb3b" stroke="#000" stroke-width="2"/>` +
      `<text x="${+x + 14}" y="${+y - 10}" font-size="${big ? 34 : 24}" font-family="Arial" font-weight="bold" fill="#fff" stroke="#000" stroke-width="5" paint-order="stroke">${lbl}</text>`;
    next += 250;
  }
}
const scalePx = 500 * k / (X1 - X0) * W;
svg += `<rect x="20" y="${H - 70}" width="${scalePx}" height="12" fill="#fff" stroke="#000"/><text x="20" y="${H - 80}" font-size="28" font-family="Arial" fill="#fff" stroke="#000" stroke-width="4" paint-order="stroke">500 m</text>` +
  `<text x="20" y="44" font-size="34" font-family="Arial" font-weight="bold" fill="#fff" stroke="#000" stroke-width="5" paint-order="stroke">Hubinský potok · 0 km = horný koniec (východ), dĺžka v OSM ${(total / 1000).toFixed(2).replace(".", ",")} km</text>` +
  `<text x="20" y="${H - 20}" font-size="22" font-family="Arial" fill="#fff" stroke="#000" stroke-width="4" paint-order="stroke">Ortofoto © ÚGKK SR (CC BY 4.0) · potok © prispievatelia OpenStreetMap (ODbL)</text>`;
await sharp(img).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${svg}</svg>`) }]).png().toFile(out);
console.log("ok", W, H, (total / 1000).toFixed(2), "km");
