import { baseEmbed, getTextChannel, type AppContext } from '../context.js';
import { getMeta, setMeta } from '../db.js';
import { clip } from '../lib/format.js';
import type { HabbletNews } from '../integrations/habblet.js';

const BASELINE_KEY = 'news_baseline';

function renderNews(ctx: AppContext, news: HabbletNews) {
  const embed = baseEmbed(ctx).setTitle(clip(news.title, 256));
  if (news.link) embed.setURL(news.link);
  if (news.summary) embed.setDescription(clip(news.summary, 4096));
  if (news.imageUrl) embed.setImage(news.imageUrl);
  if (news.date) {
    const parsed = Date.parse(news.date);
    if (!Number.isNaN(parsed)) embed.setTimestamp(parsed);
    else embed.addFields({ name: 'Data', value: clip(news.date, 1024) });
  }
  return embed;
}

export async function syncNews(ctx: AppContext): Promise<void> {
  if (!ctx.habblet.newsEnabled) return;
  const channelId = ctx.settings.get('news_channel_id');
  const items = await ctx.habblet.fetchNews();
  const insert = ctx.db.prepare('INSERT OR IGNORE INTO news_seen (news_id, seen_at) VALUES (?, ?)');

  // Na primeira ligação, as notícias antigas ficam marcadas como vistas para não inundar o canal.
  if (!getMeta(ctx.db, BASELINE_KEY)) {
    for (const item of items) insert.run(item.id, Date.now());
    setMeta(ctx.db, BASELINE_KEY, new Date().toISOString());
    return;
  }
  const channel = await getTextChannel(ctx, channelId);
  if (!channel) return;
  const seen = ctx.db.prepare('SELECT 1 FROM news_seen WHERE news_id = ?');
  for (const item of [...items].reverse()) {
    if (seen.get(item.id)) continue;
    const message = await channel.send({ embeds: [renderNews(ctx, item)], allowedMentions: { parse: [] } });
    insert.run(item.id, Date.now());
    await ctx.audit.log('Notícia publicada', 'info', [['Título', item.title], ['Origem', 'API do Habblet'], ['Mensagem', message.url]]);
  }
}
