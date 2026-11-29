/**
 * Publica nos canais de notícias do X os últimos N posts de cada conta do X e marca-os como publicados,
 * para o bot não os repetir depois.
 *   npx tsx --env-file=.env --env-file=.env.oficial scripts/repostar-x.ts 3
 * Com --repetir, publica também os que já tinham saído (por exemplo, depois de mudar os canais).
 */
import { REST, Routes, type RESTPostAPIChannelMessageJSONBody } from 'discord.js';
import { getMeta, openDb, setMeta } from '../src/db.js';
import { renderXPost } from '../src/features/xNews.js';
import { XClient, type XPost } from '../src/integrations/x.js';
import { Settings } from '../src/settings.js';

const count = Number(process.argv[2] ?? 3);
const repetir = process.argv.includes('--repetir');
const env = process.env;
if (!env.X_BEARER_TOKEN || !env.DISCORD_TOKEN || !env.DATABASE_PATH) throw new Error('Falta X_BEARER_TOKEN, DISCORD_TOKEN ou DATABASE_PATH');
const db = openDb(env.DATABASE_PATH);
const settings = new Settings(db);
// Os mesmos canais que o bot usa: "Notícias do X", ou o canal de Notícias.
const channelIds = settings.ids('x_news_channel_ids').length ? settings.ids('x_news_channel_ids') : [settings.get('news_channel_id')].filter(Boolean);
if (!channelIds.length) throw new Error('Nenhum canal de notícias do X configurado no painel');
const x = new XClient(env.X_BEARER_TOKEN);
const rest = new REST().setToken(env.DISCORD_TOKEN);
const accounts = (env.X_NEWS_ACCOUNTS ?? 'MeuHabblet').split(',').map((a) => a.trim());

const all: { post: XPost; username: string; name: string }[] = [];
for (const username of accounts) {
  const key = username.toLowerCase();
  let id = getMeta(db, `x_user:${key}`);
  let name = getMeta(db, `x_name:${key}`);
  if (!id || !name) {
    const user = await x.user(username);
    id = user.id;
    name = user.name;
    setMeta(db, `x_user:${key}`, id);
    setMeta(db, `x_name:${key}`, name);
  }
  const posts = (await x.latestPosts(id, username)).slice(0, count);
  for (const post of posts) all.push({ post, username, name });
}

// Do mais antigo para o mais recente, misturando as contas pela data.
all.sort((a, b) => (BigInt(a.post.id) < BigInt(b.post.id) ? -1 : 1));
const seen = db.prepare('SELECT 1 FROM news_seen WHERE news_id = ?');
const insert = db.prepare('INSERT OR IGNORE INTO news_seen (news_id, seen_at) VALUES (?, ?)');
for (const { post, username, name } of all) {
  if (!repetir && seen.get(`x:${post.id}`)) {
    console.log('já publicado:', username, post.id);
    continue;
  }
  const payload = renderXPost({ settings }, post, username, name);
  const body: RESTPostAPIChannelMessageJSONBody = {
    embeds: payload.embeds?.map((e) => ('toJSON' in e ? e.toJSON() : e)) as never,
    components: payload.components?.map((c) => ('toJSON' in c ? c.toJSON() : c)) as never,
    allowed_mentions: { parse: [] },
  };
  for (const channelId of channelIds) await rest.post(Routes.channelMessages(channelId), { body });
  insert.run(`x:${post.id}`, Date.now());
  // O ponto de partida nunca anda para trás.
  const key = `x_since:${username.toLowerCase()}`;
  const since = getMeta(db, key);
  if (!since || BigInt(post.id) > BigInt(since)) setMeta(db, key, post.id);
  console.log('publicado:', `@${username}`, post.createdAt?.slice(0, 16), '|', post.text.slice(0, 60).replace(/\n/g, ' '));
}
db.close();
