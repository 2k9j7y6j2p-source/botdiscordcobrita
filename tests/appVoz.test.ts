import { describe, expect, it } from 'vitest';
import { openDb } from '../src/db.js';
import { AppPrivate } from '../src/features/appPrivate.js';
import { AppVoz, VOZ_LIMITES } from '../src/features/appVoz.js';
import { buildServer } from '../src/http/server.js';
import { Settings } from '../src/settings.js';

describe('voz própria do app (salas)', () => {
  it('ingresso de uso único, entra, troca sinais e sai', () => {
    let agora = 1000;
    const v = new AppVoz(() => agora);
    const ta = v.ticket('Cobra', 'geral');
    const a = v.entrar(ta);
    if (!a.ok) throw new Error('a');
    expect(a.participantes).toEqual([]);
    expect(v.entrar(ta)).toEqual({ ok: false, erro: 'ticket' });
    const b = v.entrar(v.ticket('Martinha', 'geral'));
    if (!b.ok) throw new Error('b');
    expect(b.participantes).toEqual([{ pid: a.pid, nick: 'Cobra' }]);
    expect(v.sinal(b.sessao, a.pid, 'offer', '{"sdp":1}')).toEqual({ ok: true });
    expect(v.sinal(b.sessao, a.pid, 'hack', 'x')).toEqual({ ok: false, erro: 'sinal' });
    expect(v.sinal(b.sessao, b.pid, 'offer', 'x')).toEqual({ ok: false, erro: 'sinal' });
    const ev = v.eventos(a.sessao);
    expect(ev).toEqual({ ok: true, participantes: [{ pid: b.pid, nick: 'Martinha' }], sinais: [{ de: b.pid, tipo: 'offer', dados: '{"sdp":1}' }] });
    expect(v.resumo('geral')).toEqual({ total: 2, nomes: ['Cobra', 'Martinha'] });
    v.sair(b.sessao);
    expect(v.resumo('geral').total).toBe(1);
    // quem some (janela fechada sem avisar) sai sozinho
    agora += VOZ_LIMITES.sumiuMs + 1;
    expect(v.resumo('geral').total).toBe(0);
    expect(v.eventos(a.sessao)).toEqual({ ok: false, erro: 'sessao' });
  });

  it('ingresso vence em 2 min, a mesma pessoa abrindo de novo substitui a janela antiga e a sala lota em 10', () => {
    let agora = 0;
    const v = new AppVoz(() => agora);
    const velho = v.ticket('Cobra', 'g1');
    agora += VOZ_LIMITES.ticketMs + 1;
    expect(v.entrar(velho)).toEqual({ ok: false, erro: 'ticket' });
    const x = v.entrar(v.ticket('Cobra', 'g1'));
    const y = v.entrar(v.ticket('cobra', 'g1'));
    if (!x.ok || !y.ok) throw new Error('x');
    expect(v.resumo('g1').total).toBe(1);
    expect(v.eventos(x.sessao)).toEqual({ ok: false, erro: 'sessao' });
    for (let i = 0; i < 9; i++) v.entrar(v.ticket(`P${i}`, 'g1'));
    expect(v.entrar(v.ticket('Sobra', 'g1'))).toEqual({ ok: false, erro: 'cheia' });
    expect(AppVoz.salaValida('geral') && AppVoz.salaValida('g12') && !AppVoz.salaValida('../x')).toBe(true);
  });
});

describe('voz própria do app (rotas)', () => {
  it('só membros pegam ingresso da sala do chat privado; a janelinha usa o ingresso', async () => {
    const db = openDb(':memory:');
    const priv = new AppPrivate(db, null);
    const A = 'a'.repeat(40); const B = 'b'.repeat(40);
    priv.entrar({ nick: 'Cobra', token: A, ip: '1' });
    priv.entrar({ nick: 'Martinha', token: B, ip: '2' });
    const conta = priv.conta(A)!;
    const g = await priv.criar(conta, 'Amigas');
    if (!g.ok) throw new Error('grupo');
    const app = buildServer({
      db, settings: new Settings(db), appPrivate: priv, appVoz: new AppVoz(),
      audit: { log: async () => undefined, error: async () => undefined },
      directory: { load: async () => ({ channels: [], roles: [] }) },
      adminPassword: 'x'.repeat(12), sessionSecret: 'y'.repeat(32), trustProxy: false, cookieSecure: false,
      onSiteEvent: async () => undefined, onSettingsChanged: async () => undefined, isDiscordReady: () => true,
    });
    const json = { 'content-type': 'application/json' };
    let r = await app.inject({ method: 'POST', url: '/app-chat/voz/ticket', headers: { ...json, 'x-app-token': B }, payload: { sala: `g${g.grupo}` } });
    expect(r.statusCode).toBe(404);
    r = await app.inject({ method: 'POST', url: '/app-chat/voz/ticket', headers: { ...json, 'x-app-token': A }, payload: { sala: `g${g.grupo}` } });
    expect(r.statusCode).toBe(200);
    const ticket = r.json().ticket as string;
    r = await app.inject({ method: 'POST', url: '/voz-api/entrar', headers: json, payload: { ticket } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ nick: 'Cobra', nomeSala: '🔒 Amigas' });
    r = await app.inject({ method: 'GET', url: '/app-chat/grupos', headers: { 'x-app-token': A } });
    expect(r.json().grupos[0].vozApp).toEqual({ total: 1, nomes: ['Cobra'] });
    r = await app.inject({ method: 'GET', url: '/voz' });
    expect(r.headers['permissions-policy']).toBe('microphone=(self)');
    expect(r.body).toContain('/voz.js');
    r = await app.inject({ method: 'POST', url: '/app-chat/voz/ticket', headers: { ...json, 'x-app-token': B }, payload: { sala: 'geral' } });
    expect(r.statusCode).toBe(200);
  });
});

import { LINKS_SCRIPTS, mensagemAtualizacao, versaoDe } from '../src/features/atualizacao.js';
import { fakeContext } from './helpers.js';

describe('/atualizacao', () => {
  it('lê a versão do cabeçalho e monta a mensagem com os dois botões', async () => {
    const buscar = (async () => new Response('// ==UserScript==\n// @version      3.0.68\n')) as unknown as typeof fetch;
    expect(await versaoDe(LINKS_SCRIPTS.script, buscar)).toBe('3.0.68');
    const { ctx } = fakeContext();
    const m = mensagemAtualizacao(ctx, { script: '3.0.68', ajudante: '1.5.0' }, null);
    const j = m.embeds[0]!.toJSON();
    expect(j.fields?.map((f) => f.value)).toEqual(['versão **3.0.68**', 'versão **1.5.0**']);
    expect(m.components[0]!.toJSON().components.map((c) => (c as { url?: string }).url)).toEqual([LINKS_SCRIPTS.script, LINKS_SCRIPTS.ajudante]);
  });
});

import { renderSettings } from '../src/http/views.js';

describe('painel: botão do aviso de atualização', () => {
  it('mostra o botão na aba Chat do app e o resultado do envio', () => {
    const db = openDb(':memory:');
    const base = { settings: new Settings(db), directory: { channels: [], roles: [] }, csrf: 'x' };
    const h = renderSettings(base);
    expect(h).toContain('action="/admin/atualizacao"');
    expect(h).toContain('📢 Enviar aviso de atualização');
    expect(renderSettings({ ...base, atualizacao: { ok: true, url: 'https://discord.com/channels/1/2/3' } })).toContain('Aviso de atualização enviado');
    expect(renderSettings({ ...base, atualizacao: { ok: false, erro: 'sem canal' } })).toContain('não foi enviado: sem canal');
  });
});

import { renderLogin } from '../src/http/views.js';

describe('painel: nome configurável', () => {
  it('usa o Nome do painel no título e no topo', () => {
    const db = openDb(':memory:');
    const settings = new Settings(db);
    settings.setMany({ panel_name: 'čøbřǎ ťööłs' });
    const h = renderSettings({ settings, directory: { channels: [], roles: [] }, csrf: 'x' });
    expect(h).toContain('<title>Painel do bot · čøbřǎ ťööłs</title>');
    expect(h).toContain('<b>čøbřǎ</b><span>ťööłs</span>');
  });

  it('a entrada mostra só Cobrabots, sem o logótipo', () => {
    const h = renderLogin('Palavra-passe incorreta.');
    expect(h).toContain('<title>Painel do bot · Cobrabots</title>');
    expect(h).toContain('<b>Cobrabots</b>');
    expect(h).toContain('Palavra-passe incorreta.');
    expect(h).not.toContain('logo.jpg');
    expect(h).not.toContain('Império');
  });
});
