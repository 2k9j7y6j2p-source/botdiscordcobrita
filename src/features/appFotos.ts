import type { Db } from '../db.js';
import { nameKey } from './habbletLinks.js';

/** Foto do Discord de quem fala no chat do app, já em base64 (o hotel só deixa mostrar imagens desenhadas pelo script). */
export interface FotoFontes {
  /** URL do avatar (PNG pequeno) do membro ou utilizador do Discord, ou null. */
  avatarUrl: (discordId: string) => Promise<string | null>;
  /** Baixa a imagem. */
  baixar: (url: string) => Promise<Uint8Array | null>;
}

const VALIDADE_MS = 30 * 60_000;
const MAX_BYTES = 16_000;
const MAX_NICKS = 25;
const DISCORD_ID = /^\d{15,22}$/;

export class AppFotos {
  private cache = new Map<string, { foto: string | null; em: number }>();
  private aCaminho = new Map<string, Promise<string | null>>();

  constructor(private readonly db: Db, private readonly fontes: FotoFontes, private readonly now: () => number = Date.now) {}

  /** Conta do Discord do nick: o "meu Discord" do app, depois o /meunick ou /darnick, depois o /vincular. */
  discordDe(nick: string): string | null {
    // primeiro o que a própria pessoa escolheu dentro do jogo (🎙 meu Discord), depois o /meunick ou /darnick
    const voz = this.db.prepare('SELECT discord_id FROM app_voice_ids WHERE ident = ?').get(`nick:${nick.toLowerCase()}`) as { discord_id: string } | undefined;
    if (voz && DISCORD_ID.test(voz.discord_id)) return voz.discord_id;
    const link = this.db.prepare('SELECT discord_id FROM habblet_links WHERE habblet_name_key = ?').get(nameKey(nick)) as { discord_id: string } | undefined;
    if (link && DISCORD_ID.test(link.discord_id)) return link.discord_id;
    const app = this.db.prepare('SELECT discord_id FROM app_links WHERE nick = ? COLLATE NOCASE ORDER BY em DESC').all(nick) as { discord_id: string }[];
    const real = app.find((r) => DISCORD_ID.test(r.discord_id));
    return real ? real.discord_id : null;
  }

  async foto(nick: string): Promise<string | null> {
    const k = nick.toLowerCase();
    const c = this.cache.get(k);
    if (c && this.now() - c.em < VALIDADE_MS) return c.foto;
    const indo = this.aCaminho.get(k);
    if (indo) return indo;
    const p = (async () => {
      let foto: string | null = null;
      try {
        const id = this.discordDe(nick);
        const url = id ? await this.fontes.avatarUrl(id) : null;
        const bytes = url ? await this.fontes.baixar(url) : null;
        if (bytes && bytes.length > 0 && bytes.length <= MAX_BYTES) foto = Buffer.from(bytes).toString('base64');
      } catch {
        foto = null;
      }
      this.cache.set(k, { foto, em: this.now() });
      if (this.cache.size > 500) this.cache.delete(this.cache.keys().next().value as string);
      return foto;
    })();
    this.aCaminho.set(k, p);
    try { return await p; } finally { this.aCaminho.delete(k); }
  }

  /** Põe a foto na primeira mensagem de cada pessoa (o script guarda e usa nas outras). */
  async anexar<T extends { nick: string }>(msgs: T[]): Promise<(T & { foto?: string })[]> {
    const nicks = [...new Set(msgs.map((m) => m.nick.toLowerCase()))].slice(0, MAX_NICKS);
    const fotos = new Map(await Promise.all(nicks.map(async (n) => [n, await this.foto(n)] as const)));
    const vistos = new Set<string>();
    return msgs.map((m) => {
      const k = m.nick.toLowerCase();
      const f = fotos.get(k);
      if (!f || vistos.has(k)) return m;
      vistos.add(k);
      return { ...m, foto: f };
    });
  }
}
