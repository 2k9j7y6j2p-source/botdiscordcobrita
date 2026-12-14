import { describe, expect, it, vi } from 'vitest';
import { openDb } from '../src/db.js';
import { APP_CHAT_LIMITS, AppChat, appChatVoiceReader, cleanChatText, parseBannedNicks, type AppChatMessage } from '../src/features/appChat.js';
import { buildServer, validateSettings } from '../src/http/server.js';
import { Settings } from '../src/settings.js';

function setup(opts: { banned?: string[]; enabled?: boolean } = {}) {
  const db = openDb(':memory:');
  let now = 1_000_000;
  const mirrored: AppChatMessage[] = [];
  const chat = new AppChat(db, {
    enabled: () => opts.enabled ?? true,
    bannedNicks: () => opts.banned ?? [],
    mirror: async (m) => { mirrored.push(m); },
    now: () => now,
  });
  return { db, chat, mirrored, tick: (ms: number) => { now += ms; } };
}

describe('chat do app: texto', () => {
  it('limpa espaços, quebras de linha e caracteres invisíveis', () => {
    expect(cleanChatText('  oi\n\n tudo   bem?‮ ', 250)).toBe('oi tudo bem?');
    expect(cleanChatText('   ', 250)).toBeNull();
    expect(cleanChatText(123, 250)).toBeNull();
    expect(cleanChatText('a'.repeat(251), 250)).toBeNull();
    expect(cleanChatText('😀'.repeat(250), 250)).toBe('😀'.repeat(250));
  });

  it('lê os nicks bloqueados um por linha ou por vírgula', () => {
    expect(parseBannedNicks('Fulano\n @Construtora , \n\nbeltrano')).toEqual(['fulano', '@construtora', 'beltrano']);
  });
});

describe('chat do app: mandar e ler', () => {
  it('guarda, copia para o Discord e entrega na ordem', async () => {
    const t = setup();
    const a = t.chat.send({ nick: 'Cobra', texto: 'oi gente', ip: '1.1.1.1' });
    t.tick(2000);
    const b = t.chat.send({ nick: 'Martinha', texto: 'oiii', ip: '2.2.2.2' });
    expect(a.ok && b.ok).toBe(true);
    await Promise.resolve();
    expect(t.mirrored.map((m) => m.texto)).toEqual(['oi gente', 'oiii']);
    expect(t.chat.since(0).map((m) => `${m.nick}: ${m.texto}`)).toEqual(['Cobra: oi gente', 'Martinha: oiii']);
    const first = t.chat.since(0)[0]!.id;
    expect(t.chat.since(first).map((m) => m.nick)).toEqual(['Martinha']);
  });

  it('não espelha links e fotos e omite mídias da leitura sem conta', async () => {
    const t = setup();
    t.chat.send({ nick: 'Cobra', texto: 'https://example.com/a', ip: 'a' });
    t.tick(2000);
    t.chat.send({ nick: 'Cobra', texto: '📷 imagem [img:1234567890abcdef]', ip: 'a' });
    t.tick(2000);
    t.chat.send({ nick: 'Cobra', texto: 'oi', ip: 'a' });
    await Promise.resolve();
    expect(t.chat.since(0)).toHaveLength(3);
    expect(t.chat.since(0, false).map(m => m.texto)).toEqual(['oi']);
    expect(t.mirrored.map(m => m.texto)).toEqual(['oi']);
  });
  it('recusa nick ou texto vazios, chat desligado e nick bloqueado (sem diferença de maiúsculas)', () => {
    expect(setup().chat.send({ nick: '', texto: 'oi', ip: 'x' })).toEqual({ ok: false, erro: 'nick' });
    expect(setup().chat.send({ nick: 'Cobra', texto: ' ', ip: 'x' })).toEqual({ ok: false, erro: 'texto' });
    expect(setup({ enabled: false }).chat.send({ nick: 'Cobra', texto: 'oi', ip: 'x' })).toEqual({ ok: false, erro: 'desligado' });
    expect(setup({ banned: ['fulano'] }).chat.send({ nick: 'FULANO', texto: 'oi', ip: 'x' })).toEqual({ ok: false, erro: 'bloqueado' });
  });

  it('pede calma: pausa entre mensagens e limite por minuto, por nick e por endereço', () => {
    const t = setup();
    expect(t.chat.send({ nick: 'Cobra', texto: '1', ip: 'a' }).ok).toBe(true);
    expect(t.chat.send({ nick: 'Cobra', texto: '2', ip: 'b' })).toEqual({ ok: false, erro: 'devagar' });
    expect(t.chat.send({ nick: 'Outro', texto: '2', ip: 'a' })).toEqual({ ok: false, erro: 'devagar' });
    let ok = 1;
    for (let i = 0; i < 30; i++) {
      t.tick(APP_CHAT_LIMITS.intervaloMs);
      if (t.chat.send({ nick: 'Cobra', texto: `m${i}`, ip: 'a' }).ok) ok++;
    }
    expect(ok).toBe(APP_CHAT_LIMITS.porMinuto);
  });

  it('guarda só as últimas mensagens e entrega no máximo uma página', () => {
    const t = setup();
    for (let i = 0; i < APP_CHAT_LIMITS.guardar + 20; i++) {
      t.tick(60_000);
      t.chat.send({ nick: 'Cobra', texto: `m${i}`, ip: 'a' });
    }
    const count = (t.db.prepare('SELECT COUNT(*) AS n FROM app_chat').get() as { n: number }).n;
    expect(count).toBe(APP_CHAT_LIMITS.guardar);
    const last = t.chat.since(0);
    expect(last).toHaveLength(APP_CHAT_LIMITS.porPagina);
    expect(last.at(-1)!.texto).toBe(`m${APP_CHAT_LIMITS.guardar + 19}`);
  });
});

describe('chat do app: rotas', () => {
  function server(chat: AppChat) {
    const db = openDb(':memory:');
    return buildServer({
      db, settings: new Settings(db), appChat: chat,
      audit: { log: vi.fn(async () => undefined), error: vi.fn(async () => undefined) },
      adminPassword: 'x'.repeat(20), sessionSecret: 'y'.repeat(40), trustProxy: false, cookieSecure: true,
      isDiscordReady: () => true, onSiteEvent: vi.fn(async () => undefined), onSettingsChanged: vi.fn(async () => undefined),
      directory: { load: async () => ({ channels: [], roles: [] }) },
    });
  }

  it('manda e lê pelo HTTP, com os códigos certos para cada erro', async () => {
    const t = setup({ banned: ['fulano'] });
    const app = server(t.chat);
    const enviar = (payload: string) => app.inject({ method: 'POST', url: '/app-chat/enviar', payload, headers: { 'content-type': 'application/json' } });

    const ok = await enviar(JSON.stringify({ nick: 'Cobra', texto: 'olá' }));
    expect(ok.statusCode).toBe(200);
    expect(ok.json().mensagem).toMatchObject({ nick: 'Cobra', texto: 'olá' });
    expect((await enviar(JSON.stringify({ nick: 'Cobra', texto: 'de novo' }))).statusCode).toBe(429);
    t.tick(5000);
    expect((await enviar(JSON.stringify({ nick: 'Fulano', texto: 'oi' }))).statusCode).toBe(403);
    expect((await enviar(JSON.stringify({ nick: 'Cobra', texto: '' }))).statusCode).toBe(400);
    expect((await enviar('isto não é json')).statusCode).toBe(400);

    const list = await app.inject({ url: '/app-chat/mensagens?desde=0' });
    expect(list.statusCode).toBe(200);
    expect(list.headers['cache-control']).toBe('no-store');
    expect(list.json().mensagens.map((m: AppChatMessage) => m.texto)).toEqual(['olá']);
  });

  it('sem o chat ligado no servidor, as rotas não existem', async () => {
    const db = openDb(':memory:');
    const app = buildServer({
      db, settings: new Settings(db),
      audit: { log: vi.fn(async () => undefined), error: vi.fn(async () => undefined) },
      adminPassword: 'x'.repeat(20), sessionSecret: 'y'.repeat(40), trustProxy: false, cookieSecure: true,
      isDiscordReady: () => true, onSiteEvent: vi.fn(async () => undefined), onSettingsChanged: vi.fn(async () => undefined),
      directory: { load: async () => ({ channels: [], roles: [] }) },
    });
    expect((await app.inject({ url: '/app-chat/mensagens' })).statusCode).toBe(404);
  });
});

describe('chat de voz do app', () => {
  function voiceSetup(channelId = 'v1') {
    const db = openDb(':memory:');
    const settings = new Settings(db);
    settings.setMany({ app_chat_voice_channel_id: channelId });
    const member = (name: string, bot = false) => ({ displayName: name, user: { bot } });
    const createInvite = vi.fn(async () => ({ url: 'https://discord.gg/voz123' }));
    const channel = {
      id: 'v1', guildId: 'g1', name: '🔊 Chat do app', isVoiceBased: () => true, createInvite,
      members: new Map([['1', member('Cobra')], ['2', member('Martinha')], ['3', member('Bot do servidor', true)]]),
    };
    const fetch = vi.fn(async (id: string) => (id === 'v1' ? channel : null));
    const guild = { channels: { fetch } };
    const ctx = { db, settings, env: { DISCORD_GUILD_ID: 'g1' }, client: { guilds: { cache: { get: () => guild } } } };
    return { ctx: ctx as never, createInvite, fetch, channel };
  }

  it('mostra quem está no canal (sem bots) e cria o convite uma vez só', async () => {
    const t = voiceSetup();
    const ler = appChatVoiceReader(t.ctx, 0);
    expect(await ler()).toEqual({ canal: '🔊 Chat do app', link: 'https://discord.gg/voz123', total: 2, nomes: ['Cobra', 'Martinha'] });
    await ler();
    expect(t.createInvite).toHaveBeenCalledTimes(1);
  });

  it('guarda a resposta por um tempo e devolve null sem canal escolhido', async () => {
    const t = voiceSetup();
    const ler = appChatVoiceReader(t.ctx, 60_000);
    await ler();
    await ler();
    expect(t.fetch).toHaveBeenCalledTimes(1);
    expect(await appChatVoiceReader(voiceSetup('').ctx)()).toBeNull();
  });

  it('sem permissão de criar convite, usa o link direto do canal', async () => {
    const t = voiceSetup();
    t.createInvite.mockRejectedValueOnce(new Error('Missing Permissions'));
    expect((await appChatVoiceReader(t.ctx, 0)())?.link).toBe('https://discord.com/channels/g1/v1');
  });

  it('a rota /app-chat/voz devolve o canal; o painel só aceita canal de voz', async () => {
    const db = openDb(':memory:');
    const chat = new AppChat(db, { enabled: () => true, bannedNicks: () => [] });
    const app = buildServer({
      db, settings: new Settings(db), appChat: chat,
      appChatVoice: async () => ({ canal: 'voz', link: 'https://discord.gg/x', total: 1, nomes: ['Cobra'] }),
      audit: { log: vi.fn(async () => undefined), error: vi.fn(async () => undefined) },
      adminPassword: 'x'.repeat(20), sessionSecret: 'y'.repeat(40), trustProxy: false, cookieSecure: true,
      isDiscordReady: () => true, onSiteEvent: vi.fn(async () => undefined), onSettingsChanged: vi.fn(async () => undefined),
      directory: { load: async () => ({ channels: [], roles: [] }) },
    });
    const r = await app.inject({ url: '/app-chat/voz' });
    expect(r.json()).toEqual({ voz: { canal: 'voz', link: 'https://discord.gg/x', total: 1, nomes: ['Cobra'] } });

    const directory = { channels: [{ id: 't1', name: 'geral', type: 'text' as const }, { id: 'v1', name: 'voz', type: 'voice' as const }], roles: [] };
    expect(validateSettings(new URLSearchParams({ app_chat_voice_channel_id: 'v1' }), directory).errors.app_chat_voice_channel_id).toBeUndefined();
    expect(validateSettings(new URLSearchParams({ app_chat_voice_channel_id: 't1' }), directory).errors.app_chat_voice_channel_id).toBe('Canal de voz inválido.');
  });
});
