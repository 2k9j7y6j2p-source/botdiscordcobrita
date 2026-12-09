import { describe, expect, it, vi } from 'vitest';
import { openDb } from '../src/db.js';
import { AppPrivate, hashToken, PRIV_LIMITS, type PrivateDiscord } from '../src/features/appPrivate.js';
import { buildServer } from '../src/http/server.js';
import { Settings } from '../src/settings.js';

const TOKEN_A = 'a'.repeat(40);
const TOKEN_B = 'b'.repeat(40);
const TOKEN_C = 'c'.repeat(40);

function fakeDiscord() {
  const log: string[] = [];
  const d: PrivateDiscord = {
    criarVoz: vi.fn(async (nome: string, membros: string[]) => { log.push(`criar ${nome} ${membros.join(',')}`); return 'voz1'; }),
    permitir: vi.fn(async (c: string, id: string) => { log.push(`permitir ${c} ${id}`); }),
    tirar: vi.fn(async (c: string, id: string) => { log.push(`tirar ${c} ${id}`); }),
    apagarVoz: vi.fn(async (c: string) => { log.push(`apagar ${c}`); }),
    voz: vi.fn(async () => ({ link: 'https://discord.com/channels/1/voz1', total: 1 })),
    avisar: vi.fn(async (id: string) => { log.push(`avisar ${id}`); }),
    buscar: vi.fn(async (q: string) => [{ id: '999999999999999999', nome: `Martinha (${q})` }]),
    membro: vi.fn(async (id: string) => (id === '999999999999999999' ? 'Martinha' : id === '888888888888888888' ? 'Cobra' : null)),
  };
  return { d, log };
}

function setup(discord: PrivateDiscord | null = null) {
  const db = openDb(':memory:');
  let now = 5_000_000;
  const priv = new AppPrivate(db, discord, () => now);
  const ligar = (token: string, nick: string, discordId: string) => {
    const r = priv.pedirCodigo({ nick, token, ip: `ip-${nick}` });
    if (!r.ok) throw new Error(r.erro);
    const v = priv.vincular(r.codigo.toLowerCase(), discordId);
    if (!v.ok) throw new Error(v.erro);
    return priv.conta(token)!;
  };
  return { db, priv, ligar, tick: (ms: number) => { now += ms; } };
}

describe('chats privados: vinculação', () => {
  it('código de 6 letras liga a chave ao Discord; só o hash fica guardado', () => {
    const { db, priv } = setup();
    const r = priv.pedirCodigo({ nick: 'Cobra', token: TOKEN_A, ip: '1' });
    expect(r.ok && /^[A-HJ-NP-Z2-9]{6}$/.test(r.codigo)).toBe(true);
    expect(priv.conta(TOKEN_A)).toBeNull();
    expect(priv.vincular(r.ok ? ` ${r.codigo.toLowerCase()} ` : '', '111111111111111111')).toEqual({ ok: true, nick: 'Cobra' });
    expect(priv.conta(TOKEN_A)).toEqual({ discordId: '111111111111111111', nick: 'Cobra' });
    const salvo = JSON.stringify(db.prepare('SELECT * FROM app_links').all());
    expect(salvo).not.toContain(TOKEN_A);
    expect(salvo).toContain(hashToken(TOKEN_A));
    // o código só vale uma vez
    expect(priv.vincular(r.ok ? r.codigo : '', '222222222222222222')).toEqual({ ok: false, erro: 'codigo' });
  });

  it('código vence em 15 min; chave curta é recusada; muitos pedidos = devagar', () => {
    const { priv, tick } = setup();
    const r = priv.pedirCodigo({ nick: 'Cobra', token: TOKEN_A, ip: '1' });
    tick(PRIV_LIMITS.codigoMin * 60_000 + 1);
    expect(priv.vincular(r.ok ? r.codigo : '', '111111111111111111')).toEqual({ ok: false, erro: 'codigo' });
    expect(priv.pedirCodigo({ nick: 'Cobra', token: 'curta', ip: '2' })).toEqual({ ok: false, erro: 'token' });
    expect(priv.pedirCodigo({ nick: '  ', token: TOKEN_A, ip: '2' })).toEqual({ ok: false, erro: 'nick' });
    for (let i = 0; i < 5; i++) expect(priv.pedirCodigo({ nick: 'X', token: TOKEN_B, ip: '3' }).ok).toBe(true);
    expect(priv.pedirCodigo({ nick: 'X', token: TOKEN_B, ip: '3' })).toEqual({ ok: false, erro: 'devagar' });
    expect(priv.conta('x'.repeat(40))).toBeNull();
    expect(priv.conta(undefined)).toBeNull();
  });
});

describe('chats privados: grupos', () => {
  it('cria com canal de voz, convida pelo nick de quem vinculou, conversa, sai e apaga', async () => {
    const { d, log } = fakeDiscord();
    const { priv, ligar, tick } = setup(d);
    const cobra = ligar(TOKEN_A, 'Cobra', '111111111111111111');
    const marta = ligar(TOKEN_B, 'Martinha', '222222222222222222');
    const sugar = ligar(TOKEN_C, 'Sugarfriend', '333333333333333333');

    const g = await priv.criar(cobra, '  Amigas  ');
    expect(g.ok).toBe(true);
    const id = g.ok ? g.grupo : 0;
    expect(log).toEqual(['criar Amigas 111111111111111111']);

    expect(await priv.convidar(cobra, id, 'ninguem')).toEqual({ ok: false, erro: 'nao_vinculado' });
    expect(await priv.convidar(cobra, id, 'martinha')).toEqual({ ok: true, nick: 'Martinha' });
    expect(await priv.convidar(cobra, id, 'MARTINHA')).toEqual({ ok: false, erro: 'ja_membro' });
    expect(log.slice(1)).toEqual(['permitir voz1 222222222222222222', 'avisar 222222222222222222']);
    // quem não é membro não vê nem convida
    expect(await priv.convidar(sugar, id, 'Sugarfriend')).toEqual({ ok: false, erro: 'grupo' });
    expect(priv.mensagens(sugar, id, 0)).toEqual({ ok: false, erro: 'grupo' });
    expect(await priv.grupos(sugar)).toEqual([]);

    const lista = await priv.grupos(marta);
    expect(lista).toEqual([{ id, nome: 'Amigas', dono: false, membros: ['Cobra', 'Martinha'], voz: { link: 'https://discord.com/channels/1/voz1', total: 1 }, ultima: null }]);

    expect(priv.enviar(cobra, id, ' oi  amiga ')).toMatchObject({ ok: true, mensagem: { nick: 'Cobra', texto: 'oi amiga' } });
    expect(priv.enviar(cobra, id, 'de novo')).toEqual({ ok: false, erro: 'devagar' });
    tick(1000);
    expect(priv.enviar(marta, id, 'oii')).toMatchObject({ ok: true });
    expect(priv.enviar(sugar, id, 'intrusa')).toEqual({ ok: false, erro: 'grupo' });
    const m = priv.mensagens(marta, id, 0);
    expect(m.ok && m.mensagens.map((x) => x.texto)).toEqual(['oi amiga', 'oii']);
    const desde = m.ok ? m.mensagens[0]!.id : 0;
    expect((await priv.grupos(cobra))[0]!.ultima).toEqual({ id: desde + 1, nick: 'Martinha' });
    const m2 = priv.mensagens(marta, id, desde);
    expect(m2.ok && m2.mensagens.map((x) => x.texto)).toEqual(['oii']);

    // membro sai: tira a permissão do canal de voz
    expect(await priv.sair(marta, id)).toEqual({ ok: true, apagado: false });
    expect(log.at(-1)).toBe('tirar voz1 222222222222222222');
    // dona sai: o chat e o canal de voz são apagados
    await priv.convidar(cobra, id, 'Sugarfriend');
    expect(await priv.sair(cobra, id)).toEqual({ ok: true, apagado: true });
    expect(log.at(-1)).toBe('apagar voz1');
    expect(await priv.grupos(sugar)).toEqual([]);
  });

  it('funciona sem Discord (sem voz) e limita a quantidade de chats', async () => {
    const { priv, ligar } = setup(null);
    const cobra = ligar(TOKEN_A, 'Cobra', '111111111111111111');
    expect(await priv.criar(cobra, '   ')).toEqual({ ok: false, erro: 'nome' });
    for (let i = 0; i < PRIV_LIMITS.gruposPorPessoa; i++) expect((await priv.criar(cobra, `g${i}`)).ok).toBe(true);
    expect(await priv.criar(cobra, 'mais um')).toEqual({ ok: false, erro: 'cheio' });
    const g = await priv.grupos(cobra);
    expect(g[0]).toMatchObject({ dono: true, voz: null });
  });

  it('se o Discord falhar ao criar a voz, o chat é criado mesmo assim', async () => {
    const { d } = fakeDiscord();
    d.criarVoz = async () => { throw new Error('sem permissão'); };
    const { priv, ligar } = setup(d);
    const cobra = ligar(TOKEN_A, 'Cobra', '111111111111111111');
    expect((await priv.criar(cobra, 'X')).ok).toBe(true);
  });
});

describe('chats privados: sem código (pelo nick)', () => {
  it('entra pelo nick, lista quem usa o app e escolhe o nome do Discord para a voz', async () => {
    const { d, log } = fakeDiscord();
    const db = openDb(':memory:');
    const priv = new AppPrivate(db, d);
    const r = priv.entrar({ nick: 'Cobra', token: TOKEN_A, ip: '1' });
    expect(r).toEqual({ ok: true, conta: { discordId: 'nick:cobra', nick: 'Cobra' } });
    expect(priv.conta(TOKEN_A)).toEqual({ discordId: 'nick:cobra', nick: 'Cobra' });
    const marta = (priv.entrar({ nick: 'Martinha', token: TOKEN_B, ip: '2' }) as { conta: { discordId: string; nick: string } }).conta;
    priv.entrar({ nick: 'Sugarfriend', token: TOKEN_C, ip: '3' });
    const cobra = priv.conta(TOKEN_A)!;
    expect(priv.pessoas(cobra, 'mar')).toEqual(['Martinha']);
    expect(priv.pessoas(cobra, '').sort()).toEqual(['Martinha', 'Sugarfriend']); // não mostra a própria pessoa
    // sem Discord escolhido: o chat é criado sem membro no canal de voz
    const g = await priv.criar(cobra, 'Amigas');
    const id = g.ok ? g.grupo : 0;
    expect(log).toEqual(['criar Amigas ']);
    expect(await priv.convidar(cobra, id, 'martinha')).toEqual({ ok: true, nick: 'Martinha' });
    expect(log).toHaveLength(1);
    // Martinha escolhe o nome dela no Discord: ganha a voz do chat
    expect(await priv.membrosDiscord('mart')).toEqual([{ id: '999999999999999999', nome: 'Martinha (mart)' }]);
    expect(await priv.definirDiscord(marta, '999999999999999999')).toEqual({ ok: true, nome: 'Martinha' });
    expect(log.at(-1)).toBe('permitir voz1 999999999999999999');
    expect(await priv.discordNome(marta)).toBe('Martinha');
    expect(await priv.definirDiscord(marta, '777777777777777777')).toEqual({ ok: false, erro: 'discord' });
    expect(await priv.definirDiscord(marta, 'abc')).toEqual({ ok: false, erro: 'discord' });
    // trocar de nome no Discord tira o antigo
    expect((await priv.definirDiscord(marta, '888888888888888888')).ok).toBe(true);
    expect(log.slice(-2)).toEqual(['tirar voz1 999999999999999999', 'permitir voz1 888888888888888888']);
    // nick vazio ou chave curta
    expect(priv.entrar({ nick: ' ', token: TOKEN_A, ip: '9' })).toEqual({ ok: false, erro: 'nick' });
    expect(priv.entrar({ nick: 'X', token: 'curta', ip: '9' })).toEqual({ ok: false, erro: 'token' });
  });
});

describe('chats privados: rotas', () => {
  it('pede código, exige a chave e responde os grupos', async () => {
    const db = openDb(':memory:');
    const settings = new Settings(db);
    const priv = new AppPrivate(db, null);
    const app = buildServer({
      db, settings, appPrivate: priv,
      audit: { log: async () => undefined, error: async () => undefined },
      directory: { load: async () => ({ channels: [], roles: [] }) },
      adminPassword: 'x'.repeat(12), sessionSecret: 'y'.repeat(32), trustProxy: false, cookieSecure: false,
      onSiteEvent: async () => undefined, onSettingsChanged: async () => undefined, isDiscordReady: () => true,
    });
    const json = { 'content-type': 'application/json' };
    let r = await app.inject({ method: 'POST', url: '/app-chat/conta/codigo', headers: { ...json, 'x-app-token': TOKEN_A }, payload: { nick: 'Cobra' } });
    expect(r.statusCode).toBe(200);
    const codigo = r.json().codigo as string;
    r = await app.inject({ method: 'GET', url: '/app-chat/grupos', headers: { 'x-app-token': TOKEN_A } });
    expect(r.statusCode).toBe(401);
    r = await app.inject({ method: 'GET', url: '/app-chat/conta', headers: { 'x-app-token': TOKEN_A } });
    expect(r.json()).toEqual({ conta: null });
    priv.vincular(codigo, '111111111111111111');
    r = await app.inject({ method: 'GET', url: '/app-chat/conta', headers: { 'x-app-token': TOKEN_A } });
    expect(r.json()).toEqual({ conta: { nick: 'Cobra', discord: null } });
    r = await app.inject({ method: 'POST', url: '/app-chat/grupos', headers: { ...json, 'x-app-token': TOKEN_A }, payload: { nome: 'Amigas' } });
    expect(r.statusCode).toBe(200);
    const id = r.json().grupo as number;
    r = await app.inject({ method: 'POST', url: `/app-chat/grupos/${id}/enviar`, headers: { ...json, 'x-app-token': TOKEN_A }, payload: { texto: 'oi' } });
    expect(r.json().mensagem.texto).toBe('oi');
    r = await app.inject({ method: 'GET', url: `/app-chat/grupos/${id}/mensagens?desde=0`, headers: { 'x-app-token': TOKEN_A } });
    expect(r.json().mensagens).toHaveLength(1);
    r = await app.inject({ method: 'POST', url: `/app-chat/grupos/${id}/convidar`, headers: { ...json, 'x-app-token': TOKEN_A }, payload: { nick: 'Ninguem' } });
    expect(r.statusCode).toBe(404);
    expect(r.json()).toEqual({ erro: 'nao_vinculado' });
    r = await app.inject({ method: 'POST', url: '/app-chat/grupos/999/sair', headers: { 'x-app-token': TOKEN_A } });
    expect(r.statusCode).toBe(404);
    r = await app.inject({ method: 'GET', url: '/app-chat/grupos', headers: { 'x-app-token': TOKEN_A } });
    expect(r.json().grupos).toHaveLength(1);
    // sem código: entrar pelo nick e buscar pessoas
    r = await app.inject({ method: 'POST', url: '/app-chat/conta/entrar', headers: { ...json, 'x-app-token': TOKEN_B }, payload: { nick: 'Martinha' } });
    expect(r.json()).toEqual({ conta: { nick: 'Martinha', discord: null } });
    r = await app.inject({ method: 'GET', url: '/app-chat/pessoas?q=mar', headers: { 'x-app-token': TOKEN_A } });
    expect(r.json()).toEqual({ pessoas: ['Martinha'] });
    r = await app.inject({ method: 'GET', url: '/app-chat/pessoas?q=mar' });
    expect(r.statusCode).toBe(401);
    r = await app.inject({ method: 'GET', url: '/app-chat/discord/membros?q=x', headers: { 'x-app-token': TOKEN_A } });
    expect(r.json()).toEqual({ membros: [] });
    r = await app.inject({ method: 'POST', url: '/app-chat/conta/discord', headers: { ...json, 'x-app-token': TOKEN_A }, payload: { discordId: '1' } });
    expect(r.statusCode).toBe(400);
    await app.close();
  });
});
