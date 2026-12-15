import { aplicarNicks, textoNicks } from './features/meuNick.js';
import { AppFotos } from './features/appFotos.js';
import { AppVoz } from './features/appVoz.js';
import { AppImagens } from './features/appImagens.js';
import { enviarAtualizacao } from './features/atualizacao.js';
import { ChannelType, Client, Events, GatewayIntentBits } from 'discord.js';
import { AuditLog } from './audit.js';
import { registerCommands } from './commands.js';
import { getGuild, getTextChannel, type AppContext } from './context.js';
import { openDb } from './db.js';
import { loadEnv } from './env.js';
import { syncNews } from './features/news.js';
import { syncXNews } from './features/xNews.js';
import { XClient } from './integrations/x.js';
import { syncPanels } from './features/panels.js';
import { publishPanelAnnouncement } from './features/announcements.js';
import { syncPossibleRares } from './features/possibleRares.js';
import { handleSiteEvent } from './features/siteEvents.js';
import { handleChannelDeleted } from './features/tickets.js';
import { expireVerifyTickets, handleVerificationMemberLeft, handleVerificationMessage } from './features/verification.js';
import { enforceLinkedNickname, expireChallenges } from './features/autoVerification.js';
import { logMemberMovement } from './features/moderation.js';
import { syncSiteRankings, syncTeamRanking } from './features/rankings.js';
import { handleMemberJoin } from './features/welcome.js';
import { buildServer } from './http/server.js';
import { AppChat, appChatVoiceReader, mirrorAppChat, parseBannedNicks } from './features/appChat.js';
import { AppPrivate, privateDiscord } from './features/appPrivate.js';
import { AppVip, vipAntigos } from './features/appVip.js';
import type { DirectoryData } from './http/views.js';
import { handleInteraction } from './interactions.js';
import { HabbletClient } from './integrations/habblet.js';
import Anthropic from '@anthropic-ai/sdk';
import { handleRoomMessage } from './features/roomReader.js';
import { iniciarReconhecedor } from './features/inventoryWorker.js';
import { HttpSiteApi, RareCatalog } from './integrations/site.js';
import { LocalRareSource, readCatalogFile } from './integrations/localRares.js';
import { sincronizarCatalogo } from './features/prices.js';
import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { Settings } from './settings.js';
import { aplicarAjustesOficiais } from './features/ajustesOficiais.js';

// Em hosts que arrancam só com `node dist/index.js` (ShardCloud, por exemplo), lê o .env da pasta.
// O que já estiver definido (por --env-file ou pelo painel do host) não é substituído.
const tokenDoPainel = process.env.DISCORD_TOKEN !== undefined;
try {
  process.loadEnvFile('.env');
} catch {
  // Sem .env: usa só as variáveis do ambiente.
}

const RARES_SYNC_MS = 5 * 60_000;
const NEWS_SYNC_MS = 10 * 60_000;
const RANKINGS_SYNC_MS = 5 * 60_000;
/** De 10 em 10 minutos: cada post novo só é lido (e pago) uma vez. */
const X_SYNC_MS = 10 * 60_000;
const EVENT_RETENTION_MS = 7 * 24 * 60 * 60_000;

async function main(): Promise<void> {
  const env = loadEnv();
  const db = openDb(env.DATABASE_PATH);
  const settings = new Settings(db);
  const ajustes = aplicarAjustesOficiais(db, settings, env.DISCORD_GUILD_ID);
  if (ajustes.length) console.info(`Ajustes do servidor oficial aplicados: ${ajustes.join(', ')}`);
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildVoiceStates],
  });
  const site = env.SITE_API_URL ? new HttpSiteApi(env.SITE_API_URL, env.SITE_API_KEY) : null;
  const rares = env.RARES_SOURCE === 'site' ? site : new LocalRareSource(env.RARES_FILE, env.RARES_IMAGE_URL, env.RARES_IMAGE_DIR);
  const ctx: AppContext = {
    client, env, db, settings, site,
    rares,
    // Com o ficheiro, a lista de nomes é relida a cada minuto para apanhar raros novos depressa.
    catalog: rares ? new RareCatalog(rares, env.RARES_SOURCE === 'arquivo' ? 60_000 : 10 * 60_000) : null,
    visao: env.ANTHROPIC_API_KEY ? new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }) : null,
    icones: env.NOVAS_FERRAMENTAS && env.ANTHROPIC_API_KEY ? iniciarReconhecedor('./catalogo/icones') : null,
    habblet: new HabbletClient({
      newsUrl: env.HABBLET_NEWS_URL,
      profileUrl: env.HABBLET_PROFILE_URL,
      avatarUrl: env.HABBLET_AVATAR_URL,
      profileLink: env.HABBLET_PROFILE_LINK,
      apiKey: env.HABBLET_API_KEY,
    }),
    audit: new AuditLog(async () => {
      const channel = await getTextChannel(ctx, settings.get('logs_channel_id'));
      return channel ? (options) => channel.send(options) : null;
    }),
  };

  /** Um erro num evento nunca derruba o bot; fica registado no canal de logs. */
  const guarded = (key: string, title: string, task: () => Promise<unknown>) =>
    task().catch((err: unknown) => ctx.audit.error(key, title, err));

  const every = (ms: number, key: string, title: string, task: () => Promise<unknown>) => {
    let running = false;
    const tick = async () => {
      if (running) return;
      running = true;
      await guarded(key, title, task);
      running = false;
    };
    setInterval(() => void tick(), ms).unref();
    return tick;
  };

  const appChat = new AppChat(db, {
    enabled: () => settings.flag('app_chat_enabled'),
    bannedNicks: () => parseBannedNicks(settings.get('app_chat_banned_nicks')),
    mirror: (message) => mirrorAppChat(ctx, message),
    onError: (err) => void ctx.audit.error('app-chat', 'Falha ao copiar uma mensagem do chat do app para o Discord', err),
  });

  const appPrivate = new AppPrivate(db, privateDiscord(ctx));
  ctx.appPrivate = appPrivate;
  const appFotos = new AppFotos(db, {
    avatarUrl: async (id) => {
      const guild = await client.guilds.fetch(env.DISCORD_GUILD_ID).catch(() => null);
      const member = guild ? await guild.members.fetch(id).catch(() => null) : null;
      const user = member ? null : await client.users.fetch(id).catch(() => null);
      const quem = member ?? user;
      return quem ? quem.displayAvatarURL({ extension: 'png', size: 32, forceStatic: true }) : null;
    },
    baixar: async (url) => {
      const r = await fetch(url, { signal: AbortSignal.timeout(4000) });
      return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
    },
  });

  const server = buildServer({
    db, settings, appChat, appPrivate, appFotos,
    appVip: new AppVip(db, async (id) => (await getGuild(ctx)).ownerId === id, vipAntigos), appVoz: new AppVoz(), appImagens: new AppImagens(db),
    enviarAtualizacao: (texto) => enviarAtualizacao(ctx, texto),
    appChatVoice: appChatVoiceReader(ctx),
    audit: ctx.audit,
    adminPassword: env.ADMIN_PASSWORD,
    sessionSecret: env.SESSION_SECRET,
    webhookSecret: env.SITE_WEBHOOK_SECRET,
    trustProxy: env.TRUST_PROXY,
    cookieSecure: env.COOKIE_SECURE,
    isDiscordReady: () => client.isReady(),
    uploadsDir: join(dirname(env.DATABASE_PATH), 'uploads'),
    announce: (input) => publishPanelAnnouncement(ctx, input),
    onSiteEvent: (event) => handleSiteEvent(ctx, event),
    onSettingsChanged: async () => {
      await syncPanels(ctx);
      await guarded('team-ranking', 'Falha ao atualizar o ranking da equipe', () => syncTeamRanking(ctx));
      every(15 * 60_000, 'verify-expire', 'Falha ao fechar tickets de verificação esquecidos', () => expireVerifyTickets(ctx));
      await guarded('site-rankings', 'Falha ao atualizar os rankings do site', () => syncSiteRankings(ctx));
    },
    directory: {
      async load() {
        const guild = await getGuild(ctx);
        const [channels, roles] = await Promise.all([guild.channels.fetch(), guild.roles.fetch()]);
        const list: DirectoryData['channels'] = [];
        for (const c of channels.values()) {
          if (c?.type === ChannelType.GuildCategory) list.push({ id: c.id, name: c.name, type: 'category' });
          else if (c?.type === ChannelType.GuildText || c?.type === ChannelType.GuildAnnouncement) list.push({ id: c.id, name: c.name, type: 'text', parentId: c.parentId });
          else if (c?.type === ChannelType.GuildVoice || c?.type === ChannelType.GuildStageVoice) list.push({ id: c.id, name: c.name, type: 'voice', parentId: c.parentId });
        }
        list.sort((a, b) => a.name.localeCompare(b.name, 'pt'));
        return {
          guild: { name: guild.name, memberCount: guild.memberCount },
          channels: list,
          roles: [...roles.values()]
            .filter((r) => r.id !== guild.id && !r.managed)
            .sort((a, b) => b.position - a.position)
            .map((r) => ({ id: r.id, name: r.name })),
        };
      },
    },
  });

  client.once(Events.ClientReady, (ready) => {
    void (async () => {
      console.info(`Ligado como ${ready.user.tag}`);
      // Carrega já os raros, para o autocomplete do /procurar-raro não começar vazio.
      void ctx.catalog?.all().catch(() => undefined);
      // Cada etapa falha sozinha: um site em baixo não pode impedir o painel de abrir.
      if (env.REGISTER_COMMANDS) await guarded('commands', 'Falha ao registar os comandos', () => registerCommands(env));
      else console.info('Modo silencioso: comandos não registados neste servidor.');
      await guarded('panels', 'Falha ao publicar as mensagens fixas', () => syncPanels(ctx));
      if (ctx.settings.flag('meunick_enabled')) {
        await guarded('meunick-sync', 'Falha ao repor os apelidos do /meunick', async () => {
          const guild = await client.guilds.fetch(env.DISCORD_GUILD_ID);
          const r = await aplicarNicks(ctx, guild);
          if (r.total) console.info(`/meunick: ${textoNicks(r).replace(/\n/g, ' ')}`);
        });
      }
      const rares = every(RARES_SYNC_MS, 'site-sync', 'Falha ao sincronizar os possíveis raros', () => syncPossibleRares(ctx));
      const news = every(NEWS_SYNC_MS, 'habblet-news', 'Falha ao consultar as notícias do Habblet', () => syncNews(ctx));
      const xClient = env.X_BEARER_TOKEN ? new XClient(env.X_BEARER_TOKEN) : null;
      const xSources = xClient ? env.X_NEWS_ACCOUNTS.split(',').map((u) => ({ client: xClient, username: u.trim() })) : [];
      const xNews = every(X_SYNC_MS, 'x-news', 'Falha ao ler os posts do X', () => syncXNews(ctx, xSources));
      const rankings = every(RANKINGS_SYNC_MS, 'site-rankings', 'Falha ao atualizar os rankings do site', () => syncSiteRankings(ctx));
      await guarded('team-ranking', 'Falha ao atualizar o ranking da equipe', () => syncTeamRanking(ctx));
      every(24 * 60 * 60_000, 'cleanup', 'Falha na limpeza', async () => {
        db.prepare('DELETE FROM webhook_events WHERE received_at < ?').run(Date.now() - EVENT_RETENTION_MS);
        expireChallenges(ctx);
      });
      if (env.NOVAS_FERRAMENTAS && env.RARES_SOURCE === 'arquivo') {
        // Raros novos e valores mudados no catalogo/raros.json entram na tabela de preços (/preco).
        let mtime = -1;
        const precos = every(60_000, 'precos-catalogo', 'Falha ao levar o catálogo para a tabela de preços', async () => {
          const now = statSync(env.RARES_FILE).mtimeMs;
          if (now === mtime) return;
          const r = sincronizarCatalogo(db, readCatalogFile(env.RARES_FILE).raros);
          mtime = now;
          if (r.novos || r.atualizados) console.info(`Tabela de preços: ${r.novos} itens novos, ${r.atualizados} valores atualizados pelo catálogo`);
        });
        await precos();
      }
      // A primeira sincronização corre antes de abrir o webhook, para os raros antigos ficarem como vistos.
      await rares();
      await news();
      await xNews();
      await rankings();
      await guarded('http', 'Falha ao abrir o painel e o webhook', async () => {
        await server.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
        console.info(`Painel e webhook em http://${env.HTTP_HOST}:${env.HTTP_PORT}`);
      });
    })();
  });

  const inGuild = (guildId: string | null) => guildId === env.DISCORD_GUILD_ID;

  client.on(Events.InteractionCreate, (interaction) => void handleInteraction(ctx, interaction));
  client.on(Events.GuildMemberAdd, (member) => {
    if (!inGuild(member.guild.id)) return;
    void guarded('welcome', 'Falha ao publicar as boas-vindas', () => handleMemberJoin(ctx, member));
    void guarded('member-log', 'Falha ao registar uma entrada', () => logMemberMovement(ctx, member, 'join'));
  });
  client.on(Events.GuildMemberRemove, (member) => {
    if (!inGuild(member.guild.id)) return;
    void guarded('member-left', 'Falha ao tratar a saída de um membro', () => handleVerificationMemberLeft(ctx, member));
    void guarded('member-log', 'Falha ao registar uma saída', () => logMemberMovement(ctx, member, 'leave'));
  });
  client.on(Events.GuildMemberUpdate, (before, after) => {
    if (!inGuild(after.guild.id)) return;
    // Só interessa quando o apelido muda; mudanças de cargos não disparam nada.
    if (!before.partial && before.nickname === after.nickname) return;
    void guarded('nick-lock', 'Falha ao verificar o apelido de um membro', () => enforceLinkedNickname(ctx, after));
  });
  client.on(Events.MessageCreate, (message) => {
    if (message.inGuild() && inGuild(message.guildId)) void guarded('verify-message', 'Falha ao processar um pedido de verificação', () => handleVerificationMessage(ctx, message));
    if (env.NOVAS_FERRAMENTAS && message.inGuild() && inGuild(message.guildId)) void guarded('room-reader', 'Falha ao ler o print de um quarto', () => handleRoomMessage(ctx, message));
  });
  client.on(Events.ChannelDelete, (channel) => void guarded('channel-delete', 'Falha ao tratar um canal eliminado', () => handleChannelDeleted(ctx, channel)));
  client.on(Events.Error, (err) => console.error('[discord]', err));

  const shutdown = async () => {
    await server.close().catch(() => undefined);
    await client.destroy();
    db.close();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown());
  process.once('SIGINT', () => void shutdown());
  process.on('unhandledRejection', (err) => void ctx.audit.error('unhandled', 'Erro não tratado', err));

  try {
    await client.login(env.DISCORD_TOKEN);
  } catch (err) {
    console.error(descreverToken(env.DISCORD_TOKEN, tokenDoPainel ? 'variáveis do host' : '.env'));
    for (const f of ['.env', 'bot-imperio-habblet/.env']) {
      try {
        const linha = readFileSync(f, 'utf8').split(/\r?\n/).find((l) => l.startsWith('DISCORD_TOKEN='));
        const v = linha?.slice('DISCORD_TOKEN='.length).trim().replace(/^["']|["']$/g, '') ?? '';
        console.error(`${f}: ${v ? 'tem DISCORD_TOKEN, marca ' + createHash('sha256').update(v).digest('hex').slice(0, 8) : 'sem DISCORD_TOKEN'}`);
      } catch { console.error(`${f}: não existe`); }
    }
    throw err;
  }
}

/** Diagnóstico de token recusado sem mostrar o segredo: só o tamanho, o ID do bot (público) e espaços. */
export function descreverToken(token: string, origem: string): string {
  const id = Buffer.from(token.trim().split('.')[0] ?? '', 'base64').toString('utf8');
  const espacos = token !== token.trim() || /\s/.test(token);
  const prefixo = /^bot\s/i.test(token.trim());
  const marca = createHash('sha256').update(token).digest('hex').slice(0, 8);
  return `Token recusado (origem: ${origem}; marca ${marca}; ${token.length} caracteres; ${token.split('.').length} partes; ID do bot no token: ${/^\d+$/.test(id) ? id : 'ilegível'}${espacos ? '; tem espaços ou quebras de linha' : ''}${prefixo ? '; começa com "Bot "' : ''}).`;
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
