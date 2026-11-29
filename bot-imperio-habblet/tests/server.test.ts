import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openDb } from '../src/db.js';
import { buildServer, createSession, isValidSession, validateSettings } from '../src/http/server.js';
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
  const app = buildServer({
    db, settings, audit,
    adminPassword: PASSWORD, sessionSecret: SECRET, webhookSecret: WEBHOOK,
    trustProxy: false, cookieSecure: true,
    isDiscordReady: () => true, onSiteEvent, onSettingsChanged,
    directory: { load: async () => directoryData },
  });
  return { app, db, settings, audit, onSiteEvent, onSettingsChanged };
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
