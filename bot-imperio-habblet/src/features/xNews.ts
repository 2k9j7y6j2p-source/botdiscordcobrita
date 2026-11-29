import { ActionRowBuilder, ButtonBuilder, ButtonStyle, type BaseMessageOptions } from 'discord.js';
import { baseEmbed, getTextChannel, type AppContext } from '../context.js';
import { getMeta, setMeta } from '../db.js';
import type { XClient, XPost } from '../integrations/x.js';
import { clip } from '../lib/format.js';

export interface XNewsSource {
  client: Pick<XClient, 'user' | 'latestPosts'>;
  username: string;
}

export function renderXPost(ctx: Pick<AppContext, 'settings'>, post: XPost, username: string, displayName = username): BaseMessageOptions {
  const embed = baseEmbed(ctx)
    .setAuthor({ name: clip(`${displayName} (@${username})`, 256), url: `https://x.com/${username}` })
    .setURL(post.url)
    .setDescription(clip(post.text || 'Novo post', 4096));
  // A imagem do post aparece grande no cartão, como thumbnail da notícia.
  if (post.imageUrl) embed.setImage(post.imageUrl);
  const created = post.createdAt ? Date.parse(post.createdAt) : Number.NaN;
  embed.setTimestamp(Number.isNaN(created) ? new Date() : new Date(created));
  return {
    embeds: [embed],
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setLabel('Ver no X').setStyle(ButtonStyle.Link).setURL(post.url),
    )],
    allowedMentions: { parse: [] },
  };
}

/**
 * Publica no canal de Notícias os posts novos da conta do X, do mais antigo para o mais recente.
 * Na primeira vez só guarda o ponto de partida, para não despejar posts antigos no canal.
 */
export async function syncXNews(ctx: AppContext, source: XNewsSource | null | readonly XNewsSource[]): Promise<void> {
  if (!source) return;
  if (Array.isArray(source)) {
    // Uma conta com problema não impede as outras de serem lidas.
    for (const one of source) await syncXNews(ctx, one).catch((err: unknown) => ctx.audit.error(`x-news:${one.username}`, `Falha ao ler os posts de @${one.username} no X`, err));
    return;
  }
  const single = source as XNewsSource;
  return syncOne(ctx, single);
}

async function syncOne(ctx: AppContext, source: XNewsSource): Promise<void> {
  const channel = await getTextChannel(ctx, ctx.settings.get('news_channel_id'));
  if (!channel) return;
  const key = source.username.toLowerCase();
  let userId = getMeta(ctx.db, `x_user:${key}`);
  let displayName = getMeta(ctx.db, `x_name:${key}`);
  if (!userId || !displayName) {
    const user = await source.client.user(source.username);
    userId = user.id;
    displayName = user.name;
    setMeta(ctx.db, `x_user:${key}`, userId);
    setMeta(ctx.db, `x_name:${key}`, displayName);
  }
  const sinceId = getMeta(ctx.db, `x_since:${key}`);
  const posts = await source.client.latestPosts(userId, source.username, sinceId || undefined);
  if (!sinceId) {
    setMeta(ctx.db, `x_since:${key}`, posts[0]?.id ?? '0');
    return;
  }
  const seen = ctx.db.prepare('SELECT 1 FROM news_seen WHERE news_id = ?');
  const insert = ctx.db.prepare('INSERT OR IGNORE INTO news_seen (news_id, seen_at) VALUES (?, ?)');
  for (const post of [...posts].sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1))) {
    if (seen.get(`x:${post.id}`)) continue;
    const message = await channel.send(renderXPost(ctx, post, source.username, displayName));
    insert.run(`x:${post.id}`, Date.now());
    // O ponto de partida avança post a post: se o envio falhar a meio, nada se perde nem se repete.
    setMeta(ctx.db, `x_since:${key}`, post.id);
    await ctx.audit.log('Notícia publicada', 'info', [['Origem', `X @${source.username}`], ['Post', post.url], ['Mensagem', message.url]]);
  }
}
