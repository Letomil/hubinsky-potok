// Náhrada Disku na skúšanie na localhoste (?demo). Nič nikam neposiela, po obnovení stránky sa vyprázdni.
let on = false; const files = new Map();
export const signedIn = () => on;
export const prepare = async () => {};
export const signIn = async () => { on = true; };
export async function upload(r) { if (window.demoFail) throw new Error("skúšobný výpadok"); files.set(r.id, { id: r.id, meta: { ...r.meta }, fileId: `d-${r.id}`, thumbBlob: r.thumb }); }
export const list = async () => [...files.values()].map(({ thumbBlob, ...r }) => ({ ...r, meta: { ...r.meta } }));
export const saveMeta = async (r) => { files.get(r.id).meta = { ...r.meta }; };
export const thumb = async (r) => files.get(r.id).thumbBlob;
export const trash = async (r) => { files.delete(r.id); };
