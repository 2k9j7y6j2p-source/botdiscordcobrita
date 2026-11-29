import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, PermissionFlagsBits, escapeMarkdown,
  type BaseMessageOptions, type ButtonInteraction, type ChatInputCommandInteraction, type GuildMember,
} from 'discord.js';
import { getMeta, setMeta } from '../db.js';
import { baseEmbed, getGuild, isStaff, type AppContext } from '../context.js';
import type { Ranking } from '../integrations/site.js';
import { clip, safeUrl } from '../lib/format.js';
import { syncPanel } from './panels.js';

type CachedCommand = ChatInputCommandInteraction<'cached'>;
type CachedButton = ButtonInteraction<'cached'>;

/** Rankings que o site tem hoje em imperiohabblet.com/ranking/… */
export const SITE_RANKINGS: Record<string, string> = {
  recordes: 'Ranking de Recordes',
  'tempo-online': 'Ranking de Tempo Online',
  conquistas: 'Ranking de Conquistas',
  emblemas: 'Ranking de Emblemas',
};
const MEDALS = ['🥇', '🥈', '🥉'];
export const SITE_RANKING_SIZE = 10;
export const TEAM_RANKING_SIZE = 15;
export const MAX_POINTS_PER_COMMAND = 10;
/** Quanto um membro da staff pode dar, no total, num dia: trava a inflação de pontos. */
export const MAX_POINTS_PER_GIVER_PER_DAY = 20;
const DAY_MS = 24 * 60 * 60_000;

/** Lista configurada no painel, sem repetidos e só com rankings que existem. */
export function selectedSiteRankings(raw: string): string[] {
  const slugs = raw.split(',').map((s) => s.trim().toLowerCase()).filter((s) => s in SITE_RANKINGS);
  return [...new Set(slugs)];
}

/** Nomes vêm de jogadores: sem quebras de linha, sem formatação e com tamanho limitado. */
export function safeName(name: string): string {
  return escapeMarkdown(name.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 32)) || '—';
}

function rankLine(position: number, name: string, value: string): string {
  return `${MEDALS[position - 1] ?? `**${position}.**`} **${name}** — ${value}`;
}

export function renderSiteRanking(ctx: Pick<AppContext, 'settings'>, slug: string, ranking: Ranking): BaseMessageOptions {
  // O bot mostra exatamente o que o site calculou: não soma nem junta nomes por conta própria.
  const lines = ranking.items
    .slice()
    .sort((a, b) => a.position - b.position)
    .slice(0, SITE_RANKING_SIZE)
    .map((item) => rankLine(item.position, safeName(item.name), escapeMarkdown(clip(item.value_label, 60))));
  const embed = baseEmbed(ctx)
    .setTitle(clip(`${ranking.title ?? SITE_RANKINGS[slug] ?? slug} — Império Habblet`, 256))
    .setDescription(lines.join('\n') || 'Ainda não há dados neste ranking.')
    .setTimestamp(ranking.updated_at && !Number.isNaN(Date.parse(ranking.updated_at)) ? new Date(ranking.updated_at) : new Date());
  const url = safeUrl(ranking.url);
  if (url) embed.setURL(url);
  return { embeds: [embed], components: [], allowedMentions: { parse: [] } };
}

/** Atualiza os painéis de ranking do site e retira os que deixaram de estar na lista. */
export async function syncSiteRankings(ctx: AppContext): Promise<void> {
  if (!ctx.site) return;
  const channelId = ctx.settings.get('ranking_channel_id');
  const selected = channelId ? selectedSiteRankings(ctx.settings.get('site_rankings')) : [];
  for (const slug of Object.keys(SITE_RANKINGS)) {
    if (!selected.includes(slug)) {
      if (getMeta(ctx.db, `panel:ranking:${slug}`)) await syncPanel(ctx, `ranking:${slug}`, '', { content: '' });
      continue;
    }
    // Se o site falhar, o painel anterior fica como está em vez de ser apagado.
    const ranking = await ctx.site.getRanking(slug, SITE_RANKING_SIZE);
    await syncPanel(ctx, `ranking:${slug}`, channelId, renderSiteRanking(ctx, slug, ranking));
  }
}

// ---------------------------------------------------------------- Ranking da equipe

export function currentSeason(ctx: Pick<AppContext, 'db'>): number {
  return Number(getMeta(ctx.db, 'team_season') ?? '1');
}

export interface TeamTotal {
  user_id: string;
  user_name: string;
  total: number;
}

export function teamTotals(ctx: Pick<AppContext, 'db'>, season = currentSeason(ctx)): TeamTotal[] {
  return ctx.db.prepare(`
    SELECT user_id,
      (SELECT user_name FROM team_points p2 WHERE p2.user_id = p.user_id ORDER BY id DESC LIMIT 1) AS user_name,
      SUM(points) AS total
    FROM team_points p WHERE season = ? GROUP BY user_id HAVING total > 0
    ORDER BY total DESC, MIN(created_at) ASC
  `).all(season) as unknown as TeamTotal[];
}

const plural = (n: number) => (n === 1 ? '1 missão cumprida' : `${n} missões cumpridas`);

/** Usa o nome atual de cada pessoa; quem saiu do servidor aparece com o último nome conhecido, nunca como um ID. */
export async function renderTeamRanking(ctx: AppContext): Promise<BaseMessageOptions> {
  const totals = teamTotals(ctx).slice(0, TEAM_RANKING_SIZE);
  const guild = await getGuild(ctx);
  const lines: string[] = [];
  for (const [i, row] of totals.entries()) {
    const member = guild.members.cache.get(row.user_id) ?? await guild.members.fetch(row.user_id).catch(() => null);
    const name = member ? safeName(member.displayName) : `${safeName(row.user_name)} (saiu do servidor)`;
    lines.push(rankLine(i + 1, name, plural(row.total)));
  }
  const embed = baseEmbed(ctx)
    .setTitle(clip(ctx.settings.get('team_ranking_title'), 256))
    .setDescription(lines.join('\n') || 'Ainda ninguém cumpriu missões nesta temporada.')
    .addFields({ name: 'Temporada', value: String(currentSeason(ctx)), inline: true })
    .setTimestamp(new Date());
  return { embeds: [embed], components: [], allowedMentions: { parse: [] } };
}

export async function syncTeamRanking(ctx: AppContext): Promise<void> {
  await syncPanel(ctx, 'team-ranking', ctx.settings.get('team_ranking_channel_id'), await renderTeamRanking(ctx));
}

function canGivePoints(ctx: AppContext, member: GuildMember): boolean {
  return isStaff(member, ctx.settings.staffRoles('team_points_role_ids'));
}

function canReset(ctx: AppContext, member: GuildMember): boolean {
  return member.permissions.has(PermissionFlagsBits.Administrator)
    || ctx.settings.ids('ranking_reset_role_ids').some((id) => member.roles.cache.has(id));
}

/** /dar-ponto membro [quantidade] motivo — quantidade negativa corrige um engano. */
export async function handleGivePoints(ctx: AppContext, interaction: CachedCommand): Promise<void> {
  if (!canGivePoints(ctx, interaction.member)) {
    await interaction.reply({ content: 'Não tens permissão para dar pontos à equipe.', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const user = interaction.options.getUser('membro', true);
  const amount = interaction.options.getInteger('quantidade') ?? 1;
  const reason = clip(interaction.options.getString('motivo', true).trim(), 300);
  const teamRoles = ctx.settings.ids('team_role_ids');

  if (amount === 0 || Math.abs(amount) > MAX_POINTS_PER_COMMAND) {
    await interaction.editReply(`A quantidade tem de estar entre -${MAX_POINTS_PER_COMMAND} e ${MAX_POINTS_PER_COMMAND}, sem ser 0.`);
    return;
  }
  if (user.id === interaction.user.id) {
    await interaction.editReply('Não podes dar pontos a ti próprio(a). Pede a outro membro da staff.');
    return;
  }
  if (user.bot) {
    await interaction.editReply('Bots não entram no ranking.');
    return;
  }
  if (teamRoles.length === 0) {
    await interaction.editReply('Ainda não está configurado, no painel, que cargos fazem parte da equipe.');
    return;
  }
  const member = await interaction.guild.members.fetch(user.id).catch(() => null);
  if (!member || !teamRoles.some((id) => member.roles.cache.has(id))) {
    await interaction.editReply('Só membros da equipe podem receber pontos.');
    return;
  }

  const season = currentSeason(ctx);
  const now = Date.now();
  ctx.db.exec('BEGIN IMMEDIATE');
  let total: number;
  try {
    const givenToday = (ctx.db.prepare(
      'SELECT COALESCE(SUM(ABS(points)), 0) AS s FROM team_points WHERE given_by = ? AND created_at > ?',
    ).get(interaction.user.id, now - DAY_MS) as { s: number }).s;
    if (givenToday + Math.abs(amount) > MAX_POINTS_PER_GIVER_PER_DAY) {
      ctx.db.exec('ROLLBACK');
      await interaction.editReply(`Já deste ${givenToday} pontos nas últimas 24 horas. O limite é ${MAX_POINTS_PER_GIVER_PER_DAY} por dia.`);
      return;
    }
    const current = (ctx.db.prepare('SELECT COALESCE(SUM(points), 0) AS s FROM team_points WHERE season = ? AND user_id = ?')
      .get(season, user.id) as { s: number }).s;
    if (current + amount < 0) {
      ctx.db.exec('ROLLBACK');
      await interaction.editReply(`${member.displayName} só tem ${current} pontos nesta temporada.`);
      return;
    }
    ctx.db.prepare('INSERT INTO team_points (season, user_id, user_name, points, reason, given_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(season, user.id, member.displayName, amount, reason, interaction.user.id, now);
    ctx.db.exec('COMMIT');
    total = current + amount;
  } catch (err) {
    ctx.db.exec('ROLLBACK');
    throw err;
  }

  await ctx.audit.log(amount > 0 ? 'Pontos dados à equipe' : 'Pontos retirados à equipe', amount > 0 ? 'success' : 'warning', [
    ['Membro', `${member} (${user.tag})`],
    ['Pontos', `${amount > 0 ? '+' : ''}${amount} (total: ${total})`],
    ['Por', `${interaction.user} (${interaction.user.tag})`],
    ['Motivo', reason],
  ]);
  await syncTeamRanking(ctx).catch((err: unknown) => ctx.audit.error('team-ranking', 'Falha ao atualizar o ranking da equipe', err));
  await interaction.editReply({
    content: `${amount > 0 ? 'Dados' : 'Retirados'} ${Math.abs(amount)} ponto(s) a **${escapeMarkdown(member.displayName)}**. Total nesta temporada: ${total}.`,
    allowedMentions: { parse: [] },
  });
}

/** /resetar-ranking — pede confirmação e abre uma nova temporada (o histórico fica guardado). */
export async function handleResetRanking(ctx: AppContext, interaction: CachedCommand): Promise<void> {
  if (!canReset(ctx, interaction.member)) {
    await interaction.reply({ content: 'Não tens permissão para reiniciar o ranking da equipe.', flags: MessageFlags.Ephemeral });
    return;
  }
  const season = currentSeason(ctx);
  await interaction.reply({
    content: `Reiniciar o ranking da equipe? A temporada ${season} fica guardada no histórico e começa a temporada ${season + 1} a zero.`,
    flags: MessageFlags.Ephemeral,
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`teamreset:confirm:${season}`).setLabel('Sim, reiniciar').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('teamreset:cancel').setLabel('Cancelar').setStyle(ButtonStyle.Secondary),
    )],
  });
}

export async function handleResetButton(ctx: AppContext, interaction: CachedButton): Promise<void> {
  if (!canReset(ctx, interaction.member)) {
    await interaction.reply({ content: 'Não tens permissão para reiniciar o ranking da equipe.', flags: MessageFlags.Ephemeral });
    return;
  }
  const [, action, raw] = interaction.customId.split(':');
  if (action !== 'confirm') {
    await interaction.update({ content: 'Nada foi alterado.', components: [] });
    return;
  }
  const expected = Number(raw);
  const finalTotals = teamTotals(ctx, expected);
  // Só avança se ninguém reiniciou entretanto: dois cliques não saltam duas temporadas.
  ctx.db.exec('BEGIN IMMEDIATE');
  if (currentSeason(ctx) !== expected) {
    ctx.db.exec('ROLLBACK');
    await interaction.update({ content: 'O ranking já tinha sido reiniciado por outra pessoa.', components: [] });
    return;
  }
  setMeta(ctx.db, 'team_season', String(expected + 1));
  ctx.db.exec('COMMIT');

  await ctx.audit.log('Ranking da equipe reiniciado', 'warning', [
    ['Por', `${interaction.user} (${interaction.user.tag})`],
    ['Temporada encerrada', String(expected)],
    ['Resultado final', clip(finalTotals.slice(0, 10).map((t, i) => `${i + 1}. ${t.user_name} — ${t.total}`).join('\n') || 'Sem pontos', 1000)],
  ]);
  await syncTeamRanking(ctx).catch((err: unknown) => ctx.audit.error('team-ranking', 'Falha ao atualizar o ranking da equipe', err));
  await interaction.update({ content: `Ranking reiniciado. Começou a temporada ${expected + 1}.`, components: [] });
}
