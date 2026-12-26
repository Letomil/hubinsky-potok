// Fotenie v teréne: fotka → poloha (GPS telefónu, EXIF, ručne) → fronta v telefóne → súkromný Disk.
import { readExif } from "./exif.js";
import * as queue from "./queue.js";
import * as realDrive from "./drive.js";

const local = ["localhost", "127.0.0.1"].includes(location.hostname);
const drive = local && new URLSearchParams(location.search).has("demo") ? await import("./demo.js") : realDrive;
const $ = (s) => document.querySelector(s);
const CENTER = [17.8790, 48.6201];
const SRC = { gps: "GPS telefónu", exif: "poloha z fotky", rucne: "umiestnené ručne", chyba: "poloha chýba" };
const recs = new Map(); // id → { id, meta, blob?, thumb?, fileId?, thumbId?, marker }
let sel = null, draft = null, fixes = [], shotAt = 0, syncing = false, imgUrl = null, heading = null;

const say = (t) => { $("#msg").textContent = t || ""; $("#msg").hidden = !t; };

// ---------- mapa ----------
const img = (n) => `../mapa/data/${n}`;
const info = await (await fetch(img("meta.json"))).json();
const map = new maplibregl.Map({ container: "map", center: CENTER, zoom: 16, maxZoom: 20, attributionControl: { compact: true }, style: { version: 8,
  sources: {
    orto: { type: "raster", tileSize: 512, maxzoom: 20, attribution: "Ortofoto a LLS © ÚGKK SR", tiles: ["https://zbgis.skgeodesy.sk/zbgis/rest/services/Ortofoto/MapServer/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=512,512&format=jpg&f=image"] },
    relief: { type: "image", url: img("relief.png"), coordinates: info.corners },
    voda: { type: "image", url: img("nad_vodou.png"), coordinates: info.corners },
    koryto: { type: "geojson", data: img("koryto.geojson") }, stupne: { type: "geojson", data: img("stupne.geojson") },
  },
  layers: [
    { id: "relief", type: "raster", source: "relief" }, // vidno, keď ortofoto nejde (slabý signál, odstávka ÚGKK)
    { id: "orto", type: "raster", source: "orto" },
    { id: "voda", type: "raster", source: "voda", paint: { "raster-opacity": 0.35 } },
    { id: "koryto", type: "line", source: "koryto", filter: ["==", ["geometry-type"], "LineString"], paint: { "line-color": "#00b0ff", "line-width": 3 } },
    { id: "stupne", type: "circle", source: "stupne", paint: { "circle-radius": 6, "circle-color": "#d500f9", "circle-stroke-color": "#fff", "circle-stroke-width": 2 } },
  ] } });
map.dragRotate.disable(); map.touchZoomRotate.disableRotation();
const dot = Object.assign(document.createElement("div"), { className: "me" });
const me = new maplibregl.Marker({ element: dot });

function drawPin(rec) {
  const m = rec === sel ? draft : rec.meta;
  if (m.lat == null) { rec.marker?.remove(); rec.marker = null; return; }
  if (!rec.marker) {
    const el = document.createElement("div"); el.append(document.createElement("i"));
    el.onclick = (e) => { e.stopPropagation(); if (sel !== rec) show(rec); };
    rec.marker = new maplibregl.Marker({ element: el }).setLngLat([m.lon, m.lat]).addTo(map);
    rec.marker.on("dragend", () => { const p = rec.marker.getLngLat(); place(p.lng, p.lat); });
  }
  const el = rec.marker.getElement();
  el.classList.add("pin"); el.classList.toggle("waiting", !rec.fileId); el.classList.toggle("sel", rec === sel);
  el.querySelector("i").style.cssText = m.dir == null ? "display:none" : `transform:rotate(${m.dir}deg)`;
  rec.marker.setLngLat([m.lon, m.lat]).setDraggable(rec === sel);
}
map.on("click", (e) => { if (sel && draft.lat == null) place(e.lngLat.lng, e.lngLat.lat); });
function place(lon, lat) {
  if (!sel) return;
  Object.assign(draft, { lon, lat, acc: null, src: "rucne" }); drawPin(sel); describe();
}

// ---------- GPS ----------
if (navigator.geolocation) navigator.geolocation.watchPosition((p) => {
  const c = p.coords;
  fixes = [...fixes, { lat: c.latitude, lon: c.longitude, acc: c.accuracy, t: Date.now() }].slice(-60);
  $("#gps").textContent = `GPS ± ${Math.round(c.accuracy)} m`;
  me.setLngLat([c.longitude, c.latitude]).addTo(map);
}, (e) => { $("#gps").textContent = e.code === 1 ? "GPS je zakázaná" : "GPS bez signálu"; }, { enableHighAccuracy: true, maximumAge: 0 });
else $("#gps").textContent = "Telefón nemá GPS";

// Najpresnejšia poloha z času fotenia; ak je slabá, ešte chvíľu počká na lepšiu.
async function bestFix() {
  const best = () => fixes.filter((f) => f.t >= shotAt - 10e3).sort((a, b) => a.acc - b.acc)[0];
  for (let n = 0; n < 20 && !(best()?.acc <= 8); n++) await new Promise((r) => setTimeout(r, 500));
  return best();
}

// Smer zadnej kamery z orientácie telefónu.
addEventListener("deviceorientationabsolute", (e) => {
  if (e.alpha == null) return;
  const [a, b, g] = [e.alpha, e.beta, e.gamma].map((d) => d * Math.PI / 180);
  const east = -(Math.cos(a) * Math.sin(g) + Math.sin(a) * Math.sin(b) * Math.cos(g));
  const north = -(Math.sin(a) * Math.sin(g) - Math.cos(a) * Math.sin(b) * Math.cos(g));
  if (Math.hypot(east, north) > 0.3) heading = Math.round(Math.atan2(east, north) * 180 / Math.PI + 360) % 360;
});

// ---------- nová fotka ----------
async function makeThumb(blob) {
  try {
    const b = await createImageBitmap(blob), k = Math.min(1, 640 / Math.max(b.width, b.height));
    const c = Object.assign(document.createElement("canvas"), { width: Math.round(b.width * k), height: Math.round(b.height * k) });
    c.getContext("2d").drawImage(b, 0, 0, c.width, c.height); b.close();
    return await new Promise((r) => c.toBlob(r, "image/jpeg", 0.8));
  } catch { return null; } // napr. HEIC: originál zostáva, len bez náhľadu
}
async function add(file, fromCamera) {
  const blob = new Blob([await file.arrayBuffer()], { type: file.type || "image/jpeg" }), ex = await readExif(blob);
  const meta = { v: 1, time: ex.time || new Date(file.lastModified || Date.now()).toISOString(), lat: null, lon: null, acc: null, src: "chyba", dir: ex.dir ?? null, kind: "vyhlad", note: "" };
  if (ex.lat != null) Object.assign(meta, { lat: ex.lat, lon: ex.lon, acc: ex.acc ?? null, src: "exif" });
  const rec = { id: crypto.randomUUID(), meta, blob, thumb: await makeThumb(blob) };
  await persist(rec); recs.set(rec.id, rec); // najprv bezpečne uložiť, polohu doplniť potom
  if (fromCamera) {
    say("Fotka je uložená v telefóne. Chvíľu postoj, spresňujem polohu…");
    const f = await bestFix();
    if (f && !(meta.src === "exif" && meta.acc != null && meta.acc <= f.acc)) Object.assign(meta, { lat: f.lat, lon: f.lon, acc: Math.round(f.acc), src: "gps" });
    await persist(rec);
  }
  drawPin(rec);
  return rec;
}
const persist = ({ id, meta, blob, thumb }) => queue.put({ id, meta, blob, thumb });

async function onFiles(input, fromCamera) {
  const files = [...input.files]; input.value = ""; if (!files.length) return;
  if (sel) close();
  $("nav").classList.add("busy");
  let last = null, bad = 0;
  for (const f of files) try { last = await add(f, fromCamera); } catch (e) { bad++; console.error(e); say(`Fotku sa nepodarilo uložiť: ${e.message}`); }
  $("nav").classList.remove("busy"); status();
  if (!bad) say("");
  if (last) show(files.length > 1 ? [...recs.values()].find((r) => r.meta.lat == null) || last : last);
}
$("#cam").onclick = () => { shotAt = Date.now(); };
$("#cam").onchange = (e) => onFiles(e.target, true);
$("#gal").onchange = (e) => onFiles(e.target, false);

// ---------- karta fotky ----------
function describe() {
  const m = draft;
  $("#where").textContent = m.lat == null ? "Fotka nemá polohu. Ťukni do mapy, kde vznikla." : `${new Date(m.time).toLocaleString("sk")} · ${SRC[m.src] || ""}${m.acc ? ` ± ${Math.round(m.acc)} m` : ""}`;
  $("#dirOut").textContent = m.dir == null ? "neurčený" : `${m.dir}° ${["S", "SV", "V", "JV", "J", "JZ", "Z", "SZ"][Math.round(m.dir / 45) % 8]}`;
  $("#dir").value = m.dir ?? 0;
}
async function show(rec) {
  if (sel) close();
  sel = rec; draft = { ...rec.meta };
  $("#kind").value = draft.kind || "ine"; $("#note").value = draft.note || "";
  $("#card").hidden = false; describe(); drawPin(rec); map.resize();
  if (draft.lat != null) map.easeTo({ center: [draft.lon, draft.lat], zoom: Math.max(17, map.getZoom()) });
  try {
    const b = rec.thumb || (rec.thumb = await drive.thumb(rec));
    if (sel !== rec) return;
    imgUrl = URL.createObjectURL(b); $("#img").src = imgUrl; $("#img").alt = "Vybraná fotka";
  } catch (e) { say(`Náhľad sa nenačítal: ${e.message}`); }
}
function close() {
  const r = sel; sel = draft = null;
  $("#card").hidden = true; $("#img").removeAttribute("src"); $("#img").alt = "";
  if (imgUrl) URL.revokeObjectURL(imgUrl); imgUrl = null;
  if (r && recs.has(r.id)) drawPin(r); map.resize();
}
$("#close").onclick = close;
$("#dir").oninput = (e) => { draft.dir = +e.target.value; describe(); drawPin(sel); };
$("#aim").onclick = () => { if (heading == null) return say("Kompas nie je dostupný, nastav smer posuvníkom."); draft.dir = heading; describe(); drawPin(sel); };
$("#save").onclick = async () => {
  const rec = sel, next = { ...draft, kind: $("#kind").value, note: $("#note").value.trim() };
  $("#save").disabled = true;
  try {
    if (rec.busy) throw new Error("fotka sa práve nahráva, skús o chvíľu");
    if (rec.fileId) await drive.saveMeta({ ...rec, meta: next }); else await persist({ ...rec, meta: next });
    rec.meta = next; say(""); close(); sync();
  } catch (e) { say(`Neuložené: ${e.message}`); status(); } finally { $("#save").disabled = false; }
};
$("#remove").onclick = async () => {
  const rec = sel;
  if (rec.busy) return say("Fotka sa práve nahráva, skús o chvíľu.");
  if (!confirm(rec.fileId ? "Presunúť fotku do koša na Disku?" : "Fotka ešte nie je na Disku. Naozaj ju zmazať natrvalo?")) return;
  try { if (rec.fileId) await drive.trash(rec); else await queue.del(rec.id); recs.delete(rec.id); rec.marker?.remove(); close(); status(); }
  catch (e) { say(`Nezmazané: ${e.message}`); }
};

// ---------- nahrávanie ----------
const waiting = () => [...recs.values()].filter((r) => !r.fileId);
function status() {
  const n = waiting().length;
  $("#sync").textContent = syncing ? `Nahrávam ${n}…` : !drive.signedIn() ? `Prihlásiť${n ? ` (${n})` : ""}` : n ? `Nahrať ${n}` : "Uložené";
}
async function sync() {
  if (syncing || !drive.signedIn()) return status();
  syncing = true; status();
  try {
    for (const rec of waiting()) {
      if (rec === sel) continue; // rozpracovaná karta sa nahrá po uložení
      rec.busy = true;
      try { await drive.upload(rec); } finally { rec.busy = false; }
      rec.uploaded = true; status();
    }
    const remote = await drive.list(), ids = new Set(remote.map((r) => r.id));
    for (const r of remote) {
      const old = recs.get(r.id);
      if (old?.uploaded) { await queue.del(r.id); old.blob = null; old.uploaded = false; }
      if (old === sel && old) continue;
      const rec = Object.assign(old || {}, r); recs.set(r.id, rec); drawPin(rec);
    }
    for (const r of [...recs.values()]) if (r.fileId && !ids.has(r.id) && r !== sel) { r.marker?.remove(); recs.delete(r.id); }
    say("");
  } catch (e) { say(`Nahrávanie sa zastavilo, fotky zostávajú v telefóne. ${e.message}`); }
  syncing = false; status();
}
$("#sync").onclick = async () => {
  try { if (!drive.signedIn()) await drive.signIn(); } catch (e) { return say(`Neprihlásené: ${e.message}`); }
  sync();
};
addEventListener("online", sync);
addEventListener("beforeunload", (e) => { if (syncing) e.preventDefault(); });

// ---------- štart ----------
navigator.storage?.persist?.();
drive.prepare().catch(() => {});
for (const r of await queue.all()) { recs.set(r.id, r); drawPin(r); }
status();
if (waiting().length) say(`V telefóne čaká fotiek: ${waiting().length}. Prihlás sa, aby sa nahrali.`);
