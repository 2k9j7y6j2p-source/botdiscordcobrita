import { describe, expect, it } from 'vitest';
import { openDb } from '../src/db.js';
import { AppPrivate } from '../src/features/appPrivate.js';
import { AppVip, vipHash } from '../src/features/appVip.js';
import { buildServer } from '../src/http/server.js';
import { Settings } from '../src/settings.js';

const DONO = '111111111111111111';
const OUTRO = '222222222222222222';
const T_DONO = 'a'.repeat(40);
const T_OUTRO = 'b'.repeat(40);
const T_NICK = 'c'.repeat(40);

async function setup(antigos: unknown = null) {
  const db = openDb(':memory:');
  let now = Date.parse('2026-12-15T12:00:00Z');
  const priv = new AppPrivate(db, null, () => now);
  const vip = new AppVip(db, async (id) => id === DONO, async () => antigos, () => now);
  const server = buildServer({
    db, settings: new Settings(db), appPrivate: priv, appVip: vip,
    audit: { log: async () => undefined, error: async () => undefined } as never,
    adminPassword: 'x'.repeat(20), sessionSecret: 'y'.repeat(40), webhookSecret: undefined, trustProxy: false, cookieSecure: false,
    isDiscordReady: () => true, onSiteEvent: async () => undefined, onSettingsChanged: async () => undefined,
    directory: { load: async () => ({ channels: [], roles: [] }) } as never,
  } as never);
  const pedir = async (method: 'GET' | 'POST' | 'OPTIONS', url: string, token?: string, body?: unknown) => {
    const r = await server.inject({ method, url, headers: { ...(token ? { 'x-app-token': token } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { payload: JSON.stringify(body) } : {}) });
    return { status: r.statusCode, json: r.body ? r.json() : null, headers: r.headers };
  };
  const ligar = async (token: string, discordId: string) => {
    const r = await pedir('POST', '/app-chat/vip/codigo', token, { nick: 'Maffi.' });
    expect(r.status).toBe(200);
    expect(priv.vincular(r.json.codigo, discordId).ok).toBe(true);
  };
  return { vip, priv, pedir, ligar, tick: (ms: number) => { now += ms; } };
}

describe('👑 VIP do app', () => {
  it('só quem é dono do servidor do Discord dá, vê e tira VIP', async () => {
    const { pedir, ligar, priv } = await setup();
    const dar = { acao: 'dar', nick: 'Fulano', dias: 30 };
    expect((await pedir('POST', '/app-chat/vip/admin', undefined, dar)).status).toBe(401);
    expect((await pedir('POST', '/app-chat/vip/admin', T_DONO, dar)).status).toBe(401);
    // entrar com o nick da pessoa dona (sem Discord) não basta
    expect(priv.entrar({ nick: 'Maffi.', token: T_NICK, ip: '9' }).ok).toBe(true);
    expect((await pedir('POST', '/app-chat/vip/admin', T_NICK, dar)).status).toBe(401);
    await ligar(T_OUTRO, OUTRO);
    expect((await pedir('POST', '/app-chat/vip/admin', T_OUTRO, dar)).json).toEqual({ erro: 'nao_dono' });
    expect((await pedir('GET', '/app-chat/vip/admin', T_OUTRO)).status).toBe(403);
    expect((await pedir('GET', '/app-chat/vip')).json).toEqual({ v: 1, vips: {} });
    await ligar(T_DONO, DONO);
    const r = await pedir('POST', '/app-chat/vip/admin', T_DONO, dar);
    expect(r.status).toBe(200);
    expect(r.json.vips.map((v: { nick: string }) => v.nick)).toEqual(['Fulano']);
  });

  it('a lista pública não mostra nicks, ignora maiúsculas e @, e respeita o prazo', async () => {
    const { pedir, ligar, tick } = await setup();
    await ligar(T_DONO, DONO);
    await pedir('POST', '/app-chat/vip/admin', T_DONO, { acao: 'dar', nick: '@Fulano', dias: 1 });
    await pedir('POST', '/app-chat/vip/admin', T_DONO, { acao: 'dar', nick: 'Zé.Coração', dias: 0 });
    let r = await pedir('GET', '/app-chat/vip');
    expect(JSON.stringify(r.json).toLowerCase()).not.toContain('fulano');
    expect(r.json.vips[vipHash('fulano')]).toBeGreaterThan(0);
    expect(r.json.vips[vipHash('zé.coração')]).toBe(0);
    expect(r.headers['access-control-allow-origin']).toBe('*');
    tick(86_400_001);
    r = await pedir('GET', '/app-chat/vip');
    expect(Object.keys(r.json.vips)).toEqual([vipHash('zé.coração')]);
    // dar de novo renova; tirar tira na hora
    await pedir('POST', '/app-chat/vip/admin', T_DONO, { acao: 'dar', nick: 'FULANO', dias: 7 });
    expect(Object.keys((await pedir('GET', '/app-chat/vip')).json.vips)).toHaveLength(2);
    await pedir('POST', '/app-chat/vip/admin', T_DONO, { acao: 'tirar', nick: 'fulano' });
    expect(Object.keys((await pedir('GET', '/app-chat/vip')).json.vips)).toHaveLength(1);
  });

  it('recusa nick e prazo errados', async () => {
    const { pedir, ligar } = await setup();
    await ligar(T_DONO, DONO);
    for (const ruim of [{ nick: '', dias: 1 }, { nick: 'dois nomes', dias: 1 }, { nick: '@', dias: 1 }, { nick: 'x', dias: -1 }, { nick: 'x', dias: 1.5 }, { nick: 'x', dias: 9999 }, { nick: 'x', dias: '5' }, { nick: 'x' }]) {
      expect((await pedir('POST', '/app-chat/vip/admin', T_DONO, { acao: 'dar', ...ruim })).status).toBe(400);
    }
    expect((await pedir('POST', '/app-chat/vip/admin', T_DONO, { acao: 'outra' })).status).toBe(400);
    expect((await pedir('OPTIONS', '/app-chat/vip/admin')).headers['access-control-allow-headers']).toContain('x-app-token');
  });

  it('traz os VIPs da lista antiga, sem os vencidos e revogados e sem mudar quem já está', async () => {
    const { pedir, ligar, vip } = await setup({ version: 1, users: {
      ana: { status: 'vip', expires: '2027-12-13T23:59:59Z' }, bia: { status: 'vip', expires: null }, caio: { status: 'revogado', expires: null },
      duda: { status: 'vip', expires: '2020-01-01T00:00:00Z' }, eva: { status: 'vip', expires: 'x' } } });
    await ligar(T_DONO, DONO);
    vip.dar('Bia', 5);
    const antes = vip.lista()[0]!.ate;
    const r = await pedir('POST', '/app-chat/vip/admin', T_DONO, { acao: 'importar' });
    expect(r.json.novos).toBe(1);
    expect(r.json.vips.map((v: { nick: string }) => v.nick).sort()).toEqual(['Bia', 'ana']);
    expect(vip.lista().find((v) => v.nick === 'Bia')!.ate).toBe(antes);
  });

  it('lista antiga fora do ar: avisa e não muda nada', async () => {
    const { pedir, ligar } = await setup(null);
    await ligar(T_DONO, DONO);
    expect((await pedir('POST', '/app-chat/vip/admin', T_DONO, { acao: 'importar' })).status).toBe(502);
  });
});
