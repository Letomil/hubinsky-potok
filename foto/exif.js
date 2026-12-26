// Poloha, smer a čas z EXIF v JPEG. Android polohu pri výbere z galérie často odstráni, potom vráti len to, čo zostalo.
export async function readExif(blob) {
  const out = {};
  try {
    const v = new DataView(await blob.slice(0, 256 * 1024).arrayBuffer());
    if (v.getUint16(0) !== 0xffd8) return out;
    let p = 2;
    while (p + 4 < v.byteLength) {
      const mark = v.getUint16(p), len = v.getUint16(p + 2);
      if (mark === 0xffe1 && v.getUint32(p + 4) === 0x45786966) return parse(v, p + 10, out);
      if ((mark & 0xff00) !== 0xff00 || mark === 0xffda) break;
      p += 2 + len;
    }
  } catch (e) { console.warn("EXIF sa nedá prečítať", e); }
  return out;
}

function parse(v, base, out) {
  const le = v.getUint16(base) === 0x4949;
  const u16 = (o) => v.getUint16(base + o, le), u32 = (o) => v.getUint32(base + o, le);
  const ifd = (o) => {
    const tags = {};
    for (let n = 0, c = u16(o); n < c; n++) {
      const e = o + 2 + n * 12, type = u16(e + 2), count = u32(e + 4);
      const size = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8 }[type] || 1;
      tags[u16(e)] = { type, count, at: size * count > 4 ? u32(e + 8) : e + 8 };
    }
    return tags;
  };
  const text = (t) => { let s = ""; for (let i = 0; i < t.count; i++) { const c = v.getUint8(base + t.at + i); if (!c) break; s += String.fromCharCode(c); } return s; };
  const rat = (t, i = 0) => u32(t.at + 8 * i) / u32(t.at + 8 * i + 4);
  const root = ifd(u32(4));
  if (root[0x8769]) {
    const t = ifd(u32(root[0x8769].at))[0x9003];
    const m = t && /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(text(t));
    if (m) out.time = new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).toISOString();
  }
  if (root[0x8825]) {
    const g = ifd(u32(root[0x8825].at));
    const deg = (t, ref, neg) => (rat(t, 0) + rat(t, 1) / 60 + rat(t, 2) / 3600) * (ref && text(ref)[0] === neg ? -1 : 1);
    if (g[2] && g[4]) {
      const lat = deg(g[2], g[1], "S"), lon = deg(g[4], g[3], "W");
      if (isFinite(lat) && isFinite(lon) && (lat || lon)) { out.lat = lat; out.lon = lon; } // 0,0 = odstránená poloha
    }
    if (g[17] && isFinite(rat(g[17]))) out.dir = Math.round(rat(g[17])) % 360;
    if (g[31] && isFinite(rat(g[31]))) out.acc = rat(g[31]);
  }
  return out;
}
