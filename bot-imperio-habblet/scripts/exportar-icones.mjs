/**
 * Guarda os ícones oficiais dos raros (os do inventário do Habblet) em catalogo/icones/<codigo>.png,
 * no tamanho original. Entrada: o JSON gerado no navegador pelo fotos (ícones ampliados k×).
 *   node scripts/exportar-icones.mjs ~/Downloads/fotos-raros.json
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { deflateSync, inflateSync } from 'node:zlib';

function readPng(buf) {
  let o = 8, w, h, ct, idat = [];
  while (o < buf.length) { const len = buf.readUInt32BE(o), type = buf.toString('ascii', o + 4, o + 8), data = buf.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); ct = data[9]; } if (type === 'IDAT') idat.push(data); o += 12 + len; }
  const ch = ct === 6 ? 4 : 3, raw = inflateSync(Buffer.concat(idat)), stride = w * ch, img = new Uint8Array(w * h * 4); let prev = new Uint8Array(stride);
  for (let y = 0; y < h; y++) { const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), cur = new Uint8Array(stride);
    for (let x = 0; x < stride; x++) { const a = x >= ch ? cur[x - ch] : 0, b = prev[x], c = x >= ch ? prev[x - ch] : 0, p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      cur[x] = (line[x] + (f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255; }
    for (let x = 0; x < w; x++) for (let k = 0; k < 4; k++) img[(y * w + x) * 4 + k] = k < ch ? cur[x * ch + k] : 255; prev = cur; }
  return { w, h, img };
}
const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
function writePng(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h); for (let y = 0; y < h; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const fotos = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const { raros } = JSON.parse(readFileSync('catalogo/raros.json', 'utf8'));
mkdirSync('catalogo/icones', { recursive: true });
let ok = 0;
for (const r of raros) {
  const b64 = fotos[(r.imagem ?? '').split('/').pop()];
  const base = r.codigo.replace(/\*/g, '__');
  if (!b64 || !/^[\w.-]+$/.test(base)) continue;
  const { w, h, img } = readPng(Buffer.from(b64, 'base64'));
  // O navegador ampliou k× (k = floor(160 / maior lado), de 1 a 4): volta ao tamanho original.
  let k = 1;
  for (let t = 4; t >= 1; t--) { if (w % t || h % t) continue; if (Math.max(1, Math.min(4, Math.floor(160 / Math.max(w / t, h / t)))) === t) { k = t; break; } }
  const W = w / k, H = h / k, out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out.set(img.subarray(((y * k) * w + x * k) * 4, ((y * k) * w + x * k) * 4 + 4), (y * W + x) * 4);
  writeFileSync(`catalogo/icones/${base}.png`, writePng(W, H, out));
  ok++;
}
console.log(`Ícones guardados: ${ok} de ${raros.length}`);
