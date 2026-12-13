import { escapeMarkdown, type VoiceBasedChannel } from 'discord.js';
import { getGuild, getTextChannel, type AppContext } from '../context.js';
import { getMeta, setMeta, type Db } from '../db.js';

/**
 * Chat do app (Script do VINIPETTER). Só quem tem o script consegue falar: as mensagens passam pelo ajudante
 * do chat no Tampermonkey, que fala com estas rotas. O bot guarda as últimas mensagens, entrega a quem pergunta
 * e copia cada uma para um canal do Discord (configurado no painel).
 */
export interface AppChatMessage {
  id: number;
  nick: string;
  texto: string;
  em: number;
}

export type AppChatError = 'nick' | 'texto' | 'bloqueado' | 'devagar' | 'desligado';

export const APP_CHAT_LIMITS = {
  nickMax: 40,
  textoMax: 250,
  /** Quantas mensagens ficam guardadas. */
  guardar: 500,
  /** Quantas mensagens vão por pedido. */
  porPagina: 60,
  /** Pausa mínima entre duas mensagens do mesmo nick (ou do mesmo endereço). */
  intervaloMs: 1500,
  porMinuto: 15,
} as const;

// Caracteres de controle e de direção de texto (usados para disfarçar mensagens) viram espaço.
const INVISIVEIS = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g;

/** Texto limpo numa linha só, ou null se ficar vazio ou passar do limite. */
export function cleanChatText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(INVISIVEIS, ' ').replace(/\s+/g, ' ').trim();
  if (!text || [...text].length > max) return null;
  return text;
}

/** Lista de nicks bloqueados do painel: um por linha (ou separados por vírgula), sem diferença de maiúsculas. */
export function parseBannedNicks(raw: string): string[] {
  return raw.split(/[\n,]/).map((nick) => nick.trim().toLowerCase()).filter(Boolean);
}

/** Conteúdo rico é entregue somente a contas do app, sem espelhar no Discord. */
export const hasChatMedia = (text: string): boolean => /(?:https?:\/\/|www\.|\[img:[0-9a-f]{16}\])/i.test(text);
export interface AppChatOptions {
  enabled: () => boolean;
  bannedNicks: () => string[];
  /** Copia a mensagem para o Discord (não atrasa a resposta ao script). */
  mirror?: (message: AppChatMessage) => Promise<void>;
  onError?: (err: unknown) => void;
  now?: () => number;
}

export type SendResult = { ok: true; mensagem: AppChatMessage } | { ok: false; erro: AppChatError };

export class AppChat {
  private readonly recent = new Map<string, number[]>();

  constructor(private readonly db: Db, private readonly options: AppChatOptions) {}

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  /** Respeita a pausa entre mensagens e o limite por minuto. */
  private allowed(key: string, now: number): boolean {
    const times = (this.recent.get(key) ?? []).filter((t) => now - t < 60_000);
    this.recent.set(key, times);
    const last = times[times.length - 1];
    if (last !== undefined && now - last < APP_CHAT_LIMITS.intervaloMs) return false;
    return times.length < APP_CHAT_LIMITS.porMinuto;
  }

  send(input: { nick: unknown; texto: unknown; ip: string }): SendResult {
    if (!this.options.enabled()) return { ok: false, erro: 'desligado' };
    const nick = cleanChatText(input.nick, APP_CHAT_LIMITS.nickMax);
    if (!nick) return { ok: false, erro: 'nick' };
    const texto = cleanChatText(input.texto, APP_CHAT_LIMITS.textoMax);
    if (!texto) return { ok: false, erro: 'texto' };
    if (this.options.bannedNicks().includes(nick.toLowerCase())) return { ok: false, erro: 'bloqueado' };

    const now = this.now();
    const keys = [`nick:${nick.toLowerCase()}`, `ip:${input.ip}`];
    if (!keys.every((key) => this.allowed(key, now))) return { ok: false, erro: 'devagar' };
    for (const key of keys) this.recent.get(key)!.push(now);
    if (this.recent.size > 5000) {
      for (const [key, times] of this.recent) if (!times.some((t) => now - t < 60_000)) this.recent.delete(key);
    }

    const id = Number(this.db.prepare('INSERT INTO app_chat (nick, texto, em) VALUES (?, ?, ?)').run(nick, texto, now).lastInsertRowid);
    this.db.prepare('DELETE FROM app_chat WHERE id <= ?').run(id - APP_CHAT_LIMITS.guardar);
    const mensagem: AppChatMessage = { id, nick, texto, em: now };
    if (this.options.mirror && !hasChatMedia(texto)) void this.options.mirror(mensagem).catch((err: unknown) => this.options.onError?.(err));
    return { ok: true, mensagem };
  }

  /** Mensagens depois de `desde` (da mais antiga para a mais nova). Sem `desde`: as últimas. */
  since(desde: number, includeMedia = true): AppChatMessage[] {
    const limit = APP_CHAT_LIMITS.porPagina;
    if (!includeMedia) {
      // Filtra antes de paginar; uma sequência de mídias não bloqueia a próxima mensagem pública.
      const rows = this.db.prepare('SELECT id, nick, texto, em FROM app_chat ORDER BY id DESC LIMIT ?').all(APP_CHAT_LIMITS.guardar) as unknown as AppChatMessage[];
      const visible = rows.reverse().filter(m => !hasChatMedia(m.texto));
      return Number.isInteger(desde) && desde > 0 ? visible.filter(m => m.id > desde).slice(0, limit) : visible.slice(-limit);
    }
    if (!Number.isInteger(desde) || desde <= 0) {
      const rows = this.db.prepare('SELECT id, nick, texto, em FROM app_chat ORDER BY id DESC LIMIT ?').all(limit) as unknown as AppChatMessage[];
      return rows.reverse();
    }
    return this.db.prepare('SELECT id, nick, texto, em FROM app_chat WHERE id > ? ORDER BY id LIMIT ?').all(desde, limit) as unknown as AppChatMessage[];
  }
}

/** Copia a mensagem para o canal do chat do app no Discord, sem mencionar ninguém. */
export async function mirrorAppChat(ctx: AppContext, message: AppChatMessage): Promise<void> {
  const channel = await getTextChannel(ctx, ctx.settings.get('app_chat_channel_id'));
  if (!channel) return;
  await channel.send({
    content: `**${escapeMarkdown(message.nick)}**: ${escapeMarkdown(message.texto)}`,
    allowedMentions: { parse: [] },
  });
}

/** Chat de voz do app: o canal de voz do Discord escolhido no painel, quem está lá e o convite para entrar. */
export interface AppChatVoice {
  canal: string;
  link: string;
  total: number;
  nomes: string[];
}

/**
 * Lê o canal de voz do chat do app (sem contar bots). O convite é criado uma vez e fica guardado; a resposta fica
 * guardada por 15 s para não perguntar ao Discord a cada pedido dos scripts.
 */
export function appChatVoiceReader(ctx: Pick<AppContext, 'client' | 'env' | 'settings' | 'db'>, cacheMs = 15_000): () => Promise<AppChatVoice | null> {
  let cache: { at: number; channelId: string; value: AppChatVoice | null } | null = null;
  return async () => {
    const channelId = ctx.settings.get('app_chat_voice_channel_id');
    if (!channelId) return null;
    if (cache && cache.channelId === channelId && Date.now() - cache.at < cacheMs) return cache.value;
    const guild = await getGuild(ctx as AppContext);
    let channel = null;
    try {
      channel = await guild.channels.fetch(channelId);
    } catch {
      channel = null;
    }
    let value: AppChatVoice | null = null;
    if (channel?.isVoiceBased()) {
      const pessoas = [...channel.members.values()].filter((m) => !m.user.bot);
      value = { canal: channel.name, total: pessoas.length, nomes: pessoas.slice(0, 12).map((m) => m.displayName), link: await voiceInvite(ctx.db, channel) };
    }
    cache = { at: Date.now(), channelId, value };
    return value;
  };
}

const INVITE_KEY = 'app_chat_voice_invite';

/** Convite permanente para o canal de voz (criado uma vez); sem permissão, o link direto do canal (só para quem já é do servidor). */
async function voiceInvite(db: Db, channel: VoiceBasedChannel): Promise<string> {
  try {
    const saved = JSON.parse(getMeta(db, INVITE_KEY) ?? 'null') as { channelId?: string; url?: string } | null;
    if (saved?.channelId === channel.id && saved.url) return saved.url;
  } catch {
    // valor antigo estragado: cria de novo
  }
  try {
    const invite = await channel.createInvite({ maxAge: 0, maxUses: 0, unique: false, reason: 'Chat de voz čøbřǎ ťööłs' });
    setMeta(db, INVITE_KEY, JSON.stringify({ channelId: channel.id, url: invite.url }));
    return invite.url;
  } catch {
    return `https://discord.com/channels/${channel.guildId}/${channel.id}`;
  }
}
