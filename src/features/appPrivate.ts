import { createHash, randomInt } from 'node:crypto';
import { ChannelType, MessageFlags, PermissionFlagsBits, type ChatInputCommandInteraction } from 'discord.js';
import { getGuild, type AppContext } from '../context.js';
import type { Db } from '../db.js';
import { cleanChatText } from './appChat.js';

/**
 * Chats privados do app (Script do VINIPETTER). Para ninguém fingir outro nick, cada pessoa liga o app à conta do
 * Discord: o ajudante do chat guarda uma chave secreta, o app mostra um código e a pessoa manda /vincular CÓDIGO.
 * Daí em diante a chave vale como "quem é você". Só guardamos o hash da chave.
 * Quem já vinculou cria chats, convida pelo nick do jogo (de quem também vinculou) e cada chat pode ter um canal de
 * voz privado no Discord, que só os membros veem.
 */
export interface Conta {
  discordId: string;
  nick: string;
}

export interface GrupoVoz {
  link: string;
  total: number;
}

export interface Grupo {
  id: number;
  nome: string;
  dono: boolean;
  membros: string[];
  voz: GrupoVoz | null;
  /** A mensagem mais nova (para o app contar as não lidas). */
  ultima: { id: number; nick: string } | null;
}

export interface GrupoMsg {
  id: number;
  nick: string;
  texto: string;
  em: number;
}

/** O que o Discord faz pelos chats privados (canal de voz e avisos). Sem isso, os chats funcionam sem voz. */
export interface PrivateDiscord {
  criarVoz(nome: string, membros: string[]): Promise<string | null>;
  permitir(canal: string, discordId: string): Promise<void>;
  tirar(canal: string, discordId: string): Promise<void>;
  apagarVoz(canal: string): Promise<void>;
  voz(canal: string): Promise<GrupoVoz | null>;
  avisar(discordId: string, texto: string): Promise<void>;
  /** Membros do servidor cujo nome combina com a busca (para a pessoa escolher o próprio nome, para a voz). */
  buscar(q: string): Promise<{ id: string; nome: string }[]>;
  /** Nome de um membro do servidor, ou null se não está no servidor. */
  membro(discordId: string): Promise<string | null>;
}

export type PrivErro = 'token' | 'nick' | 'discord' | 'nome' | 'texto' | 'codigo' | 'grupo' | 'dono' | 'nao_vinculado' | 'ja_membro' | 'cheio' | 'devagar';

export const PRIV_LIMITS = { codigoMin: 15, gruposPorPessoa: 20, membros: 30, guardar: 300, porPagina: 60, intervaloMs: 1000 } as const;

const TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem 0/O e 1/I, que confundem

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export class AppPrivate {
  private ultimo = new Map<string, number>();
  private pedidos = new Map<string, number[]>();

  constructor(private readonly db: Db, private readonly discord: PrivateDiscord | null, private readonly now: () => number = Date.now) {}

  /** Sem código: o app entra com o nick do hotel. A identidade fica "nick:<nick em minúsculas>". */
  entrar(input: { nick: unknown; token: unknown; ip: string }): { ok: true; conta: Conta } | { ok: false; erro: PrivErro } {
    const nick = cleanChatText(input.nick, 40);
    if (!nick) return { ok: false, erro: 'nick' };
    if (typeof input.token !== 'string' || !TOKEN_RE.test(input.token)) return { ok: false, erro: 'token' };
    const agora = this.now();
    const vezes = (this.pedidos.get(input.ip) ?? []).filter((t) => agora - t < 60_000);
    if (vezes.length >= 10) return { ok: false, erro: 'devagar' };
    this.pedidos.set(input.ip, [...vezes, agora]);
    const ident = `nick:${nick.toLowerCase()}`;
    this.db.prepare('INSERT INTO app_links (token_hash, discord_id, nick, em) VALUES (?, ?, ?, ?) ON CONFLICT(token_hash) DO UPDATE SET discord_id = excluded.discord_id, nick = excluded.nick, em = excluded.em')
      .run(hashToken(input.token), ident, nick, agora);
    // o nick (com as maiúsculas mais recentes) também nos chats onde a pessoa já está
    this.db.prepare('UPDATE app_group_members SET nick = ? WHERE discord_id = ?').run(nick, ident);
    return { ok: true, conta: { discordId: ident, nick } };
  }

  /** Conta do Discord usada para a voz: quem vinculou pelo /vincular já é a própria; quem entrou pelo nick escolhe numa lista. */
  vozId(ident: string): string | null {
    if (/^\d{15,22}$/.test(ident)) return ident;
    const row = this.db.prepare('SELECT discord_id FROM app_voice_ids WHERE ident = ?').get(ident) as { discord_id: string } | undefined;
    return row?.discord_id ?? null;
  }

  async discordNome(conta: Conta): Promise<string | null> {
    const id = this.vozId(conta.discordId);
    if (!id || !this.discord) return null;
    return this.discord.membro(id).catch(() => null);
  }

  /** Quem usa o app (para convidar), pela busca no nick. */
  pessoas(conta: Conta, q: unknown): string[] {
    const busca = typeof q === 'string' ? q.trim().toLowerCase().replace(/[%_\\]/g, '').slice(0, 40) : '';
    const rows = this.db.prepare("SELECT nick, MAX(em) AS em FROM app_links WHERE lower(nick) LIKE ? AND discord_id <> ? GROUP BY lower(nick) ORDER BY em DESC LIMIT 20")
      .all(`%${busca}%`, conta.discordId) as { nick: string }[];
    return rows.map((r) => r.nick);
  }

  async membrosDiscord(q: unknown): Promise<{ id: string; nome: string }[]> {
    const busca = typeof q === 'string' ? q.trim().slice(0, 32) : '';
    if (!busca || !this.discord) return [];
    return this.discord.buscar(busca).catch(() => []);
  }

  /** A pessoa escolhe o próprio nome do Discord: libera os canais de voz dos chats onde ela está. */
  async definirDiscord(conta: Conta, discordId: unknown): Promise<{ ok: true; nome: string } | { ok: false; erro: PrivErro }> {
    if (typeof discordId !== 'string' || !/^\d{15,22}$/.test(discordId) || !this.discord) return { ok: false, erro: 'discord' };
    const nome = await this.discord.membro(discordId).catch(() => null);
    if (!nome) return { ok: false, erro: 'discord' };
    const antes = this.vozId(conta.discordId);
    this.db.prepare('INSERT INTO app_voice_ids (ident, discord_id) VALUES (?, ?) ON CONFLICT(ident) DO UPDATE SET discord_id = excluded.discord_id').run(conta.discordId, discordId);
    const vozes = this.db.prepare('SELECT g.voz FROM app_groups g JOIN app_group_members m ON m.group_id = g.id WHERE m.discord_id = ? AND g.voz IS NOT NULL')
      .all(conta.discordId) as { voz: string }[];
    for (const { voz } of vozes) {
      if (antes && antes !== discordId) await this.discord.tirar(voz, antes).catch(() => undefined);
      await this.discord.permitir(voz, discordId).catch(() => undefined);
    }
    return { ok: true, nome };
  }

  /** O app pede um código para vincular (vale 15 min). */
  pedirCodigo(input: { nick: unknown; token: unknown; ip: string }): { ok: true; codigo: string; expira: number } | { ok: false; erro: PrivErro } {
    const nick = cleanChatText(input.nick, 40);
    if (!nick) return { ok: false, erro: 'nick' };
    if (typeof input.token !== 'string' || !TOKEN_RE.test(input.token)) return { ok: false, erro: 'token' };
    const agora = this.now();
    const vezes = (this.pedidos.get(input.ip) ?? []).filter((t) => agora - t < 60_000);
    if (vezes.length >= 5) return { ok: false, erro: 'devagar' };
    this.pedidos.set(input.ip, [...vezes, agora]);
    this.db.prepare('DELETE FROM app_link_codes WHERE expira < ? OR token_hash = ?').run(agora, hashToken(input.token));
    let codigo = '';
    do codigo = Array.from({ length: 6 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
    while (this.db.prepare('SELECT 1 FROM app_link_codes WHERE codigo = ?').get(codigo));
    const expira = agora + PRIV_LIMITS.codigoMin * 60_000;
    this.db.prepare('INSERT INTO app_link_codes (codigo, token_hash, nick, expira) VALUES (?, ?, ?, ?)').run(codigo, hashToken(input.token), nick, expira);
    return { ok: true, codigo, expira };
  }

  /** /vincular CÓDIGO no Discord: liga a chave do app à conta do Discord de quem mandou. */
  vincular(codigo: string, discordId: string): { ok: true; nick: string } | { ok: false; erro: PrivErro } {
    const c = String(codigo).trim().toUpperCase();
    const row = this.db.prepare('SELECT token_hash, nick, expira FROM app_link_codes WHERE codigo = ?').get(c) as { token_hash: string; nick: string; expira: number } | undefined;
    if (!row || row.expira < this.now()) return { ok: false, erro: 'codigo' };
    this.db.prepare('DELETE FROM app_link_codes WHERE codigo = ?').run(c);
    this.db.prepare('INSERT INTO app_links (token_hash, discord_id, nick, em) VALUES (?, ?, ?, ?) ON CONFLICT(token_hash) DO UPDATE SET discord_id = excluded.discord_id, nick = excluded.nick, em = excluded.em')
      .run(row.token_hash, discordId, row.nick, this.now());
    return { ok: true, nick: row.nick };
  }

  conta(token: unknown): Conta | null {
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
    const row = this.db.prepare('SELECT discord_id, nick FROM app_links WHERE token_hash = ?').get(hashToken(token)) as { discord_id: string; nick: string } | undefined;
    return row ? { discordId: row.discord_id, nick: row.nick } : null;
  }

  nomeGrupo(grupoId: number): string | null { return this.grupo(grupoId)?.nome ?? null; }

  /** Nome do chat privado, se a conta for membro dele (para a voz própria do app). */
  nomeSeMembro(grupoId: number, conta: Conta): string | null {
    const g = this.grupo(grupoId);
    return g && this.membro(grupoId, conta.discordId) ? g.nome : null;
  }

  private membro(grupo: number, discordId: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM app_group_members WHERE group_id = ? AND discord_id = ?').get(grupo, discordId);
  }

  private grupo(id: number): { id: number; nome: string; dono: string; voz: string | null } | undefined {
    return this.db.prepare('SELECT id, nome, dono, voz FROM app_groups WHERE id = ?').get(id) as { id: number; nome: string; dono: string; voz: string | null } | undefined;
  }

  async grupos(conta: Conta): Promise<Grupo[]> {
    const rows = this.db.prepare('SELECT g.id, g.nome, g.dono, g.voz FROM app_groups g JOIN app_group_members m ON m.group_id = g.id WHERE m.discord_id = ? ORDER BY g.id')
      .all(conta.discordId) as { id: number; nome: string; dono: string; voz: string | null }[];
    const out: Grupo[] = [];
    for (const g of rows) {
      const membros = (this.db.prepare('SELECT nick FROM app_group_members WHERE group_id = ? ORDER BY nick COLLATE NOCASE').all(g.id) as { nick: string }[]).map((m) => m.nick);
      let voz: GrupoVoz | null = null;
      if (g.voz && this.discord) voz = await this.discord.voz(g.voz).catch(() => null);
      const ultima = (this.db.prepare('SELECT id, nick FROM app_group_msgs WHERE group_id = ? ORDER BY id DESC LIMIT 1').get(g.id) as { id: number; nick: string } | undefined) ?? null;
      out.push({ id: g.id, nome: g.nome, dono: g.dono === conta.discordId, membros, voz, ultima: ultima ? { id: ultima.id, nick: ultima.nick } : null });
    }
    return out;
  }

  async criar(conta: Conta, nomeBruto: unknown): Promise<{ ok: true; grupo: number } | { ok: false; erro: PrivErro }> {
    const nome = cleanChatText(nomeBruto, 40);
    if (!nome) return { ok: false, erro: 'nome' };
    const n = (this.db.prepare('SELECT COUNT(*) AS n FROM app_groups WHERE dono = ?').get(conta.discordId) as { n: number }).n;
    if (n >= PRIV_LIMITS.gruposPorPessoa) return { ok: false, erro: 'cheio' };
    const id = Number(this.db.prepare('INSERT INTO app_groups (nome, dono, voz, em) VALUES (?, ?, NULL, ?)').run(nome, conta.discordId, this.now()).lastInsertRowid);
    this.db.prepare('INSERT INTO app_group_members (group_id, discord_id, nick) VALUES (?, ?, ?)').run(id, conta.discordId, conta.nick);
    const eu = this.vozId(conta.discordId);
    const voz = this.discord ? await this.discord.criarVoz(nome, eu ? [eu] : []).catch(() => null) : null;
    if (voz) this.db.prepare('UPDATE app_groups SET voz = ? WHERE id = ?').run(voz, id);
    return { ok: true, grupo: id };
  }

  async convidar(conta: Conta, grupoId: number, nickBruto: unknown): Promise<{ ok: true; nick: string } | { ok: false; erro: PrivErro }> {
    const g = this.grupo(grupoId);
    if (!g || !this.membro(grupoId, conta.discordId)) return { ok: false, erro: 'grupo' };
    const nick = cleanChatText(nickBruto, 40);
    if (!nick) return { ok: false, erro: 'nick' };
    // a pessoa convidada precisa ter vinculado o app (a vinculação mais nova com esse nick)
    const alvo = this.db.prepare('SELECT discord_id, nick FROM app_links WHERE nick = ? COLLATE NOCASE ORDER BY em DESC LIMIT 1').get(nick) as { discord_id: string; nick: string } | undefined;
    if (!alvo) return { ok: false, erro: 'nao_vinculado' };
    if (this.membro(grupoId, alvo.discord_id)) return { ok: false, erro: 'ja_membro' };
    const n = (this.db.prepare('SELECT COUNT(*) AS n FROM app_group_members WHERE group_id = ?').get(grupoId) as { n: number }).n;
    if (n >= PRIV_LIMITS.membros) return { ok: false, erro: 'cheio' };
    this.db.prepare('INSERT INTO app_group_members (group_id, discord_id, nick) VALUES (?, ?, ?)').run(grupoId, alvo.discord_id, alvo.nick);
    const alvoVoz = this.vozId(alvo.discord_id);
    if (this.discord && alvoVoz) {
      if (g.voz) await this.discord.permitir(g.voz, alvoVoz).catch(() => undefined);
      await this.discord.avisar(alvoVoz, `🔒 **${conta.nick}** te colocou no chat privado **${g.nome}** do Script do VINIPETTER. Abra o 💬 Chat no jogo para conversar.`).catch(() => undefined);
    }
    return { ok: true, nick: alvo.nick };
  }

  /** Sai do chat. Se for quem criou, o chat é apagado (com o canal de voz). */
  async sair(conta: Conta, grupoId: number): Promise<{ ok: true; apagado: boolean } | { ok: false; erro: PrivErro }> {
    const g = this.grupo(grupoId);
    if (!g || !this.membro(grupoId, conta.discordId)) return { ok: false, erro: 'grupo' };
    const restam = (this.db.prepare('SELECT COUNT(*) AS n FROM app_group_members WHERE group_id = ?').get(grupoId) as { n: number }).n - 1;
    if (g.dono === conta.discordId || restam <= 0) {
      this.db.prepare('DELETE FROM app_group_members WHERE group_id = ?').run(grupoId);
      this.db.prepare('DELETE FROM app_group_msgs WHERE group_id = ?').run(grupoId);
      this.db.prepare('DELETE FROM app_groups WHERE id = ?').run(grupoId);
      if (g.voz && this.discord) await this.discord.apagarVoz(g.voz).catch(() => undefined);
      return { ok: true, apagado: true };
    }
    this.db.prepare('DELETE FROM app_group_members WHERE group_id = ? AND discord_id = ?').run(grupoId, conta.discordId);
    const minhaVoz = this.vozId(conta.discordId);
    if (g.voz && this.discord && minhaVoz) await this.discord.tirar(g.voz, minhaVoz).catch(() => undefined);
    return { ok: true, apagado: false };
  }

  enviar(conta: Conta, grupoId: number, textoBruto: unknown): { ok: true; mensagem: GrupoMsg } | { ok: false; erro: PrivErro } {
    if (!this.grupo(grupoId) || !this.membro(grupoId, conta.discordId)) return { ok: false, erro: 'grupo' };
    const texto = cleanChatText(textoBruto, 250);
    if (!texto) return { ok: false, erro: 'texto' };
    const agora = this.now();
    if (agora - (this.ultimo.get(conta.discordId) ?? 0) < PRIV_LIMITS.intervaloMs) return { ok: false, erro: 'devagar' };
    this.ultimo.set(conta.discordId, agora);
    const id = Number(this.db.prepare('INSERT INTO app_group_msgs (group_id, nick, texto, em) VALUES (?, ?, ?, ?)').run(grupoId, conta.nick, texto, agora).lastInsertRowid);
    this.db.prepare('DELETE FROM app_group_msgs WHERE group_id = ? AND id NOT IN (SELECT id FROM app_group_msgs WHERE group_id = ? ORDER BY id DESC LIMIT ?)')
      .run(grupoId, grupoId, PRIV_LIMITS.guardar);
    return { ok: true, mensagem: { id, nick: conta.nick, texto, em: agora } };
  }

  mensagens(conta: Conta, grupoId: number, desde: number): { ok: true; mensagens: GrupoMsg[] } | { ok: false; erro: PrivErro } {
    if (!this.grupo(grupoId) || !this.membro(grupoId, conta.discordId)) return { ok: false, erro: 'grupo' };
    const lim = PRIV_LIMITS.porPagina;
    const rows = Number.isInteger(desde) && desde > 0
      ? this.db.prepare('SELECT id, nick, texto, em FROM app_group_msgs WHERE group_id = ? AND id > ? ORDER BY id LIMIT ?').all(grupoId, desde, lim)
      : (this.db.prepare('SELECT id, nick, texto, em FROM app_group_msgs WHERE group_id = ? ORDER BY id DESC LIMIT ?').all(grupoId, lim) as unknown[]).reverse();
    return { ok: true, mensagens: rows as unknown as GrupoMsg[] };
  }
}

/** Canais de voz privados e avisos por mensagem privada, pelo Discord. */
export function privateDiscord(ctx: AppContext): PrivateDiscord {
  const canal = async (id: string) => {
    const guild = await getGuild(ctx);
    const c = await guild.channels.fetch(id).catch(() => null);
    return c?.isVoiceBased() ? c : null;
  };
  const pode = { ViewChannel: true, Connect: true, Speak: true };
  return {
    async criarVoz(nome, membros) {
      const categoria = ctx.settings.get('app_chat_private_category_id');
      if (!categoria) return null;
      const guild = await getGuild(ctx);
      const c = await guild.channels.create({
        name: `🔒 ${nome}`.slice(0, 90),
        type: ChannelType.GuildVoice,
        parent: categoria,
        reason: 'Chat privado do app (Script do VINIPETTER)',
        permissionOverwrites: [
          { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect] },
          { id: ctx.client.user!.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.ManageChannels] },
          ...membros.map((id) => ({ id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak] })),
        ],
      });
      return c.id;
    },
    async permitir(id, discordId) { await (await canal(id))?.permissionOverwrites.edit(discordId, pode); },
    async tirar(id, discordId) { await (await canal(id))?.permissionOverwrites.delete(discordId); },
    async apagarVoz(id) { await (await canal(id))?.delete('Chat privado do app apagado'); },
    async voz(id) {
      const c = await canal(id);
      if (!c) return null;
      return { link: `https://discord.com/channels/${c.guildId}/${c.id}`, total: [...c.members.values()].filter((m) => !m.user.bot).length };
    },
    async avisar(discordId, texto) { await ctx.client.users.send(discordId, { content: texto, allowedMentions: { parse: [] } }); },
    async buscar(q) {
      const guild = await getGuild(ctx);
      const membros = await guild.members.search({ query: q, limit: 10 });
      return [...membros.values()].filter((m) => !m.user.bot).map((m) => ({ id: m.id, nome: m.displayName === m.user.username ? m.user.username : `${m.displayName} (${m.user.username})` }));
    },
    async membro(discordId) {
      const guild = await getGuild(ctx);
      const m = await guild.members.fetch(discordId).catch(() => null);
      return m && !m.user.bot ? m.displayName : null;
    },
  };
}

/** /vincular CÓDIGO */
export async function handleVincularCommand(ctx: AppContext, interaction: ChatInputCommandInteraction<'cached'>): Promise<void> {
  const reply = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  if (!ctx.appPrivate) { await reply('Os chats privados do app não estão ligados neste bot.'); return; }
  const r = ctx.appPrivate.vincular(interaction.options.getString('codigo', true), interaction.user.id);
  if (!r.ok) { await reply('Código inválido ou vencido. No 💬 Chat do jogo, peça um código novo (vale 15 minutos).'); return; }
  await reply(`✅ Pronto! O app do nick **${r.nick}** agora está ligado à sua conta do Discord. Volte ao jogo: os chats privados já aparecem no 💬 Chat.`);
}
