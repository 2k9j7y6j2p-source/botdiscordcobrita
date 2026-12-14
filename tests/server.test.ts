import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openDb } from '../src/db.js';
import { announceableChannels, buildServer, createSession, imageExtension, isValidSession, validateAnnouncement, validateSettings } from '../src/http/server.js';
import { signPayload } from '../src/lib/signature.js';
import { Settings } from '../src/settings.js';

const PASSWORD = 'palavra-passe-de-teste';
const SECRET = 'x'.repeat(40);
const WEBHOOK = 'y'.repeat(32);
const directoryData = {
  channels: [{ id: '10', name: 'logs<b>', type: 'text' as const }, { id: '20', name: 'TICKETS', type: 'category' as const }],
  roles: [{ id: '30', name: 'Staff' }, { id: '31', name: 'Membro' }],
};

function setup() {
  const db = openDb(':memory:');
  const settings = new Settings(db);
  const audit = { log: vi.fn(async () => undefined), error: vi.fn(async () => undefined) };
  const onSiteEvent = vi.fn(async () => undefined);
  const onSettingsChanged = vi.fn(async () => undefined);
  const transcriptsDir = mkdtempSync(join(tmpdir(), 'painel-transcripts-'));
  const enviarAtualizacao = vi.fn(async (_texto: string | null): Promise<{ ok: true; url: string } | { ok: false; erro: string }> => ({ ok: true, url: 'https://discord.com/channels/1/2/3' }));
  const announce = vi.fn(async (input: { channelIds: string[] }) => input.channelIds.map((channelId) => ({ channelId, ok: true, url: `https://discord.com/channels/g/${channelId}/1` })));
  const app = buildServer({
    db, settings, audit,
    adminPassword: PASSWORD, sessionSecret: SECRET, webhookSecret: WEBHOOK,
    trustProxy: false, cookieSecure: true,
    isDiscordReady: () => true, onSiteEvent, onSettingsChanged,
    directory: { load: async () => directoryData },
    uploadsDir: mkdtempSync(join(tmpdir(), 'painel-uploads-')),
    transcriptsDir,
    announce,
    enviarAtualizacao,
  });
  return { app, db, settings, audit, onSiteEvent, onSettingsChanged, announce, enviarAtualizacao, transcriptsDir };
}

let t: ReturnType<typeof setup>;
beforeEach(() => { t = setup(); });

const form = (values: Record<string, string | string[]>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(values)) for (const item of [v].flat()) p.append(k, item);
  return p.toString();
};
const post = (url: string, payload: string, cookie?: string) => t.app.inject({
  method: 'POST', url, payload,
  headers: { 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
});

async function login() {
  const res = await post('/admin/login', form({ password: PASSWORD }));
  const cookie = String(res.headers['set-cookie']).split(';')[0]!;
  const page = await t.app.inject({ url: '/admin', headers: { cookie } });
  const csrf = /name="csrf" value="([^"]+)"/.exec(page.body)![1]!;
  return { cookie, csrf, res, page };
}

const signed = (event: unknown, secret = WEBHOOK, ts = String(Math.floor(Date.now() / 1000))) => {
  const payload = JSON.stringify(event);
  return t.app.inject({
    method: 'POST', url: '/webhooks/site', payload,
    headers: { 'content-type': 'application/json', 'x-imperio-timestamp': ts, 'x-imperio-signature': signPayload(secret, ts, payload) },
  });
};

/** Todos os valores atuais, para simular o envio do formulário completo. */
const allValues = (settings: Settings, extra: Record<string, string | string[]> = {}) => ({
  welcome_title: settings.get('welcome_title'),
  embed_color: settings.get('embed_color'),
  ...extra,
});

describe('webhook do site', () => {
  it('aceita um evento assinado e processa-o', async () => {
    const res = await signed({ id: 'e1', type: 'possible_rare.created', data: { id: 5 } });
    expect(res.statusCode).toBe(202);
    expect(t.onSiteEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'possible_rare.created', data: expect.objectContaining({ id: '5' }) }));
  });
  it('o mesmo evento repetido só é processado uma vez', async () => {
    await signed({ id: 'e1', type: 't' });
    const res = await signed({ id: 'e1', type: 't' });
    expect(res.json()).toEqual({ status: 'duplicate' });
    expect(t.onSiteEvent).toHaveBeenCalledTimes(1);
  });
  it('rejeita assinatura errada, sem assinatura e pedido antigo', async () => {
    expect((await signed({ id: 'e', type: 't' }, 'z'.repeat(32))).statusCode).toBe(401);
    const none = await t.app.inject({ method: 'POST', url: '/webhooks/site', payload: '{}', headers: { 'content-type': 'application/json' } });
    expect(none.statusCode).toBe(401);
    expect((await signed({ id: 'e', type: 't' }, WEBHOOK, '1000')).statusCode).toBe(401);
    expect(t.onSiteEvent).not.toHaveBeenCalled();
  });
  it('rejeita JSON e eventos inválidos mesmo assinados', async () => {
    expect((await signed({ nada: 1 })).statusCode).toBe(400);
  });
  it('uma falha permite que o site volte a enviar o evento', async () => {
    t.onSiteEvent.mockRejectedValueOnce(new Error('Discord em baixo'));
    await signed({ id: 'e9', type: 't' });
    await new Promise((r) => setTimeout(r, 10));
    expect(t.audit.error).toHaveBeenCalled();
    expect((await signed({ id: 'e9', type: 't' })).statusCode).toBe(202);
  });
});

describe('painel de administração', () => {
  it('sem sessão redireciona para o login', async () => {
    const res = await t.app.inject({ url: '/admin' });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe('/admin/login');
  });
  it('palavra-passe errada falha e bloqueia ao fim de 5 tentativas', async () => {
    for (let i = 0; i < 5; i++) expect((await post('/admin/login', form({ password: 'errada' }))).statusCode).toBe(401);
    expect((await post('/admin/login', form({ password: PASSWORD }))).statusCode).toBe(429);
  });
  it('o cookie é seguro', async () => {
    const { res } = await login();
    expect(String(res.headers['set-cookie'])).toMatch(/HttpOnly/);
    expect(String(res.headers['set-cookie'])).toMatch(/SameSite=Strict/);
    expect(String(res.headers['set-cookie'])).toMatch(/Secure/);
  });
  it('apresenta os campos e escapa nomes vindos do Discord', async () => {
    const { page } = await login();
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('logs&lt;b&gt;');
    expect(page.body).not.toContain('logs<b>');
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");
  });
  it('guardar sem token CSRF é recusado', async () => {
    const { cookie } = await login();
    const res = await post('/admin/settings', form(allValues(t.settings, { logs_channel_id: '10' })), cookie);
    expect(res.statusCode).toBe(403);
    expect(t.settings.get('logs_channel_id')).toBe('');
  });
  it('guardar sem sessão é recusado', async () => {
    const res = await post('/admin/settings', form(allValues(t.settings, { csrf: 'x', logs_channel_id: '10' })));
    expect(res.statusCode).toBe(303);
    expect(t.settings.get('logs_channel_id')).toBe('');
  });
  it('guarda, regista nos logs e atualiza as mensagens fixas', async () => {
    const { cookie, csrf } = await login();
    const res = await post('/admin/settings', form(allValues(t.settings, { csrf, logs_channel_id: '10', staff_role_ids: ['30', '31'], tickets_category_id: '20' })), cookie);
    expect(res.statusCode).toBe(303);
    expect(t.settings.get('logs_channel_id')).toBe('10');
    expect(t.settings.ids('staff_role_ids')).toEqual(['30', '31']);
    expect(t.audit.log).toHaveBeenCalled();
    expect(t.onSettingsChanged).toHaveBeenCalled();
  });
  it('valores inválidos não guardam nada e mostram o erro', async () => {
    const { cookie, csrf } = await login();
    const res = await post('/admin/settings', form(allValues(t.settings, { csrf, logs_channel_id: '999', welcome_title: 'Novo' })), cookie);
    expect(res.statusCode).toBe(422);
    expect(res.body).toContain('Canal inválido');
    expect(res.body).toContain('value="Novo"');
    expect(res.body).toContain('href="#f-logs_channel_id"');
    expect(t.settings.get('welcome_title')).not.toBe('Novo');
  });
  it('sessões adulteradas ou expiradas são inválidas', () => {
    const token = createSession(SECRET, 1000);
    expect(isValidSession(SECRET, token, 1000)).toBe(true);
    expect(isValidSession(SECRET, `${token}x`, 1000)).toBe(false);
    expect(isValidSession('outro', token, 1000)).toBe(false);
    expect(isValidSession(SECRET, token, 1000 + 13 * 3600_000)).toBe(false);
    expect(isValidSession(SECRET, undefined)).toBe(false);
  });
  it('validação recusa links perigosos, cores e canal usado como categoria', () => {
    const { errors } = validateSettings(new URLSearchParams({
      embed_color: 'azul', welcome_image_url: 'javascript:alert(1)', tickets_category_id: '10', logs_channel_id: '20',
    }), directoryData);
    expect(Object.keys(errors).sort()).toEqual(['embed_color', 'logs_channel_id', 'tickets_category_id', 'welcome_image_url']);
  });
  it('a saúde do serviço não exige sessão', async () => {
    expect((await t.app.inject({ url: '/health' })).json()).toEqual({ status: 'ok', discord: true });
  });
});

describe('imagens do painel', () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
  const upload = (body: Buffer, headers: Record<string, string>) => t.app.inject({ method: 'POST', url: '/admin/upload', payload: body, headers });

  it('reconhece o formato pelos primeiros bytes', () => {
    expect(imageExtension(png)).toBe('png');
    expect(imageExtension(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe('jpg');
    expect(imageExtension(Buffer.from('<svg onload=alert(1)>xxxxxxxx'))).toBeNull();
  });

  it('guarda a imagem enviada e serve-a publicamente', async () => {
    const { cookie, csrf } = await login();
    const res = await upload(png, { cookie, 'x-csrf': csrf, 'content-type': 'image/png' });
    expect(res.statusCode).toBe(200);
    const url = res.json<{ url: string }>().url;
    expect(url).toMatch(/^http:\/\/[^/]+\/media\/[a-f0-9]{16}\.png$/);
    const media = await t.app.inject({ url: new URL(url).pathname });
    expect(media.statusCode).toBe(200);
    expect(media.headers['content-type']).toBe('image/png');
    expect(media.rawPayload.equals(png)).toBe(true);
  });

  it('recusa envios sem sessão, sem CSRF ou que não sejam imagens', async () => {
    expect((await upload(png, { 'content-type': 'image/png' })).statusCode).toBe(401);
    const { cookie, csrf } = await login();
    expect((await upload(png, { cookie, 'x-csrf': 'errado', 'content-type': 'image/png' })).statusCode).toBe(403);
    expect((await upload(Buffer.from('<svg>xxxxxxxxxxxx</svg>'), { cookie, 'x-csrf': csrf, 'content-type': 'image/svg+xml' })).statusCode).toBe(415);
  });

  it('não serve nomes fora do padrão (sem sair da pasta)', async () => {
    expect((await t.app.inject({ url: '/media/..%2F..%2Fbot.sqlite' })).statusCode).toBe(404);
    expect((await t.app.inject({ url: '/media/0123456789abcdef.png' })).statusCode).toBe(404);
  });

  it('o campo de imagem aceita um endereço e recusa texto solto', () => {
    const ok = validateSettings(new URLSearchParams({ welcome_image_url: 'https://exemplo.com/media/a.png', embed_color: '#C9A227' }), directoryData);
    expect(ok.errors.welcome_image_url).toBeUndefined();
    const bad = validateSettings(new URLSearchParams({ welcome_image_url: 'javascript:alert(1)', embed_color: '#C9A227' }), directoryData);
    expect(bad.errors.welcome_image_url).toBeDefined();
  });

  it('o painel e o script carregam do próprio bot', async () => {
    const { page } = await login();
    expect(page.body).toMatch(/src="\/admin\/painel\.js\?v=[a-f0-9]{10}"/);
    expect(page.body).not.toMatch(/src="https?:/);
    expect(page.headers['content-security-policy']).toContain("script-src 'self'");
    expect((await t.app.inject({ url: '/admin/painel.js' })).statusCode).toBe(200);
  });
});

describe('transcripts dos tickets no painel', () => {
  it('só abrem com sessão e não servem outros ficheiros', async () => {
    writeFileSync(join(t.transcriptsDir, 'ticket-0007.html'), '<p>conversa secreta</p>');
    const semSessao = await t.app.inject({ url: '/admin/transcripts/ticket-0007.html' });
    expect(semSessao.statusCode).toBe(303);
    expect(semSessao.body).not.toContain('conversa secreta');
    const { cookie } = await login();
    const lista = await t.app.inject({ url: '/admin/transcripts', headers: { cookie } });
    expect(lista.body).toContain('href="/admin/transcripts/ticket-0007.html"');
    const aberto = await t.app.inject({ url: '/admin/transcripts/ticket-0007.html', headers: { cookie } });
    expect(aberto.statusCode).toBe(200);
    expect(aberto.body).toContain('conversa secreta');
    expect(aberto.headers['content-security-policy']).toContain("script-src 'self'");
    expect((await t.app.inject({ url: '/admin/transcripts/..%2Fbot.sqlite', headers: { cookie } })).statusCode).toBe(404);
  });
});

describe('anúncio geral pelo painel', () => {
  const dir = {
    channels: [
      { id: 'geral', name: 'chat-geral', type: 'text' as const, parentId: 'com' },
      { id: 'regras', name: 'regras', type: 'text' as const, parentId: 'portaria' },
      { id: 'eq', name: 'equipe', type: 'text' as const, parentId: 'equipe' },
      { id: 'com', name: 'COMUNIDADE', type: 'category' as const },
    ],
    roles: [{ id: '30', name: 'Staff' }],
  };

  it('mostra os canais bloqueados do /anuncio (como regras) marcados como reservados', () => {
    t.settings.setMany({ announcement_blocked_channel_ids: 'regras', announcement_blocked_category_ids: 'equipe' });
    expect(announceableChannels(dir, t.settings).map((c) => [c.id, c.reserved])).toEqual([['geral', false], ['regras', true], ['eq', true]]);
  });

  it('aceita publicar no canal de regras pelo painel', () => {
    t.settings.setMany({ announcement_blocked_channel_ids: 'regras' });
    const v = validateAnnouncement(new URLSearchParams([['a_channels', 'regras'], ['a_title', 'Regras'], ['a_body', 'Leia com atenção']]), dir, t.settings);
    expect(v.errors).toEqual({});
    expect(v.input.channelIds).toEqual(['regras']);
  });

  it('valida canais, textos e menção', () => {
    t.settings.setMany({ announcement_blocked_channel_ids: 'regras' });
    const ok = validateAnnouncement(new URLSearchParams([['a_channels', 'geral'], ['a_channels', 'eq'], ['a_title', 'Evento'], ['a_body', 'Hoje às 20h'], ['a_mention', 'everyone']]), dir, t.settings);
    expect(ok.errors).toEqual({});
    expect(ok.input.channelIds).toEqual(['geral', 'eq']);
    const bad = validateAnnouncement(new URLSearchParams([['a_channels', 'nao-existe'], ['a_mention', '999']]), dir, t.settings);
    expect(Object.keys(bad.errors).sort()).toEqual(['a_body', 'a_channels', 'a_mention', 'a_title']);
  });

  it('mostra o canal reservado no painel com 🔒 e fora do Marcar todos', async () => {
    t.settings.setMany({ announcement_blocked_channel_ids: '10' });
    const { page } = await login();
    expect(page.body).toContain('name="a_channels" value="10" data-reserved');
    expect(page.body).toContain('🔒');
  });

  it('publica nos canais escolhidos e mostra o resultado', async () => {
    const { cookie, csrf, page } = await login();
    expect(page.body).toContain('action="/admin/announce"');
    const res = await post('/admin/announce', form({ csrf, a_channels: ['10'], a_title: 'Sorteio', a_body: 'Participe!', a_mention: '' }), cookie);
    expect(res.statusCode).toBe(200);
    expect(t.announce).toHaveBeenCalledWith(expect.objectContaining({ channelIds: ['10'], title: 'Sorteio', body: 'Participe!' }));
    expect(res.body).toContain('Anúncio publicado em 1 canal');
    expect(res.body).toContain('data-start-tab="anuncio"');
  });

  it('não publica sem sessão, sem CSRF ou com erros', async () => {
    expect((await post('/admin/announce', form({ a_channels: ['10'], a_title: 'x', a_body: 'y' }))).statusCode).toBe(303);
    const { cookie, csrf } = await login();
    expect((await post('/admin/announce', form({ csrf: 'errado', a_channels: ['10'], a_title: 'x', a_body: 'y' }), cookie)).statusCode).toBe(403);
    const res = await post('/admin/announce', form({ csrf, a_title: 'x', a_body: 'y' }), cookie);
    expect(res.statusCode).toBe(422);
    expect(res.body).toContain('Escolha pelo menos um canal');
    expect(t.announce).not.toHaveBeenCalled();
  });
});

describe('página do Assistente de Construção', () => {
  const raw = [
    '// ==UserScript==',
    '// @name Assistente de Construção',
    '// @updateURL https://raw.githubusercontent.com/2k9j7y6j2p-source/copiador-de-quarto/main/copiador-de-quarto.user.js',
    '// @downloadURL https://raw.githubusercontent.com/2k9j7y6j2p-source/copiador-de-quarto/main/copiador-de-quarto.user.js',
    '// ==/UserScript==',
    'console.log(1);',
  ].join('\n');

  it('a vitrine é pública e aponta para o instalador', async () => {
    const res = await t.app.inject({ url: '/assistente' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('href="/assistente-de-construcao.user.js"');
    expect(res.body).toContain('regras do Habblet');
  });

  it('serve o userscript e aponta as atualizações para o próprio domínio', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, text: async () => raw })));
    try {
      const res = await t.app.inject({ url: '/assistente-de-construcao.user.js' });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toContain('text/javascript');
      expect(res.body).toContain('==UserScript==');
      expect(res.body).toContain('/assistente-de-construcao.user.js');
      expect(res.body).not.toContain('raw.githubusercontent.com');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('avisa quando o GitHub não responde e não há cópia', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, text: async () => '' })));
    try {
      const res = await t.app.inject({ url: '/assistente-claude.user.js' });
      expect(res.statusCode).toBe(502);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});


describe('painel: botão 📢 Enviar aviso de atualização', () => {
  it('manda com a mensagem (com emoji) e mostra o link; erro e exceção aparecem no painel sem página de erro', async () => {
    const { cookie, csrf } = await login();
    let res = await post('/admin/atualizacao', form({ csrf, mensagem: '📷 Imagens no chat čøbřǎ ťööłs' }), cookie);
    expect(res.statusCode).toBe(200);
    expect(t.enviarAtualizacao).toHaveBeenCalledWith('📷 Imagens no chat čøbřǎ ťööłs');
    expect(res.body).toContain('Aviso de atualização enviado no Discord');
    t.enviarAtualizacao.mockResolvedValueOnce({ ok: false, erro: 'sem canal' });
    res = await post('/admin/atualizacao', form({ csrf, mensagem: '' }), cookie);
    expect(res.statusCode).toBe(200);
    expect(t.enviarAtualizacao).toHaveBeenLastCalledWith(null);
    expect(res.body).toContain('não foi enviado: sem canal');
    t.enviarAtualizacao.mockRejectedValueOnce(new Error('caiu'));
    res = await post('/admin/atualizacao', form({ csrf }), cookie);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('não foi enviado: caiu');
  });
});
