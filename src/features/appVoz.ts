import { randomBytes } from 'node:crypto';

/**
 * 🎙 Voz própria do chat do app (sem Discord).
 * O áudio vai direto entre os navegadores (WebRTC); o bot só apresenta as pessoas umas às outras (os "sinais")
 * e guarda quem está em cada sala. Tudo na memória: se o bot reiniciar, cada janela volta a entrar sozinha.
 */
export type SinalTipo = 'offer' | 'answer' | 'ice';
export interface Sinal { de: string; tipo: SinalTipo; dados: string }
interface Pessoa { pid: string; nick: string; sessao: string; visto: number; fila: Sinal[] }
interface Ticket { nick: string; sala: string; expira: number }
export type VozErro = 'ticket' | 'sala' | 'cheia' | 'sessao' | 'sinal';

export const VOZ_LIMITES = { pessoas: 10, fila: 400, dados: 20_000, ticketMs: 2 * 60_000, sumiuMs: 15_000 };
const SALA = /^(geral|g\d{1,9})$/;
const id = (n = 16) => randomBytes(n).toString('hex');

export class AppVoz {
  private tickets = new Map<string, Ticket>();
  private salas = new Map<string, Map<string, Pessoa>>();
  private sessoes = new Map<string, { sala: string; pid: string }>();

  constructor(private readonly now: () => number = Date.now) {}

  static salaValida(sala: unknown): sala is string { return typeof sala === 'string' && SALA.test(sala); }

  /** Ingresso de uso único (2 min) para a janelinha de voz entrar com o nick do jogo. */
  ticket(nick: string, sala: string): string {
    this.limpar();
    const t = id(24);
    this.tickets.set(t, { nick, sala, expira: this.now() + VOZ_LIMITES.ticketMs });
    return t;
  }

  entrar(ticket: unknown): { ok: true; sessao: string; pid: string; nick: string; sala: string; participantes: { pid: string; nick: string }[] } | { ok: false; erro: VozErro } {
    this.limpar();
    const t = typeof ticket === 'string' ? this.tickets.get(ticket) : undefined;
    if (!t || t.expira < this.now()) return { ok: false, erro: 'ticket' };
    this.tickets.delete(ticket as string);
    const sala = this.salas.get(t.sala) ?? new Map<string, Pessoa>();
    // a mesma pessoa abrindo de novo: a janela antiga sai
    for (const p of sala.values()) if (p.nick.toLowerCase() === t.nick.toLowerCase()) this.tirar(t.sala, p.pid);
    if (sala.size >= VOZ_LIMITES.pessoas) return { ok: false, erro: 'cheia' };
    const pessoa: Pessoa = { pid: id(6), nick: t.nick, sessao: id(24), visto: this.now(), fila: [] };
    const outros = [...sala.values()].map((p) => ({ pid: p.pid, nick: p.nick }));
    sala.set(pessoa.pid, pessoa);
    this.salas.set(t.sala, sala);
    this.sessoes.set(pessoa.sessao, { sala: t.sala, pid: pessoa.pid });
    return { ok: true, sessao: pessoa.sessao, pid: pessoa.pid, nick: t.nick, sala: t.sala, participantes: outros };
  }

  private quem(sessao: unknown): { sala: Map<string, Pessoa>; eu: Pessoa; nome: string } | null {
    const s = typeof sessao === 'string' ? this.sessoes.get(sessao) : undefined;
    const sala = s && this.salas.get(s.sala);
    const eu = s && sala?.get(s.pid);
    return s && sala && eu ? { sala, eu, nome: s.sala } : null;
  }

  sinal(sessao: unknown, para: unknown, tipo: unknown, dados: unknown): { ok: true } | { ok: false; erro: VozErro } {
    const q = this.quem(sessao);
    if (!q) return { ok: false, erro: 'sessao' };
    q.eu.visto = this.now();
    const alvo = typeof para === 'string' ? q.sala.get(para) : undefined;
    if (!alvo || alvo === q.eu) return { ok: false, erro: 'sinal' };
    if (tipo !== 'offer' && tipo !== 'answer' && tipo !== 'ice') return { ok: false, erro: 'sinal' };
    if (typeof dados !== 'string' || dados.length > VOZ_LIMITES.dados) return { ok: false, erro: 'sinal' };
    if (alvo.fila.length >= VOZ_LIMITES.fila) alvo.fila.shift();
    alvo.fila.push({ de: q.eu.pid, tipo, dados });
    return { ok: true };
  }

  /** Chamado pela janelinha a cada instante: quem está na sala e os sinais que chegaram para mim. */
  eventos(sessao: unknown): { ok: true; participantes: { pid: string; nick: string }[]; sinais: Sinal[] } | { ok: false; erro: VozErro } {
    this.limpar();
    const q = this.quem(sessao);
    if (!q) return { ok: false, erro: 'sessao' };
    q.eu.visto = this.now();
    const sinais = q.eu.fila.splice(0);
    return { ok: true, participantes: [...q.sala.values()].filter((p) => p !== q.eu).map((p) => ({ pid: p.pid, nick: p.nick })), sinais };
  }

  sair(sessao: unknown): void {
    const s = typeof sessao === 'string' ? this.sessoes.get(sessao) : undefined;
    if (s) this.tirar(s.sala, s.pid);
  }

  /** Para o jogo: quantas pessoas e quem está na voz de cada sala. */
  resumo(sala: string): { total: number; nomes: string[] } {
    this.limpar();
    const nomes = [...(this.salas.get(sala)?.values() ?? [])].map((p) => p.nick);
    return { total: nomes.length, nomes: nomes.slice(0, 12) };
  }

  private tirar(nomeSala: string, pid: string): void {
    const sala = this.salas.get(nomeSala);
    const p = sala?.get(pid);
    if (!sala || !p) return;
    sala.delete(pid);
    this.sessoes.delete(p.sessao);
    if (sala.size === 0) this.salas.delete(nomeSala);
  }

  private limpar(): void {
    const agora = this.now();
    for (const [t, v] of this.tickets) if (v.expira < agora) this.tickets.delete(t);
    for (const [nome, sala] of this.salas) for (const p of [...sala.values()]) if (agora - p.visto > VOZ_LIMITES.sumiuMs) this.tirar(nome, p.pid);
  }
}
