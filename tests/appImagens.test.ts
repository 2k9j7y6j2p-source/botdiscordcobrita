import { describe, expect, it } from 'vitest';
import { openDb } from '../src/db.js';
import { AppChat } from '../src/features/appChat.js';
import { AppImagens, IMG_LIMITES } from '../src/features/appImagens.js';
import { AppPrivate } from '../src/features/appPrivate.js';
import { buildServer } from '../src/http/server.js';
import { Settings } from '../src/settings.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3]).toString('base64');
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1]).toString('base64');

describe('imagens do chat (guardar)', () => {
  it('aceita só JPG/PNG/WebP de verdade, até 300 KB, e respeita a pausa', () => {
    let agora = 0;
    const im = new AppImagens(openDb(':memory:'), () => agora);
    expect(im.guardar({ sala: 'geral', nick: 'Cobra', tipo: 'image/png', dados: JPG })).toEqual({ ok: false, erro: 'imagem' });
    expect(im.guardar({ sala: 'geral', nick: 'Cobra', tipo: 'image/gif', dados: PNG })).toEqual({ ok: false, erro: 'imagem' });
    const grande = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(IMG_LIMITES.bytes)]).toString('base64');
    expect(im.guardar({ sala: 'geral', nick: 'Cobra', tipo: 'image/jpeg', dados: grande })).toEqual({ ok: false, erro: 'imagem' });
    const a = im.guardar({ sala: 'geral', nick: 'Cobra', tipo: 'image/png', dados: PNG });
    expect(a.ok).toBe(true);
    expect(im.guardar({ sala: 'geral', nick: 'cobra', tipo: 'image/jpeg', dados: JPG })).toEqual({ ok: false, erro: 'devagar' });
    agora += IMG_LIMITES.intervaloMs + 1;
    expect(im.guardar({ sala: 'geral', nick: 'Cobra', tipo: 'image/jpeg', dados: JPG }).ok).toBe(true);
    if (!a.ok) throw new Error('a');
    expect(im.ler(a.id)).toEqual({ sala: 'geral', tipo: 'image/png', dados: PNG });
    expect(im.ler('../x')).toBeNull();
  });
});

describe('imagens do chat (rotas)', () => {
  it('manda no chat geral e no privado; só membros abrem a imagem do privado', async () => {
    const db = openDb(':memory:');
    const settings = new Settings(db);
    const priv = new AppPrivate(db, null);
    const chat = new AppChat(db, { enabled: () => true, bannedNicks: () => [] });
    const A = 'a'.repeat(40); const B = 'b'.repeat(40);
    priv.entrar({ nick: 'Cobra', token: A, ip: '1' });
    priv.entrar({ nick: 'Martinha', token: B, ip: '2' });
    const g = await priv.criar(priv.conta(A)!, 'Amigas');
    if (!g.ok) throw new Error('g');
    let agora = 0;
    const app = buildServer({
      db, settings, appChat: chat, appPrivate: priv, appImagens: new AppImagens(db, () => (agora += 10_000)),
      audit: { log: async () => undefined, error: async () => undefined },
      directory: { load: async () => ({ channels: [], roles: [] }) },
      adminPassword: 'x'.repeat(12), sessionSecret: 'y'.repeat(32), trustProxy: false, cookieSecure: false,
      onSiteEvent: async () => undefined, onSettingsChanged: async () => undefined, isDiscordReady: () => true,
    });
    const json = { 'content-type': 'application/json' };
    let r = await app.inject({ method: 'POST', url: '/app-chat/imagem', headers: { ...json, 'x-app-token': A }, payload: { sala: 'geral', tipo: 'image/png', dados: PNG } });
    expect(r.statusCode).toBe(200);
    const texto = r.json().mensagem.texto as string;
    expect(texto).toMatch(/^📷 imagem \[img:[0-9a-f]{16}\]$/);
    expect(chat.since(0).map((m) => m.texto)).toEqual([texto]);
    expect((await app.inject({ url: '/app-chat/mensagens' })).json().mensagens).toEqual([]);
    expect((await app.inject({ url: '/app-chat/mensagens', headers: { 'x-app-token': B } })).json().mensagens[0].texto).toBe(texto);
    expect((await app.inject({ url: '/app-chat/midia/status' })).statusCode).toBe(401);
    expect((await app.inject({ url: '/app-chat/midia/status', headers: { 'x-app-token': B } })).json()).toEqual({ midiaPrivada: 1 });
    expect((await app.inject({ method: 'POST', url: '/app-chat/enviar', headers: json, payload: { nick: 'Cobra', texto: 'https://example.com/' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/app-chat/midia/link', headers: json, payload: { texto: 'https://example.com/' } })).statusCode).toBe(401);
    const idGeral = /\[img:([0-9a-f]{16})\]/.exec(texto)![1];
    r = await app.inject({ method: 'GET', url: `/app-chat/imagem/${idGeral}`, headers: { 'x-app-token': B } });
    expect(r.json()).toEqual({ tipo: 'image/png', dados: PNG });
    r = await app.inject({ method: 'POST', url: '/app-chat/imagem', headers: { ...json, 'x-app-token': A }, payload: { sala: `g${g.grupo}`, tipo: 'image/jpeg', dados: JPG } });
    expect(r.statusCode).toBe(200);
    const idPriv = /\[img:([0-9a-f]{16})\]/.exec(r.json().mensagem.texto as string)![1];
    r = await app.inject({ method: 'GET', url: `/app-chat/imagem/${idPriv}`, headers: { 'x-app-token': B } });
    expect(r.statusCode).toBe(404);
    r = await app.inject({ method: 'GET', url: `/app-chat/imagem/${idPriv}`, headers: { 'x-app-token': A } });
    expect(r.json().tipo).toBe('image/jpeg');
    r = await app.inject({ method: 'POST', url: '/app-chat/imagem', headers: { ...json, 'x-app-token': B }, payload: { sala: `g${g.grupo}`, tipo: 'image/png', dados: PNG } });
    expect(r.statusCode).toBe(404);
  });
});
