import { createHash } from 'node:crypto';
import type { Db } from '../db.js';
import { cleanChatText } from './appChat.js';
import type { Conta } from './appPrivate.js';

/**
 * 👑 VIP do app (čøbřǎ ťööłs): quem pode usar as ferramentas VIP, pelo nick do hotel.
 * Só a pessoa dona do servidor do Discord dá e tira VIP: ela liga o app com /vincular CÓDIGO e o bot confere o dono do servidor.
 * A lista pública leva só o SHA-256 de cada nick: o app compara com o próprio nick, sem dizer ao servidor quem está usando.
 */
export interface Vip {
  nick: string;
  /** Até quando vale (ms). 0 = sem prazo. */
  ate: number;
  em: number;
}

export type VipErro = 'nao_vinculado' | 'nao_dono' | 'nick' | 'dias' | 'cheio' | 'lista';

export const VIP_LIMITS = { dias: 3650, total: 5000 } as const;

const DIA = 86_400_000;

/** Igual no app: sem espaços nas pontas, minúsculas e sem o @ da frente. */
export const vipNick = (nick: string): string => nick.trim().toLowerCase().replace(/^@/, '');
export const vipHash = (nick: string): string => createHash('sha256').update(vipNick(nick)).digest('hex');

export class AppVip {
  constructor(
    private readonly db: Db,
    private readonly ehDono: (discordId: string) => Promise<boolean>,
    private readonly antigos: (() => Promise<unknown>) | null = null,
    private readonly now: () => number = Date.now,
  ) {}

  /** { sha256(nick): até quando (0 = sem prazo) }, só os que ainda valem. */
  publico(): Record<string, number> {
    return Object.fromEntries(this.lista().filter((v) => !v.ate || v.ate > this.now()).map((v) => [vipHash(v.nick), v.ate]));
  }

  lista(): Vip[] {
    return this.db.prepare('SELECT nick, ate, em FROM app_vip ORDER BY em DESC, chave').all() as unknown as Vip[];
  }

  /** null = pode; senão, o motivo. Quem entrou só pelo nick (sem Discord) nunca pode. */
  async barrado(conta: Conta | null): Promise<VipErro | null> {
    if (!conta || !/^\d{15,22}$/.test(conta.discordId)) return 'nao_vinculado';
    return (await this.ehDono(conta.discordId).catch(() => false)) ? null : 'nao_dono';
  }

  dar(nickBruto: unknown, diasBruto: unknown): { ok: true; vip: Vip } | { ok: false; erro: VipErro } {
    const nick = this.nick(nickBruto);
    if (!nick) return { ok: false, erro: 'nick' };
    const dias = typeof diasBruto === 'number' ? diasBruto : Number.NaN;
    if (!Number.isInteger(dias) || dias < 0 || dias > VIP_LIMITS.dias) return { ok: false, erro: 'dias' };
    return this.guardar(nick, dias ? this.now() + dias * DIA : 0);
  }

  tirar(nickBruto: unknown): { ok: true } | { ok: false; erro: VipErro } {
    const nick = this.nick(nickBruto);
    if (!nick) return { ok: false, erro: 'nick' };
    this.db.prepare('DELETE FROM app_vip WHERE chave = ?').run(vipNick(nick));
    return { ok: true };
  }

  /** Traz quem já tinha VIP na lista antiga (vip-users.json do GitHub), com o prazo que tinha. Não mexe em quem já está aqui. */
  async importar(): Promise<{ ok: true; novos: number } | { ok: false; erro: VipErro }> {
    const bruto = (await this.antigos?.().catch(() => null)) as { users?: Record<string, { status?: unknown; expires?: unknown }> } | null | undefined;
    if (!bruto || typeof bruto.users !== 'object' || !bruto.users) return { ok: false, erro: 'lista' };
    let novos = 0;
    for (const [bruta, v] of Object.entries(bruto.users)) {
      const nick = this.nick(bruta);
      const ate = v?.expires === null ? 0 : Date.parse(String(v?.expires));
      if (!nick || v?.status !== 'vip' || Number.isNaN(ate) || (ate && ate <= this.now())) continue;
      if (this.db.prepare('SELECT 1 FROM app_vip WHERE chave = ?').get(vipNick(nick))) continue;
      if (this.guardar(nick, ate).ok) novos++;
    }
    return { ok: true, novos };
  }

  private nick(bruto: unknown): string | null {
    const nick = cleanChatText(bruto, 40);
    return nick && !/\s/.test(nick) && vipNick(nick) ? nick : null;
  }

  private guardar(nick: string, ate: number): { ok: true; vip: Vip } | { ok: false; erro: VipErro } {
    const chave = vipNick(nick);
    const total = (this.db.prepare('SELECT COUNT(*) AS n FROM app_vip WHERE chave <> ?').get(chave) as { n: number }).n;
    if (total >= VIP_LIMITS.total) return { ok: false, erro: 'cheio' };
    const vip: Vip = { nick, ate, em: this.now() };
    this.db.prepare('INSERT INTO app_vip (chave, nick, ate, em) VALUES (?, ?, ?, ?) ON CONFLICT(chave) DO UPDATE SET nick = excluded.nick, ate = excluded.ate, em = excluded.em')
      .run(chave, nick, vip.ate, vip.em);
    return { ok: true, vip };
  }
}

/** A lista antiga, do repositório do app (endereços fixos: o nome novo e o de antes da mudança). */
export async function vipAntigos(): Promise<unknown> {
  let status = 0;
  for (const repo of ['CobraTools', 'copiador-de-quarto']) {
    const r = await fetch(`https://raw.githubusercontent.com/2k9j7y6j2p-source/${repo}/main/vip-users.json`, { signal: AbortSignal.timeout(10_000) });
    if (r.ok) return r.json();
    status = r.status;
  }
  throw new Error(`vip-users.json: HTTP ${status}`);
}
