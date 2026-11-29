import { createHash } from 'node:crypto';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, escapeMarkdown,
  type BaseMessageOptions, type ButtonInteraction,
} from 'discord.js';
import { getMeta, setMeta } from '../db.js';
import { baseEmbed, getTextChannel, isStaff, type AppContext } from '../context.js';
import { clip, discordCode } from '../lib/format.js';
import { SiteApiError, type PossibleRare, type VoteChoice } from '../integrations/site.js';
import { votePercentages, type VoteTotals } from '../lib/votes.js';

const UNKNOWN_MESSAGE = 10008;
const BASELINE_KEY = 'possible_rares_baseline';

interface PostRow {
  rare_id: string;
  channel_id: string | null;
  message_id: string | null;
  render_hash: string | null;
}

export function voteSummary(votes: VoteTotals): string {
  const pct = votePercentages(votes);
  const total = votes.likes + votes.dislikes;
  return `**👍 Gostei — ${pct.likes}%**\n**👎 Não gostei — ${pct.dislikes}%**\n${total} ${total === 1 ? 'voto' : 'votos'}`;
}

export function renderPossibleRare(ctx: Pick<AppContext, 'settings'>, rare: PossibleRare): BaseMessageOptions {
  const embed = baseEmbed(ctx).setTitle(clip(`Possível raro: ${rare.name}`, 256));
  if (rare.url) embed.setURL(rare.url);
  if (rare.image_url) embed.setImage(rare.image_url);
  if (rare.description) embed.setDescription(clip(rare.description, 4096));
  if (rare.category) embed.addFields({ name: 'Categoria', value: clip(rare.category, 1024), inline: true });
  const extras = Object.entries(rare.extra).filter(([name, value]) => name.trim() && String(value).trim());
  for (const [name, value] of extras.slice(0, 20)) {
    embed.addFields({ name: clip(name, 256), value: clip(String(value), 1024), inline: true });
  }
  embed.addFields({ name: 'Votação', value: voteSummary(rare.votes) });

  const id = encodeURIComponent(rare.id);
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`rare:vote:like:${id}`).setLabel('Gostei').setEmoji('👍').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`rare:vote:dislike:${id}`).setLabel('Não gostei').setEmoji('👎').setStyle(ButtonStyle.Danger),
  );
  if (rare.url) row.addComponents(new ButtonBuilder().setLabel('Ver no site').setStyle(ButtonStyle.Link).setURL(rare.url));
  return { embeds: [embed], components: [row], allowedMentions: { parse: [] } };
}

function renderHash(rare: PossibleRare): string {
  return createHash('sha1').update(JSON.stringify(rare)).digest('hex');
}

function getPost(ctx: AppContext, rareId: string): PostRow | undefined {
  return ctx.db.prepare('SELECT * FROM possible_rares WHERE rare_id = ?').get(rareId) as PostRow | undefined;
}

/** Publica uma só vez: o site pode reenviar eventos sem criar publicações duplicadas. */
export async function publishPossibleRare(ctx: AppContext, rare: PossibleRare): Promise<'published' | 'exists' | 'no-channel'> {
  const channelId = ctx.settings.get('possible_rares_channel_id');
  // Sem canal não se marca como visto, para ser publicado assim que o canal for configurado.
  const channel = await getTextChannel(ctx, channelId);
  if (!channel) return 'no-channel';

  const inserted = ctx.db.prepare('INSERT OR IGNORE INTO possible_rares (rare_id, channel_id, seen_at) VALUES (?, ?, ?)').run(rare.id, channelId, Date.now());
  if (inserted.changes === 0) return 'exists';
  try {
    const mentionRole = ctx.settings.get('possible_rares_mention_role_id');
    const payload = renderPossibleRare(ctx, rare);
    const message = await channel.send({
      ...payload,
      content: mentionRole ? `<@&${mentionRole}>` : undefined,
      allowedMentions: mentionRole ? { roles: [mentionRole] } : { parse: [] },
    });
    ctx.db.prepare('UPDATE possible_rares SET message_id = ?, render_hash = ? WHERE rare_id = ?').run(message.id, renderHash(rare), rare.id);
    await ctx.audit.log('Possível raro publicado', 'info', [
      ['Raro', rare.name],
      ['Origem', 'Site do Império Habblet'],
      ['Mensagem', message.url],
    ]);
    return 'published';
  } catch (err) {
    ctx.db.prepare('DELETE FROM possible_rares WHERE rare_id = ?').run(rare.id);
    throw err;
  }
}

async function refreshPost(ctx: AppContext, post: PostRow, rare: PossibleRare): Promise<void> {
  if (!post.message_id || !post.channel_id) return;
  const hash = renderHash(rare);
  if (hash === post.render_hash) return;
  const channel = await getTextChannel(ctx, post.channel_id);
  if (!channel) return;
  try {
    await channel.messages.edit(post.message_id, renderPossibleRare(ctx, rare));
    ctx.db.prepare('UPDATE possible_rares SET render_hash = ? WHERE rare_id = ?').run(hash, rare.id);
  } catch (err) {
    if (discordCode(err) !== UNKNOWN_MESSAGE) throw err;
    // A mensagem foi apagada no Discord: fica como vista e não é republicada.
    ctx.db.prepare('UPDATE possible_rares SET message_id = NULL WHERE rare_id = ?').run(rare.id);
  }
}

/** Evento do site, ou repetição de um que tenha falhado: publica se for novo, atualiza se já existir. */
export async function upsertPossibleRare(ctx: AppContext, rareId: string): Promise<void> {
  if (!ctx.site) return;
  const rare = await ctx.site.getPossibleRare(rareId);
  const post = getPost(ctx, rare.id);
  if (post) await refreshPost(ctx, post, rare);
  else await publishPossibleRare(ctx, rare);
}

export async function removePossibleRare(ctx: AppContext, rareId: string): Promise<void> {
  const post = getPost(ctx, rareId);
  if (!post?.message_id || !post.channel_id) return;
  const channel = await getTextChannel(ctx, post.channel_id);
  await channel?.messages.delete(post.message_id).catch((err: unknown) => {
    if (discordCode(err) !== UNKNOWN_MESSAGE) throw err;
  });
  ctx.db.prepare('UPDATE possible_rares SET message_id = NULL WHERE rare_id = ?').run(rareId);
  await ctx.audit.log('Possível raro removido', 'warning', [['Raro (ID no site)', rareId], ['Origem', 'Site do Império Habblet']]);
}

/**
 * Rede de segurança periódica: apanha eventos perdidos e votos feitos no site.
 * Na primeira execução, os raros já existentes ficam só marcados como vistos para não inundar o canal.
 */
export async function syncPossibleRares(ctx: AppContext): Promise<void> {
  if (!ctx.site) return;
  const items = await ctx.site.listPossibleRares();
  if (!getMeta(ctx.db, BASELINE_KEY)) {
    const mark = ctx.db.prepare('INSERT OR IGNORE INTO possible_rares (rare_id, seen_at) VALUES (?, ?)');
    for (const rare of items) mark.run(rare.id, Date.now());
    setMeta(ctx.db, BASELINE_KEY, new Date().toISOString());
    return;
  }
  // A lista vem do mais recente para o mais antigo; publica-se na ordem em que surgiram.
  for (const rare of [...items].reverse()) {
    const post = getPost(ctx, rare.id);
    if (post) await refreshPost(ctx, post, rare);
    else await publishPossibleRare(ctx, rare);
  }
}

const VOTE_REPLY: Record<string, string> = {
  recorded: 'O teu voto foi registado.',
  changed: 'O teu voto foi alterado.',
  already_voted: 'Já tinhas votado neste raro.',
  removed: 'O teu voto foi removido.',
};

export async function handleVoteButton(ctx: AppContext, interaction: ButtonInteraction<'cached'>): Promise<void> {
  const [, , choice, encodedId] = interaction.customId.split(':');
  const rareId = decodeURIComponent(encodedId!);
  const ephemeral = (content: string) => ({ content, flags: MessageFlags.Ephemeral as const });

  const verified = ctx.settings.ids('verified_role_ids');
  if (verified.length > 0 && !verified.some((r) => interaction.member.roles.cache.has(r)) && !isStaff(interaction.member, ctx.settings.ids('staff_role_ids'))) {
    await interaction.reply(ephemeral('Só os membros verificados podem votar.'));
    return;
  }
  if (!ctx.site) {
    await interaction.reply(ephemeral('A ligação ao site ainda não está configurada.'));
    return;
  }
  await interaction.deferUpdate();
  try {
    const result = await ctx.site.vote(rareId, interaction.user.id, interaction.user.tag, choice as VoteChoice);
    const rare = await ctx.site.getPossibleRare(rareId);
    const merged = { ...rare, votes: result.votes };
    await interaction.editReply(renderPossibleRare(ctx, merged));
    ctx.db.prepare('UPDATE possible_rares SET render_hash = ? WHERE rare_id = ?').run(renderHash(merged), rare.id);
    await interaction.followUp(ephemeral(VOTE_REPLY[result.status] ?? 'Voto processado.'));
  } catch (err) {
    if (err instanceof SiteApiError && err.status === 404) {
      await interaction.followUp(ephemeral('Este raro já não está disponível no site.'));
      return;
    }
    await ctx.audit.error('site-vote', 'Falha ao registar um voto no site', err);
    await interaction.followUp(ephemeral(`Não foi possível registar o voto em **${escapeMarkdown(rareId)}**. Tenta novamente daqui a pouco.`));
  }
}
