// Google Disk pre fotky. Oprávnenie drive.file: stránka vidí len súbory, ktoré sama vytvorila.
const CLIENT = "372262737077-d0ev6s6vu5pmmraggss6s7ur6rkvjeq0.apps.googleusercontent.com"; // spoločný klient pre letomil.github.io
const SCOPE = "https://www.googleapis.com/auth/drive.file";
const API = "https://www.googleapis.com/drive/v3/files", UP = "https://www.googleapis.com/upload/drive/v3/files";
const APP = "hubinsky-potok-foto", FOLDER = "Hubinský potok – fotky";
let token = null, exp = 0, folder = null;
export class AuthError extends Error {}
export const signedIn = () => !!token && Date.now() < exp;

// Knižnica sa načíta vopred, aby sa okno prihlásenia otvorilo priamo z ťuknutia.
export const prepare = () => window.google?.accounts?.oauth2 ? Promise.resolve() : new Promise((res, rej) => {
  const s = document.createElement("script");
  s.src = "https://accounts.google.com/gsi/client"; s.onload = res;
  s.onerror = () => { s.remove(); rej(new Error("Prihlásenie Google sa nenačítalo, skontroluj signál")); };
  document.head.append(s);
});
export async function signIn() {
  await prepare();
  await new Promise((res, rej) => google.accounts.oauth2.initTokenClient({
    client_id: CLIENT, scope: SCOPE, include_granted_scopes: false,
    callback: (r) => {
      if (r.error) return rej(new AuthError(r.error));
      if (!google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) return rej(new AuthError("Chýba súhlas so zápisom na Disk"));
      token = r.access_token; exp = Date.now() + (r.expires_in - 60) * 1000; res();
    },
    error_callback: (e) => rej(new AuthError(e.type === "popup_closed" ? "Prihlásenie bolo zatvorené" : e.type)),
  }).requestAccessToken({ prompt: "" }));
}
async function call(url, opts = {}) {
  if (!signedIn()) throw new AuthError("Prihlásenie vypršalo");
  const r = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${token}`, ...opts.headers } });
  if (r.status === 401) { token = null; throw new AuthError("Prihlásenie vypršalo"); }
  if (!r.ok) throw new Error(`Disk ${r.status}: ${(await r.text()).slice(0, 160)}`);
  return r;
}
const json = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
async function find(q, fields) {
  const out = []; let pageToken = "";
  do {
    const j = await (await call(`${API}?${new URLSearchParams({ q: `${q} and trashed=false`, fields: `nextPageToken,files(${fields})`, pageSize: "200", ...(pageToken && { pageToken }) })}`)).json();
    out.push(...j.files); pageToken = j.nextPageToken;
  } while (pageToken);
  return out;
}
const has = (k, v) => `appProperties has { key='${k}' and value='${v}' }`;
async function folderId() {
  if (folder) return folder;
  const f = (await find(has("app", `${APP}-priecinok`), "id"))[0];
  folder = f ? f.id : (await (await call(`${API}?fields=id`, json("POST", { name: FOLDER, mimeType: "application/vnd.google-apps.folder", appProperties: { app: `${APP}-priecinok` } }))).json()).id;
  return folder;
}
async function uploadOne(blob, name, props, description) {
  // pri opakovaní po výpadku sa súbor nenahrá druhýkrát
  const old = (await find(`${has("foto", props.foto)} and ${has("druh", props.druh)}`, "id,size"))[0];
  if (old && Number(old.size) === blob.size) return old.id;
  const start = await call(`${UP}?uploadType=resumable&fields=id,size`, {
    ...json("POST", { name, parents: [await folderId()], description, appProperties: props }),
    headers: { "Content-Type": "application/json", "X-Upload-Content-Type": blob.type || "image/jpeg" },
  });
  const r = await (await call(start.headers.get("Location"), { method: "PUT", body: blob })).json();
  if (Number(r.size) !== blob.size) throw new Error("Fotka sa nahrala neúplná");
  return r.id;
}
export async function upload(rec) {
  const base = `${rec.meta.time.slice(0, 16).replace("T", "_").replace(":", "-")}_${rec.id.slice(0, 6)}`;
  if (rec.thumb) await uploadOne(rec.thumb, `${base}_nahlad.jpg`, { app: APP, foto: rec.id, druh: "nahlad" });
  await uploadOne(rec.blob, `${base}.jpg`, { app: APP, foto: rec.id, druh: "original" }, JSON.stringify(rec.meta));
}
export async function list() {
  const files = await find(has("app", APP), "id,description,appProperties");
  const by = {};
  for (const f of files) (by[f.appProperties.foto] ||= {})[f.appProperties.druh] = f;
  return Object.entries(by).filter(([, f]) => f.original).map(([id, f]) => {
    let meta = {}; try { meta = JSON.parse(f.original.description); } catch { /* popis niekto prepísal na Disku */ }
    return { id, meta, fileId: f.original.id, thumbId: f.nahlad?.id };
  });
}
export const saveMeta = (rec) => call(`${API}/${rec.fileId}?fields=id`, json("PATCH", { description: JSON.stringify(rec.meta) }));
export const thumb = async (rec) => (await call(`${API}/${rec.thumbId || rec.fileId}?alt=media`)).blob();
export async function trash(rec) { for (const id of [rec.thumbId, rec.fileId]) if (id) await call(`${API}/${id}?fields=id`, json("PATCH", { trashed: true })); }
