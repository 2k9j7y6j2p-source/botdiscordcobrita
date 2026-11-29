import { inflateSync } from 'node:zlib';

/** Imagem RGBA 8 bits por canal. */
export interface Rgba { w: number; h: number; px: Uint8Array }

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function isPng(buf: Buffer): boolean {
  return buf.length > 8 && buf.subarray(0, 8).equals(SIG);
}

/** Lê PNG de 8 bits sem entrelaçamento: RGB, RGBA, tons de cinza (com ou sem alfa) e paleta. */
export function decodePng(buf: Buffer): Rgba {
  if (!isPng(buf)) throw new Error('não é um PNG');
  let o = 8, w = 0, h = 0, depth = 0, ct = 0, interlace = 0;
  let palette: Buffer | null = null, trns: Buffer | null = null;
  const idat: Buffer[] = [];
  while (o + 8 <= buf.length) {
    const len = buf.readUInt32BE(o), type = buf.toString('ascii', o + 4, o + 8), data = buf.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]!; ct = data[9]!; interlace = data[12]!; }
    else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    o += 12 + len;
  }
  if (depth !== 8 || interlace !== 0) throw new Error(`PNG não suportado (bits ${depth}, entrelaçado ${interlace})`);
  const ch = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[ct];
  if (!ch) throw new Error(`PNG com tipo de cor ${ct} não suportado`);
  const raw = inflateSync(Buffer.concat(idat)), stride = w * ch, px = new Uint8Array(w * h * 4);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]!, line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), cur = new Uint8Array(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? cur[x - ch]! : 0, b = prev[x]!, c = x >= ch ? prev[x - ch]! : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      cur[x] = (line[x]! + pred) & 255;
    }
    for (let x = 0; x < w; x++) {
      const k = (y * w + x) * 4, s = x * ch;
      if (ct === 6) { px[k] = cur[s]!; px[k + 1] = cur[s + 1]!; px[k + 2] = cur[s + 2]!; px[k + 3] = cur[s + 3]!; }
      else if (ct === 2) { px[k] = cur[s]!; px[k + 1] = cur[s + 1]!; px[k + 2] = cur[s + 2]!; px[k + 3] = 255; }
      else if (ct === 0) { px[k] = px[k + 1] = px[k + 2] = cur[s]!; px[k + 3] = 255; }
      else if (ct === 4) { px[k] = px[k + 1] = px[k + 2] = cur[s]!; px[k + 3] = cur[s + 1]!; }
      else { const i = cur[s]!; px[k] = palette?.[i * 3] ?? 0; px[k + 1] = palette?.[i * 3 + 1] ?? 0; px[k + 2] = palette?.[i * 3 + 2] ?? 0; px[k + 3] = trns && i < trns.length ? trns[i]! : 255; }
    }
    prev = cur;
  }
  return { w, h, px };
}
