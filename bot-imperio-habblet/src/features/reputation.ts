import { MessageFlags, type ChatInputCommandInteraction, type Guild, type GuildMember } from 'discord.js';
import { baseEmbed, ehStaff, getGuild, type AppContext } from '../context.js';
import type { Db } from '../db.js';
import { formatReais } from '../integrations/localRares.js';
import { clip } from '../lib/format.js';
import { limparTexto } from '../lib/text.js';
import { getLink, saveLink } from './habbletLinks.js';

export const MAX_ITEM_TROCA = 80;

/** Nos logs, uma pessoa aparece só pelo ID do Discord e pelo nick do jogo (se houver). */
export function quem(db: Db, userId: string): string {
  const nick = getLink(db, userId)?.habblet_name;
  return nick ? `\`${userId}\` · ${nick}` : `\`${userId}\``;
}

export function contarTrocas(db: Db, userId: string): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM trocas WHERE a_id = ? OR b_id = ?').get(userId, userId) as { n: number }).n;
}

export function contarReclamacoes(db: Db, userId: string): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM reclamacoes WHERE user_id = ?').get(userId) as { n: number }).n;
}

export interface LinhaRanking {
  user_id: string;
  trocas: number;
  reclamacoes: number;
}

/** Top por trocas; em caso de empate, ganha quem tem menos reclamações. */
export function ranking(db: Db, limite = 10): LinhaRanking[] {
  return db.prepare(`
    WITH t AS (SELECT a_id AS user_id FROM trocas UNION ALL SELECT b_id FROM trocas),
    c AS (SELECT user_id, COUNT(*) AS trocas FROM t GROUP BY user_id)
    SELECT c.user_id, c.trocas, (SELECT COUNT(*) FROM reclamacoes r WHERE r.user_id = c.user_id) AS reclamacoes
    FROM c ORDER BY c.trocas DESC, reclamacoes ASC, c.user_id ASC LIMIT ?
  `).all(limite) as unknown as LinhaRanking[];
}

export function registrarTroca(db: Db, a: string, b: string, item: string, por: string, now = Date.now()): void {
  db.prepare('INSERT INTO trocas (a_id, b_id, item, confirmado_por, criado_em) VALUES (?, ?, ?, ?, ?)').run(a, b, item, por, now);
}

export function registrarReclamacao(db: Db, userId: string, motivo: string, por: string, now = Date.now()): void {
  db.prepare('INSERT INTO reclamacoes (user_id, motivo, registrado_por, criado_em) VALUES (?, ?, ?, ?)').run(userId, motivo, por, now);
}

export function ultimaAvaliacao(db: Db, userId: string): { total: number; data: number } | undefined {
  return db.prepare('SELECT total, data FROM patrimonio WHERE user_id = ? ORDER BY data DESC, id DESC LIMIT 1').get(userId) as { total: number; data: number } | undefined;
}

async function erro(interaction: ChatInputCommandInteraction<'cached'>, content: string): Promise<void> {
  await interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

/** Configuração em falta, com o nome usado no /setup. */
export function faltaConfig(ctx: AppContext, ...chaves: ('canal_logs' | 'canal_avaliacoes' | 'cargo_verificado')[]): string | null {
  const mapa = { canal_logs: 'logs_channel_id', canal_avaliacoes: 'evaluation_channel_id', cargo_verificado: 'trust_role_id' } as const;
  const faltam = chaves.filter((c) => !ctx.settings.get(mapa[c]));
  return faltam.length ? `Falta configurar ${faltam.map((c) => `\`${c}\``).join(' e ')} no /setup antes de usar este comando.` : null;
}

// ---------------------------------------------------------------- /nick

const NICK = /^[\p{L}\p{N}\-=?!@:.,_]{2,32}$/u;

export async function handleNickCommand(ctx: AppContext, interaction: ChatInputCommandInteraction<'cached'>): Promise<void> {
  const nick = interaction.options.getString('texto', true).trim();
  if (!NICK.test(nick)) return erro(interaction, 'Nick inválido. Use de 2 a 32 caracteres, sem espaços, como no Habblet.');
  const atual = getLink(ctx.db, interaction.user.id);
  if (atual && atual.method !== 'declarado') {
    return erro(interaction, `Seu nick já foi confirmado pela staff como **${atual.habblet_name}**. Para trocar, abra um ticket.`);
  }
  const result = saveLink(ctx.db, interaction.user.id, { name: nick }, 'declarado', interaction.user.id);
  if (!result.ok) return erro(interaction, 'Esse nick já está vinculado a outro membro. Se ele é seu, abra um ticket para a staff conferir.');
  await ctx.audit.log('Nick do Habblet definido', 'info', [
    ['Membro', `\`${interaction.user.id}\``],
    ['Nick', result.previous ? `${result.previous.habblet_name} → ${nick}` : nick],
  ]);
  await interaction.reply({ content: `✅ Seu nick do Habblet agora é **${nick}**.`, flags: MessageFlags.Ephemeral });
}

// ---------------------------------------------------------------- /perfil e /ranking

export async function handleProfileCommand(ctx: AppContext, interaction: ChatInputCommandInteraction<'cached'>): Promise<void> {
  const user = interaction.options.getUser('membro') ?? interaction.user;
  if (user.bot) return erro(interaction, 'Bots não têm perfil.');
  const member = await interaction.guild.members.fetch(user.id).catch(() => null);
  const link = getLink(ctx.db, user.id);
  const trustRole = ctx.settings.get('trust_role_id');
  const avaliacao = ultimaAvaliacao(ctx.db, user.id);
  const embed = baseEmbed(ctx)
    .setTitle(clip(`👤 ${link?.habblet_name ?? member?.displayName ?? user.username}`, 256))
    .setThumbnail(user.displayAvatarURL())
    .addFields(
      { name: 'Nick no Habblet', value: link ? `${link.habblet_name}${link.method === 'declarado' ? ' (não confirmado)' : ' ✅'}` : 'Não definido (use /nick definir)', inline: true },
      { name: 'Trocas', value: String(contarTrocas(ctx.db, user.id)), inline: true },
      { name: 'Reclamações', value: String(contarReclamacoes(ctx.db, user.id)), inline: true },
      { name: 'Membro desde', value: member?.joinedTimestamp ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:D>` : 'Não está no servidor', inline: true },
      { name: 'Cargo de confiança', value: !trustRole ? '—' : member?.roles.cache.has(trustRole) ? 'Sim' : 'Não', inline: true },
      { name: 'Última avaliação', value: avaliacao ? `${formatReais(avaliacao.total)} em <t:${Math.floor(avaliacao.data / 1000)}:d>` : 'Nenhuma', inline: true },
    );
  await interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
}

export async function handleRankingCommand(ctx: AppContext, interaction: ChatInputCommandInteraction<'cached'>): Promise<void> {
  const linhas = ranking(ctx.db, 10);
  const medalhas = ['🥇', '🥈', '🥉'];
  const texto = linhas.map((l, i) => {
    const nick = getLink(ctx.db, l.user_id)?.habblet_name;
    const nome = nick ? `**${nick}** (<@${l.user_id}>)` : `<@${l.user_id}>`;
    return `${medalhas[i] ?? `**${i + 1}.**`} ${nome} — ${l.trocas} ${l.trocas === 1 ? 'troca' : 'trocas'}${l.reclamacoes ? ` · ${l.reclamacoes} ${l.reclamacoes === 1 ? 'reclamação' : 'reclamações'}` : ''}`;
  });
  const embed = baseEmbed(ctx)
    .setTitle('🏆 Ranking de trocas')
    .setDescription(texto.length ? texto.join('\n') : 'Ainda não há trocas registradas.');
  await interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
}

// ---------------------------------------------------------------- /troca e /reclamacao (staff)

/** Dá o cargo de confiança a quem chegou ao número de trocas. Nunca o retira. */
async function talvezDarCargo(ctx: AppContext, guild: Guild, userId: string): Promise<string | null> {
  const roleId = ctx.settings.get('trust_role_id');
  const minimo = Math.max(1, ctx.settings.int('trades_for_trust') || 5);
  if (!roleId || contarTrocas(ctx.db, userId) < minimo) return null;
  const member: GuildMember | null = await guild.members.fetch(userId).catch(() => null);
  if (!member || member.roles.cache.has(roleId)) return null;
  try {
    await member.roles.add(roleId, `Atingiu ${minimo} trocas confirmadas`);
  } catch (err) {
    await ctx.audit.error(`trust-role:${userId}`, 'Falha ao dar o cargo de confiança', err);
    return `⚠️ Não consegui dar o cargo de confiança a <@${userId}>: confira se o cargo do bot está acima dele.`;
  }
  const role = guild.roles.cache.get(roleId);
  await member.send(`🎉 Parabéns! Você chegou a ${minimo} trocas confirmadas no ${guild.name} e recebeu o cargo **${role?.name ?? 'de confiança'}**.`)
    .catch(() => undefined);
  await ctx.audit.log('Cargo de confiança concedido', 'success', [['Membro', quem(ctx.db, userId)], ['Trocas', String(contarTrocas(ctx.db, userId))]]);
  return `🏅 <@${userId}> chegou a ${minimo} trocas e recebeu o cargo de confiança.`;
}

export async function handleTradeCommand(ctx: AppContext, interaction: ChatInputCommandInteraction<'cached'>): Promise<void> {
  if (!ehStaff(ctx, interaction.member)) return erro(interaction, 'Só a staff pode registrar trocas.');
  const falta = faltaConfig(ctx, 'canal_logs');
  if (falta) return erro(interaction, falta);
  const a = interaction.options.getUser('a', true);
  const b = interaction.options.getUser('b', true);
  if (a.id === b.id) return erro(interaction, 'Uma troca precisa de duas pessoas diferentes.');
  if (a.bot || b.bot) return erro(interaction, 'Bots não participam de trocas.');
  const item = limparTexto(interaction.options.getString('item', true), 200);
  if (!item || item.length > MAX_ITEM_TROCA) return erro(interaction, `Descreva o item com 1 a ${MAX_ITEM_TROCA} caracteres.`);
  registrarTroca(ctx.db, a.id, b.id, item, interaction.user.id);
  await ctx.audit.log('Troca registrada', 'success', [
    ['Membro A', `${quem(ctx.db, a.id)} — ${contarTrocas(ctx.db, a.id)} trocas`],
    ['Membro B', `${quem(ctx.db, b.id)} — ${contarTrocas(ctx.db, b.id)} trocas`],
    ['Item', item],
    ['Confirmada por', quem(ctx.db, interaction.user.id)],
  ]);
  const avisos: string[] = [];
  const guild = await getGuild(ctx);
  for (const id of [a.id, b.id]) {
    try {
      const aviso = await talvezDarCargo(ctx, guild, id);
      if (aviso) avisos.push(aviso);
    } catch (err) {
      await ctx.audit.error('trust-role', 'Falha ao verificar o cargo de confiança', err);
    }
  }
  if (!ctx.settings.get('trust_role_id')) avisos.push('ℹ️ O `cargo_verificado` não está configurado no /setup, então nenhum cargo é dado automaticamente.');
  await interaction.reply({
    content: [`✅ Troca registrada: <@${a.id}> ↔ <@${b.id}> — ${item}`, ...avisos].join('\n'),
    allowedMentions: { parse: [] },
  });
}

export async function handleComplaintCommand(ctx: AppContext, interaction: ChatInputCommandInteraction<'cached'>): Promise<void> {
  if (!ehStaff(ctx, interaction.member)) return erro(interaction, 'Só a staff pode registrar reclamações.');
  const falta = faltaConfig(ctx, 'canal_logs');
  if (falta) return erro(interaction, falta);
  const user = interaction.options.getUser('membro', true);
  if (user.bot) return erro(interaction, 'Bots não recebem reclamações.');
  const motivo = limparTexto(interaction.options.getString('motivo', true), 400);
  if (!motivo) return erro(interaction, 'Escreva o motivo da reclamação.');
  registrarReclamacao(ctx.db, user.id, motivo, interaction.user.id);
  await ctx.audit.log('Reclamação registrada', 'warning', [
    ['Membro', `${quem(ctx.db, user.id)} — ${contarReclamacoes(ctx.db, user.id)} reclamações`],
    ['Motivo', motivo],
    ['Registrada por', quem(ctx.db, interaction.user.id)],
  ]);
  await interaction.reply({ content: `⚠️ Reclamação registrada contra <@${user.id}>. Total: ${contarReclamacoes(ctx.db, user.id)}.`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

