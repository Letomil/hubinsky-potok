// Fronta fotiek v telefóne (IndexedDB). Fotka sa z nej maže až po potvrdenom nahratí na Disk.
const open = () => new Promise((res, rej) => {
  const r = indexedDB.open("hubinsky-potok-foto", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("fotky", { keyPath: "id" });
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
async function tx(mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction("fotky", mode), rq = fn(t.objectStore("fotky"));
    t.oncomplete = () => { db.close(); res(rq.result); };
    t.onerror = t.onabort = () => { db.close(); rej(t.error || new Error("Úložisko telefónu odmietlo zápis")); };
  });
}
export const all = () => tx("readonly", (s) => s.getAll());
export const put = (rec) => tx("readwrite", (s) => s.put(rec));
export const del = (id) => tx("readwrite", (s) => s.delete(id));
