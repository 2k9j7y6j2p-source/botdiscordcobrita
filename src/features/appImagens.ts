import { randomBytes } from 'node:crypto';
import type { Db } from '../db.js';

/**
 * 📷 Imagens do Chat čøbřǎ ťööłs. O hotel só deixa mostrar imagens desenhadas pelo script, por isso a imagem fica
 * guardada aqui e vai em base64 para o ajudante; no chat, a mensagem leva só a marca "[img:<id>]".
 */
export const IMG_LIMITES = { bytes: 300_000, guardar: 300, intervaloMs: 6_000, porMinuto: 6 };
export const IMG_ID = /^[0-9a-f]{16}$/;
export type ImgErro = 'imagem' | 'devagar';
const TIPOS: Record<string, (b: Uint8Array) => boolean> = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  'image/webp': (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50,
};

export const marcaImagem = (id: string) => `📷 imagem [img:${id}]`;

export class AppImagens {
  private vezes = new Map<string, number[]>();

  constructor(private readonly db: Db, private readonly now: () => number = Date.now) {
    db.exec('CREATE TABLE IF NOT EXISTS app_images (id TEXT PRIMARY KEY, sala TEXT NOT NULL, nick TEXT NOT NULL, tipo TEXT NOT NULL, dados BLOB NOT NULL, em INTEGER NOT NULL)');
  }

  guardar(input: { sala: string; nick: string; tipo: unknown; dados: unknown }): { ok: true; id: string } | { ok: false; erro: ImgErro } {
    const tipo = typeof input.tipo === 'string' ? input.tipo : '';
    const confere = TIPOS[tipo];
    if (!confere || typeof input.dados !== 'string' || input.dados.length > Math.ceil(IMG_LIMITES.bytes * 4 / 3) + 8 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.dados)) return { ok: false, erro: 'imagem' };
    const bytes = new Uint8Array(Buffer.from(input.dados, 'base64'));
    if (bytes.length < 12 || bytes.length > IMG_LIMITES.bytes || !confere(bytes)) return { ok: false, erro: 'imagem' };
    const agora = this.now();
    const k = input.nick.toLowerCase();
    const vezes = (this.vezes.get(k) ?? []).filter((t) => agora - t < 60_000);
    if ((vezes.length && agora - vezes[vezes.length - 1]! < IMG_LIMITES.intervaloMs) || vezes.length >= IMG_LIMITES.porMinuto) return { ok: false, erro: 'devagar' };
    this.vezes.set(k, [...vezes, agora]);
    const id = randomBytes(8).toString('hex');
    this.db.prepare('INSERT INTO app_images (id, sala, nick, tipo, dados, em) VALUES (?, ?, ?, ?, ?, ?)').run(id, input.sala, input.nick, tipo, bytes, agora);
    this.db.prepare('DELETE FROM app_images WHERE id NOT IN (SELECT id FROM app_images ORDER BY em DESC LIMIT ?)').run(IMG_LIMITES.guardar);
    return { ok: true, id };
  }

  ler(id: unknown): { sala: string; tipo: string; dados: string } | null {
    if (typeof id !== 'string' || !IMG_ID.test(id)) return null;
    const row = this.db.prepare('SELECT sala, tipo, dados FROM app_images WHERE id = ?').get(id) as { sala: string; tipo: string; dados: Uint8Array } | undefined;
    return row ? { sala: row.sala, tipo: row.tipo, dados: Buffer.from(row.dados).toString('base64') } : null;
  }

  apagar(id: string): void { this.db.prepare('DELETE FROM app_images WHERE id = ?').run(id); }
}
