// Prehliadačka terénu údolia Hubinského potoka.
// Dáta pripravuje tools/web_data.mjs do mapa/data/.
"use strict";

proj4.defs("EPSG:5514", "+proj=krovak +lat_0=49.5 +lon_0=24.83333333333333 +alpha=30.28813972222222 +k=0.9999 +x_0=0 +y_0=0 +ellps=bessel +towgs84=485.021,169.465,483.839,7.786342,4.397554,4.102655,0 +units=m +no_defs");
const toS = (lon, lat) => proj4("EPSG:4326", "EPSG:5514", [lon, lat]);
const toW = (x, y) => proj4("EPSG:5514", "EPSG:4326", [x, y]);
const $ = (s) => document.querySelector(s);
const fmt = (v, d = 1) => v.toFixed(d).replace(".", ",");
const rgba = (c) => `rgba(${c[0]},${c[1]},${c[2]},${(c[3] / 255).toFixed(2)})`;

const ZBGIS = "https://zbgis.skgeodesy.sk/zbgis/rest/services";
const tileUrl = (svc) => `${ZBGIS}/${svc}/MapServer/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=512,512&format=jpg&transparent=false&f=image`;

// vrstvy z LLS (obrázky v mapa/data), poradie = poradie vykreslenia
const LAYERS = [
  { id: "relief", name: "Tieňovaný reliéf", desc: "Tvar terénu bez stromov a budov.", on: false, op: 0.75 },
  { id: "nad_vodou", name: "Výška nad potokom", desc: "O koľko je miesto vyššie ako dno koryta. Modré sa môže zaplaviť, žlté a oranžové sú brehy a terasy.", on: true, op: 0.7, legend: "nad_vodou", unit: "m" },
  { id: "sklon", name: "Sklon (kočík)", desc: "Do 6 % pohodlné, do 8,3 % ešte bezbariérové, nad 12 % len schody alebo serpentína.", on: false, op: 0.7, legend: "sklon", unit: "%" },
  { id: "porast", name: "Výška porastu", desc: "Najvyšší bod vegetácie nad terénom.", on: false, op: 0.7,
    legendStatic: [["2 m", [200, 230, 120, 200]], ["8 m", [100, 190, 70, 220]], ["16 m", [30, 130, 50, 230]], ["28 m", [5, 70, 30, 240]]] },
  { id: "podrast", name: "Podrast a nálety", desc: "Kríky a mladé stromy 0,5–4 m. Sken je bez lístia, takže pod korunami je dobre vidieť.", on: false, op: 0.85,
    legendStatic: [["riedky", [255, 183, 77, 160]], ["hustý", [245, 124, 0, 220]], ["húština", [191, 54, 12, 240]]] },
];
const TREE_COLORS = [[8, "#c5e1a5"], [16, "#66bb6a"], [24, "#2e7d32"], [99, "#1b5e20"]];
const SLOPE_CLASSES = [[0.06, "#4caf50"], [0.0833, "#cddc39"], [0.12, "#ffc107"], [0.25, "#ff5722"], [0.5, "#c62828"], [Infinity, "#4a148c"]];
const slopeColor = (s) => SLOPE_CLASSES.find(([l]) => s < l)[1];

let meta, G; // G: mriežka
const state = { profile: null };

init().catch((e) => { console.error(e); alert("Nepodarilo sa načítať dáta: " + e.message); });

async function init() {
  meta = await (await fetch("data/meta.json")).json();
  const buf = await (await fetch("data/grid.bin")).arrayBuffer();
  const N = meta.w * meta.h;
  G = { ground: new Uint16Array(buf, 0, N), chm: new Uint8Array(buf, 2 * N, N), under: new Uint8Array(buf, 3 * N, N), build: new Uint8Array(buf, 4 * N, N) };
  const [roads, trees] = await Promise.all(["cesty", "stromy"].map(async (n) => (await fetch(`data/${n}.geojson`)).json()));
  state.roads = roads.features.filter((f) => ["tertiary", "residential", "service"].includes(f.properties.typ))
    .map((f) => ({ typ: f.properties.typ, pts: f.geometry.coordinates.map(([lon, lat]) => toS(lon, lat)) }));
  state.trees = trees.features.map((f) => { const [x, y] = toS(...f.geometry.coordinates); return { x, y, ...f.properties }; });
  state.bed = meta.bed.map(([x, y, z, st]) => [x + meta.x0, y + meta.y0, z, st]);
  buildMap();
  buildPanel();
}

// ---------- mriežka ----------
function sample(x, y) {
  const i = Math.floor((x - meta.x0) / meta.cell), j = Math.floor((y - meta.y0) / meta.cell);
  if (i < 0 || j < 0 || i >= meta.w || j >= meta.h) return null;
  const k = j * meta.w + i;
  return { z: G.ground[k] / 100 + 150, chm: G.chm[k] * 0.2, under: G.under[k], build: !!G.build[k] };
}
function slopeAt(x, y, d = 1) {
  const a = sample(x - d, y), b = sample(x + d, y), c = sample(x, y - d), e = sample(x, y + d);
  if (!a || !b || !c || !e) return NaN;
  return Math.hypot(b.z - a.z, e.z - c.z) / (2 * d);
}
function nearestBed(x, y) {
  let best = 0, bd = Infinity;
  state.bed.forEach((p, n) => { const d = (p[0] - x) ** 2 + (p[1] - y) ** 2; if (d < bd) { bd = d; best = n; } });
  return { n: best, d: Math.sqrt(bd), p: state.bed[best] };
}
function distToRoad(x, y) {
  let best = { d: Infinity };
  for (const r of state.roads) for (let s = 1; s < r.pts.length; s++) {
    const [a, b] = [r.pts[s - 1], r.pts[s]], dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    const d = Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy); if (d < best.d) best = { d, typ: r.typ };
  }
  return best;
}

// ---------- mapa ----------
let map;
function buildMap() {
  const c = meta.corners;
  const style = {
    version: 8,
    glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
    sources: {
      orto: { type: "raster", tiles: [tileUrl("Ortofoto")], tileSize: 512, maxzoom: 20, attribution: "Ortofoto © ÚGKK SR" },
      mapa: { type: "raster", tiles: [tileUrl("ZBGIS")], tileSize: 512, maxzoom: 20, attribution: "ZBGIS © ÚGKK SR" },
      ...Object.fromEntries(LAYERS.map((l) => [l.id, { type: "image", url: `data/${l.id}.png`, coordinates: c }])),
      koryto: { type: "geojson", data: "data/koryto.geojson" },
      stupne: { type: "geojson", data: "data/stupne.geojson" },
      stromy: { type: "geojson", data: "data/stromy.geojson" },
      rez: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
      profil: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
    },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": "#f2f0ea" } },
      { id: "orto", type: "raster", source: "orto" },
      { id: "mapa", type: "raster", source: "mapa", layout: { visibility: "none" } },
      ...LAYERS.map((l) => ({ id: l.id, type: "raster", source: l.id, layout: { visibility: l.on ? "visible" : "none" },
        paint: { "raster-opacity": l.op, "raster-resampling": "nearest", "raster-fade-duration": 0 } })),
      { id: "stromy", type: "circle", source: "stromy", paint: {
        // polomer koruny v metroch → pixely (pri 48,6° s. š.: 3,16 m/px pri zoom 14, 0,0123 m/px pri zoom 22)
        "circle-radius": ["interpolate", ["exponential", 2], ["zoom"], 14, ["*", ["get", "r"], 0.3166], 22, ["*", ["get", "r"], 81.04]],
        "circle-color": ["step", ["get", "h"], TREE_COLORS[0][1], 8, TREE_COLORS[1][1], 16, TREE_COLORS[2][1], 24, TREE_COLORS[3][1]],
        "circle-opacity": 0.25, "circle-stroke-color": ["step", ["get", "h"], "#9ccc65", 8, "#43a047", 16, "#1b5e20"],
        "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 15, 0.5, 19, 1.5] } },
      { id: "stromy-kmen", type: "circle", source: "stromy", minzoom: 17, paint: { "circle-radius": 2, "circle-color": "#3e2723" } },
      { id: "koryto", type: "line", source: "koryto", filter: ["==", ["geometry-type"], "LineString"], paint: { "line-color": "#00b0ff", "line-width": 3, "line-opacity": 0.9 } },
      { id: "koryto-km", type: "circle", source: "koryto", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 4, "circle-color": "#fff", "circle-stroke-color": "#0277bd", "circle-stroke-width": 2 } },
      { id: "koryto-km-txt", type: "symbol", source: "koryto", filter: ["==", ["geometry-type"], "Point"], minzoom: 16,
        layout: { "text-field": ["get", "km"], "text-size": 12, "text-offset": [0, -1.1], "text-font": ["Noto Sans Bold"] },
        paint: { "text-color": "#01579b", "text-halo-color": "#fff", "text-halo-width": 1.5 } },
      { id: "stupne-bod", type: "circle", source: "stupne", paint: { "circle-radius": 6, "circle-color": "#d500f9", "circle-stroke-color": "#fff", "circle-stroke-width": 2 } },
      { id: "stupne", type: "symbol", source: "stupne",
        layout: { "text-field": ["get", "txt"], "text-size": 12, "text-font": ["Noto Sans Bold"], "text-allow-overlap": true, "text-anchor": "left", "text-offset": [0.9, 0] },
        paint: { "text-color": "#d500f9", "text-halo-color": "#fff", "text-halo-width": 1.8 } },
      { id: "rez", type: "line", source: "rez", paint: { "line-color": "#ff1744", "line-width": 3, "line-dasharray": [2, 1] } },
      { id: "profil", type: "line", source: "profil", filter: ["==", ["geometry-type"], "LineString"], paint: { "line-color": ["get", "c"], "line-width": 5 } },
      { id: "profil-pt", type: "circle", source: "profil", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 5, "circle-color": "#fff", "circle-stroke-color": "#0d47a1", "circle-stroke-width": 2 } },
    ],
  };
  map = new maplibregl.Map({ container: "map", style, center: meta.center, zoom: 16.6, maxZoom: 21, doubleClickZoom: false });
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
  map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-right");
  map.on("load", () => { mapLoaded = true; pending.splice(0).forEach((f) => f()); });
  map.on("load", () => map.fitBounds([[Math.min(...meta.corners.map((c) => c[0])), Math.min(...meta.corners.map((c) => c[1]))],
    [Math.max(...meta.corners.map((c) => c[0])), Math.max(...meta.corners.map((c) => c[1]))]], { padding: { left: 330, top: 20, right: 20, bottom: 20 }, duration: 0 }));
  map.on("click", onClick);
  map.on("dblclick", (e) => { if (state.profile) { e.preventDefault(); finishProfile(); } });
  map.on("mousemove", "stromy", () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", "stromy", () => (map.getCanvas().style.cursor = ""));
  document.addEventListener("keydown", (e) => {
    if (!state.profile) return;
    if (e.key === "Enter") finishProfile();
    if (e.key === "Escape") cancelProfile();
  });
}

// zmeny štýlu až po načítaní mapy (inak sa prepínač a mapa rozídu)
let mapLoaded = false; const pending = [];
const ready = (fn) => (mapLoaded ? fn() : pending.push(fn));

// ---------- panel ----------
function buildPanel() {
  const box = $("#layers");
  for (const l of LAYERS) {
    const div = document.createElement("div"); div.className = "layer";
    div.innerHTML = `<div class="row"><label><input type="checkbox" ${l.on ? "checked" : ""}> ${l.name}</label>
      <input type="range" min="0" max="1" step="0.05" value="${l.op}" title="Priehľadnosť"></div><div class="desc">${l.desc}</div>`;
    const leg = l.legend ? meta.legend[l.legend].map(([a, b, c]) => [l.unit === "%" ? (b === null || !isFinite(b) ? `nad ${fmt(a * 100, 0)} %` : `${fmt(a * 100, a < 0.1 && a ? 1 : 0)}–${fmt(b * 100, b < 0.1 ? 1 : 0)} %`)
      : (b === null || !isFinite(b) ? `nad ${fmt(a, 0)} m` : `${fmt(a, a % 1 ? 1 : 0)}–${fmt(b, b % 1 ? 1 : 0)} m`), c]) : l.legendStatic;
    if (leg) { const lg = document.createElement("div"); lg.className = "legend"; lg.innerHTML = leg.map(([t, c]) => `<span><i style="background:${rgba(c)}"></i>${t}</span>`).join(""); div.append(lg); }
    const [cb, rng] = div.querySelectorAll("input");
    cb.onchange = () => ready(() => map.setLayoutProperty(l.id, "visibility", cb.checked ? "visible" : "none"));
    rng.oninput = () => ready(() => map.setPaintProperty(l.id, "raster-opacity", +rng.value));
    box.append(div);
  }
  $("#treeLegend").innerHTML = TREE_COLORS.map(([h, c], n) => `<span><i class="round" style="background:${c}"></i>${n ? TREE_COLORS[n - 1][0] : 4}${n < 3 ? "–" + h : "+"} m</span>`).join("");
  document.querySelectorAll("input[name=base]").forEach((r) => (r.onchange = () => ready(() => {
    map.setLayoutProperty("orto", "visibility", r.value === "orto" ? "visible" : "none");
    map.setLayoutProperty("mapa", "visibility", r.value === "mapa" ? "visible" : "none");
  })));
  document.querySelectorAll("input[data-vec]").forEach((cb) => (cb.onchange = () => {
    const ids = { koryto: ["koryto", "koryto-km", "koryto-km-txt"], stupne: ["stupne", "stupne-bod"], stromy: ["stromy", "stromy-kmen"] }[cb.dataset.vec];
    ready(() => ids.forEach((id) => map.setLayoutProperty(id, "visibility", cb.checked ? "visible" : "none")));
  }));
  $("#togglePanel").onclick = () => $("#panel").classList.toggle("collapsed");
  $("#chartClose").onclick = closeChart;
  $("#exag").onchange = () => state.redraw && state.redraw();
  $("#profileBtn").onclick = () => (state.profile ? finishProfile() : startProfile());
}

// ---------- klik: info + priečny rez ----------
function onClick(e) {
  const [x, y] = toS(e.lngLat.lng, e.lngLat.lat);
  if (state.profile) { addProfilePoint(e.lngLat, x, y); return; }
  const s = sample(x, y);
  if (!s) return;
  const nb = nearestBed(x, y), sl = slopeAt(x, y), road = distToRoad(x, y);
  const tree = map.queryRenderedFeatures(e.point, { layers: ["stromy"] })[0];
  const rows = [
    ["Nadm. výška", `${fmt(s.z, 1)} m`],
    ["Nad dnom potoka", nb.d < 80 ? `${fmt(s.z - nb.p[2], 1)} m` : "–"],
    ["Od potoka", `${fmt(nb.d, 0)} m (km ${fmt(nb.p[3] / 1000, 2)})`],
    ["Sklon terénu", isFinite(sl) ? `${fmt(sl * 100, 0)} %` : "–"],
    ["Porast", s.chm > 0.5 ? `${fmt(s.chm, 1)} m` : "bez porastu"],
    ["Od cesty", isFinite(road.d) ? `${fmt(road.d, 0)} m` : "–"],
  ];
  if (tree) rows.push(["Strom", `${fmt(tree.properties.h, 1)} m, koruna ${fmt(2 * tree.properties.r, 0)} m`]);
  $("#infoList").innerHTML = rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join("");
  $("#info").hidden = false;
  if (nb.d < 80) crossSection(nb.n, x, y);
}

function crossSection(n, cx, cy) {
  const bed = state.bed, p = bed[n], q = bed[Math.min(n + 4, bed.length - 1)], r = bed[Math.max(n - 4, 0)];
  const tx = q[0] - r[0], ty = q[1] - r[1], l = Math.hypot(tx, ty);
  let nx = -ty / l, ny = tx / l; if (ny < 0) { nx = -nx; ny = -ny; } // kladný smer = sever
  const R = 45, step = 0.5, pts = [];
  for (let s = -R; s <= R; s += step) {
    const x = p[0] + nx * s, y = p[1] + ny * s, v = sample(x, y);
    pts.push(v ? { s, x, y, ...v, road: distToRoad(x, y) } : null);
  }
  const trees = state.trees.map((t) => ({ ...t, s: (t.x - p[0]) * nx + (t.y - p[1]) * ny, off: Math.abs((t.x - p[0]) * -ny + (t.y - p[1]) * nx) }))
    .filter((t) => t.off <= Math.max(2.5, t.r * 0.8) && Math.abs(t.s) <= R);
  const line = [toW(p[0] - nx * R, p[1] - ny * R), toW(p[0] + nx * R, p[1] + ny * R)];
  map.getSource("rez").setData({ type: "Feature", geometry: { type: "LineString", coordinates: line } });
  // poloha kliknutia na reze
  const clickS = (cx - p[0]) * nx + (cy - p[1]) * ny;
  state.redraw = () => drawSection(pts, trees, p, clickS);
  $("#chartTitle").textContent = `Priečny rez údolím pri km ${fmt(p[3] / 1000, 3)} potoka`;
  const valid = pts.filter(Boolean), zN = valid.at(-1)?.z, zS = valid[0]?.z;
  $("#chartStats").innerHTML = `Dno <b>${fmt(p[2], 1)} m n. m.</b> · severný okraj rezu <b>+${fmt(zN - p[2], 1)} m</b> · južný okraj <b>+${fmt(zS - p[2], 1)} m</b> · ` +
    `stromov na reze <b>${trees.length}</b> · rez je ${2 * R} m dlhý, vľavo sever (cesta), vpravo juh (pole)`;
  openChart();
}

function drawSection(pts, trees, bedP, clickS) {
  const ex = +$("#exag").value, box = $("#chartSvg"), W = box.clientWidth || 800, H = box.clientHeight || 220;
  const valid = pts.filter(Boolean);
  const zmin = Math.min(...valid.map((v) => v.z)) - 1;
  const zmax = Math.max(...valid.map((v) => v.z + v.chm), ...trees.map((t) => t.z + t.h)) + 1;
  const padL = 44, padR = 10, padT = 8, padB = 22;
  // mierka: vodorovne podľa šírky, zvislo s prevýšením, ale aby sa zmestilo
  const sx = (W - padL - padR) / 90;
  const sy = Math.min(sx * ex, (H - padT - padB) / (zmax - zmin));
  const X = (s) => padL + (45 - s) * sx; // sever vľavo
  const Y = (z) => H - padB - (z - zmin) * sy;
  let svg = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" font-family="system-ui,Arial" font-size="11">`;
  // mriežka výšok
  const stepZ = sy > 12 ? 1 : sy > 5 ? 2 : 5;
  for (let z = Math.ceil(zmin / stepZ) * stepZ; z <= zmax; z += stepZ)
    svg += `<line x1="${padL}" x2="${W - padR}" y1="${Y(z)}" y2="${Y(z)}" stroke="#eee"/><text x="${padL - 4}" y="${Y(z) + 4}" text-anchor="end" fill="#888">${z}</text>`;
  for (let s = -40; s <= 40; s += 10) svg += `<text x="${X(s)}" y="${H - 6}" text-anchor="middle" fill="#888">${s === 0 ? "potok" : Math.abs(s) + " m"}</text>`;
  // porast (najvyšší bod v stĺpci) ako silueta
  let veg = "";
  for (const v of pts) if (v && v.chm > 1 && !v.build) veg += `<line x1="${X(v.s)}" x2="${X(v.s)}" y1="${Y(v.z)}" y2="${Y(v.z + v.chm)}" stroke="#a5d6a7" stroke-width="${sx * 0.55}"/>`;
  svg += veg;
  // podrast
  for (const v of pts) if (v && v.under >= 2 && !v.build) svg += `<line x1="${X(v.s)}" x2="${X(v.s)}" y1="${Y(v.z)}" y2="${Y(v.z + Math.min(3, 0.6 + v.under * 0.12))}" stroke="#ff9800" stroke-width="${sx * 0.55}" opacity="0.75"/>`;
  // stromy: kmeň + koruna
  for (const t of trees) {
    const top = t.z + t.h, crownH = Math.min(t.h * 0.6, Math.max(3, t.r * 1.6));
    svg += `<line x1="${X(t.s)}" x2="${X(t.s)}" y1="${Y(t.z)}" y2="${Y(top - crownH * 0.5)}" stroke="#5d4037" stroke-width="2"/>` +
      `<ellipse cx="${X(t.s)}" cy="${Y(top - crownH / 2)}" rx="${Math.max(3, t.r * sx)}" ry="${crownH / 2 * sy}" fill="#2e7d32" fill-opacity="0.45" stroke="#1b5e20"/>`;
  }
  // terén
  const gpath = valid.map((v) => `${X(v.s).toFixed(1)},${Y(v.z).toFixed(1)}`).join(" ");
  svg += `<polygon points="${X(valid[0].s)},${H - padB} ${gpath} ${X(valid.at(-1).s)},${H - padB}" fill="#d7ccc8"/>`;
  svg += `<polyline points="${gpath}" fill="none" stroke="#5d4037" stroke-width="2"/>`;
  // budovy a cesta
  for (const v of pts) {
    if (!v) continue;
    if (v.build) svg += `<rect x="${X(v.s) - sx * 0.25}" y="${Y(v.z + 6)}" width="${sx * 0.5}" height="${6 * sy}" fill="#9e9e9e"/>`;
    if (v.road.d < (v.road.typ === "tertiary" ? 3.5 : 2.5)) svg += `<line x1="${X(v.s) - sx * 0.26}" x2="${X(v.s) + sx * 0.26}" y1="${Y(v.z)}" y2="${Y(v.z)}" stroke="#424242" stroke-width="5"/>`;
  }
  const roadPts = pts.filter((v) => v && v.road.d < 3.5);
  if (roadPts.length) { const m = roadPts[roadPts.length >> 1]; svg += `<text x="${X(m.s)}" y="${Y(m.z) - 8}" text-anchor="middle" fill="#212121" font-weight="bold">cesta</text>`; }
  // voda
  svg += `<line x1="${X(0) - 6}" x2="${X(0) + 6}" y1="${Y(bedP[2] + 0.2)}" y2="${Y(bedP[2] + 0.2)}" stroke="#0091ea" stroke-width="4"/>`;
  // klik
  if (Math.abs(clickS) <= 45) svg += `<line x1="${X(clickS)}" x2="${X(clickS)}" y1="${padT}" y2="${H - padB}" stroke="#ff1744" stroke-dasharray="4 3"/>`;
  svg += `<text x="${padL + 4}" y="${padT + 12}" fill="#555" font-weight="bold">← sever</text><text x="${W - padR - 4}" y="${padT + 12}" text-anchor="end" fill="#555" font-weight="bold">juh →</text>`;
  svg += `<text x="${W / 2}" y="${padT + 12}" text-anchor="middle" fill="#888">prevýšenie ${(sy / sx).toFixed(1).replace(".", ",")}×</text></svg>`;
  box.innerHTML = svg;
}

// ---------- meranie trasy ----------
function startProfile() {
  state.profile = { pts: [] };
  $("#profileBtn").classList.add("active"); $("#profileBtn").textContent = "Hotovo (dvojklik / Enter)";
  $("#profileHint").hidden = false; map.getCanvas().style.cursor = "crosshair";
  map.getSource("rez").setData({ type: "FeatureCollection", features: [] });
}
function addProfilePoint(lngLat, x, y) {
  state.profile.pts.push({ ll: [lngLat.lng, lngLat.lat], x, y });
  const pts = state.profile.pts;
  map.getSource("profil").setData({ type: "FeatureCollection", features: [
    ...(pts.length > 1 ? [{ type: "Feature", properties: { c: "#0d47a1" }, geometry: { type: "LineString", coordinates: pts.map((p) => p.ll) } }] : []),
    ...pts.map((p) => ({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: p.ll } })),
  ] });
}
function cancelProfile() {
  state.profile = null; map.getSource("profil").setData({ type: "FeatureCollection", features: [] });
  $("#profileBtn").classList.remove("active"); $("#profileBtn").textContent = "Zmerať trasu a jej sklon";
  $("#profileHint").hidden = true; map.getCanvas().style.cursor = "";
}
function finishProfile() {
  const pts = state.profile?.pts || [];
  if (pts.length < 2) { cancelProfile(); return; }
  // vzorky každých 0,5 m
  const S = []; let acc = 0;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k], L = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(L / 0.5));
    for (let t = k === 1 ? 0 : 1; t <= n; t++) { const x = a.x + (b.x - a.x) * t / n, y = a.y + (b.y - a.y) * t / n, v = sample(x, y); if (v) S.push({ s: acc + L * t / n, x, y, z: v.z }); }
    acc += L;
  }
  // sklon na 5 m (kĺzavo)
  const grade = S.map((p, n) => { let a = n, b = n; while (a > 0 && p.s - S[a].s < 2.5) a--; while (b < S.length - 1 && S[b].s - p.s < 2.5) b++;
    return Math.abs(S[b].z - S[a].z) / Math.max(0.5, S[b].s - S[a].s); });
  let up = 0, down = 0; for (let n = 1; n < S.length; n++) { const d = S[n].z - S[n - 1].z; if (d > 0) up += d; else down -= d; }
  const over = (lim) => S.reduce((acc, p, n) => acc + (n && grade[n] > lim ? S[n].s - S[n - 1].s : 0), 0);
  // trasa na mape podľa sklonu
  const feats = [];
  for (let n = 1; n < S.length; n++) feats.push({ type: "Feature", properties: { c: slopeColor(grade[n]) }, geometry: { type: "LineString", coordinates: [toW(S[n - 1].x, S[n - 1].y), toW(S[n].x, S[n].y)] } });
  map.getSource("profil").setData({ type: "FeatureCollection", features: [...feats, ...pts.map((p) => ({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: p.ll } }))] });
  state.profile = null;
  $("#profileBtn").classList.remove("active"); $("#profileBtn").textContent = "Zmerať trasu a jej sklon";
  $("#profileHint").hidden = true; map.getCanvas().style.cursor = "";
  const L = S.at(-1).s;
  $("#chartTitle").textContent = `Profil trasy: ${fmt(L, 0)} m`;
  $("#chartStats").innerHTML = `Stúpania <b>${fmt(up, 1)} m</b>, klesania <b>${fmt(down, 1)} m</b> · najväčší sklon (na 5 m) <b>${fmt(Math.max(...grade) * 100, 0)} %</b> · ` +
    `nad 8,3 % (hranica pre kočík) <b>${fmt(over(0.0833), 0)} m</b> · nad 12 % <b>${fmt(over(0.12), 0)} m</b>`;
  state.redraw = () => drawProfile(S, grade);
  openChart();
}
function drawProfile(S, grade) {
  const ex = +$("#exag").value, box = $("#chartSvg"), W = box.clientWidth || 800, H = box.clientHeight || 220;
  const padL = 44, padR = 10, padT = 8, padB = 22, L = S.at(-1).s;
  const zmin = Math.min(...S.map((p) => p.z)) - 1, zmax = Math.max(...S.map((p) => p.z)) + 1;
  const sx = (W - padL - padR) / L, sy = Math.min(Math.max(sx * ex, (H - padT - padB) / (zmax - zmin) * 0.25), (H - padT - padB) / (zmax - zmin));
  const X = (s) => padL + s * sx, Y = (z) => H - padB - (z - zmin) * sy;
  let svg = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" font-family="system-ui,Arial" font-size="11">`;
  const stepZ = sy > 12 ? 1 : sy > 5 ? 2 : 5;
  for (let z = Math.ceil(zmin / stepZ) * stepZ; z <= zmax; z += stepZ) svg += `<line x1="${padL}" x2="${W - padR}" y1="${Y(z)}" y2="${Y(z)}" stroke="#eee"/><text x="${padL - 4}" y="${Y(z) + 4}" text-anchor="end" fill="#888">${z}</text>`;
  const stepS = L > 400 ? 100 : L > 150 ? 50 : L > 60 ? 20 : 10;
  for (let s = 0; s <= L; s += stepS) svg += `<text x="${X(s)}" y="${H - 6}" text-anchor="middle" fill="#888">${s} m</text>`;
  svg += `<polygon points="${X(0)},${H - padB} ${S.map((p) => `${X(p.s).toFixed(1)},${Y(p.z).toFixed(1)}`).join(" ")} ${X(L)},${H - padB}" fill="#eceff1"/>`;
  for (let n = 1; n < S.length; n++) svg += `<line x1="${X(S[n - 1].s)}" x2="${X(S[n].s)}" y1="${Y(S[n - 1].z)}" y2="${Y(S[n].z)}" stroke="${slopeColor(grade[n])}" stroke-width="4" stroke-linecap="round"/>`;
  svg += `<text x="${W / 2}" y="${padT + 12}" text-anchor="middle" fill="#888">prevýšenie ${(sy / sx).toFixed(1).replace(".", ",")}× · farba = sklon ako vo vrstve Sklon</text></svg>`;
  box.innerHTML = svg;
}

function openChart() { $("#chart").hidden = false; if (innerWidth <= 760) $("#panel").classList.add("collapsed"); requestAnimationFrame(() => state.redraw && state.redraw()); }
function closeChart() { $("#chart").hidden = true; state.redraw = null; map.getSource("rez").setData({ type: "FeatureCollection", features: [] }); }
window.addEventListener("resize", () => state.redraw && state.redraw());
