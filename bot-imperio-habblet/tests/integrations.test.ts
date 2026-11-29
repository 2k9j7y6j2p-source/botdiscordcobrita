import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createMockSite } from '../scripts/mock-site.js';
import { HabbletClient, normalizeNews, normalizeProfile } from '../src/integrations/habblet.js';
import { HttpSiteApi, RareCatalog, SiteApiError } from '../src/integrations/site.js';

describe('cliente da API do site (contra o site simulado)', () => {
  const mock = createMockSite('k');
  let api: HttpSiteApi;
  beforeAll(async () => {
    await new Promise<void>((resolve) => mock.server.listen(0, '127.0.0.1', resolve));
    api = new HttpSiteApi(`http://127.0.0.1:${(mock.server.address() as AddressInfo).port}/`, 'k');
  });
  afterAll(() => mock.server.close());

  it('lista e consulta raros', async () => {
    expect((await api.listRares()).map((r) => r.name)).toContain('Mini Cooper');
    const rare = await api.getRare('1');
    expect(rare).toMatchObject({ name: 'Mini Cooper', lots: '12', category: 'Veículos' });
  });
  it('lê rankings já calculados pelo site', async () => {
    const data = await api.getRanking('recordes', 2);
    expect(data.items).toEqual([
      { position: 1, name: 'caua', value_label: '25 recordes' },
      { position: 2, name: 'NYC', value_label: '23 recordes' },
    ]);
    expect(data.url).toMatch(/\/ranking\/recordes$/);
    await expect(api.getRanking('nao-existe')).rejects.toMatchObject({ status: 404 });
  });
  it('404 distingue-se de falhas', async () => {
    await expect(api.getRare('nao-existe')).rejects.toMatchObject({ status: 404 });
  });
  it('chave errada é um erro', async () => {
    const bad = new HttpSiteApi(`http://127.0.0.1:${(mock.server.address() as AddressInfo).port}`, 'errada');
    await expect(bad.listRares()).rejects.toBeInstanceOf(SiteApiError);
  });
  it('um voto por utilizador; repetir não conta, trocar é permitido pelo site', async () => {
    const before = (await api.getPossibleRare('p1')).votes;
    const first = await api.vote('p1', 'u1', 'u#1', 'like');
    expect(first.status).toBe('recorded');
    expect(first.votes.likes).toBe(before.likes + 1);
    const again = await api.vote('p1', 'u1', 'u#1', 'like');
    expect(again.status).toBe('already_voted');
    expect(again.votes.likes).toBe(before.likes + 1);
    const changed = await api.vote('p1', 'u1', 'u#1', 'dislike');
    expect(changed.status).toBe('changed');
    expect(changed.votes).toEqual({ likes: before.likes, dislikes: before.dislikes + 1 });
  });
  it('site inacessível gera erro controlado', async () => {
    const down = new HttpSiteApi('http://127.0.0.1:9', undefined, 300);
    await expect(down.listRares()).rejects.toBeInstanceOf(SiteApiError);
  });
  it('ignora imagens com links inválidos em vez de falhar', async () => {
    mock.rares.push({ id: '99', name: 'Link Mau', image_url: 'javascript:alert(1)' });
    expect((await api.getRare('99')).image_url).toBeUndefined();
    mock.rares.pop();
  });
});

describe('catálogo em memória', () => {
  it('guarda em cache e serve dados antigos se o site falhar', async () => {
    let fail = false;
    const listRares = vi.fn(async () => {
      if (fail) throw new Error('em baixo');
      return [{ id: '1', name: 'A', aliases: [] }];
    });
    const catalog = new RareCatalog({ listRares } as never, 60_000);
    await catalog.all();
    await catalog.all();
    expect(listRares).toHaveBeenCalledTimes(1);
    catalog.invalidate();
    fail = true;
    expect(await catalog.all()).toHaveLength(1);
  });
  it('falha se nunca houve dados', async () => {
    const catalog = new RareCatalog({ listRares: async () => { throw new Error('x'); } } as never);
    await expect(catalog.all()).rejects.toThrow();
  });
});

describe('adaptação da API do Habblet', () => {
  it('aceita formatos comuns de notícias', () => {
    const news = { id: 1, titulo: 'Novidade', descricao: '<p>Olá <b>mundo</b></p>', imagem: 'https://a.b/i.png', link: 'https://a.b/n', data: '2026-11-05' };
    for (const payload of [[news], { data: [news] }, { items: [news] }, { news: [news] }]) {
      expect(normalizeNews(payload)[0]).toMatchObject({ id: '1', title: 'Novidade', summary: 'Olá mundo', imageUrl: 'https://a.b/i.png' });
    }
  });
  it('sem id usa um identificador estável', () => {
    const a = normalizeNews([{ title: 'T', link: 'https://a.b' }])[0]!;
    const b = normalizeNews([{ title: 'T', link: 'https://a.b' }])[0]!;
    expect(a.id).toBe(b.id);
  });
  it('dados inesperados não rebentam', () => {
    expect(normalizeNews(null)).toEqual([]);
    expect(normalizeNews('<html>')).toEqual([]);
    expect(normalizeNews([1, null, {}])).toEqual([]);
    expect(normalizeProfile(null)).toBeUndefined();
    expect(normalizeProfile({ erro: 1 })).toBeUndefined();
  });
  it('perfil', () => {
    expect(normalizeProfile({ data: { username: 'Rei', motto: 'Olá', online: true } })).toMatchObject({ name: 'Rei', motto: 'Olá', online: true });
  });
  it('sem configuração fica desligado e o nickname é codificado no URL', async () => {
    expect(new HabbletClient({}).newsEnabled).toBe(false);
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ name: 'a b' })));
    const client = new HabbletClient({ profileUrl: 'https://h.test/u?name={nickname}', profileLink: 'https://h.test/p/{nickname}' });
    const profile = await client.fetchProfile('a b&x=1');
    expect(String(spy.mock.calls[0]![0])).toBe('https://h.test/u?name=a%20b%26x%3D1');
    expect(profile?.link).toBe('https://h.test/p/a%20b');
    spy.mockRestore();
  });
  it('bloqueio da API (403) gera erro claro', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<html>', { status: 403 }));
    await expect(new HabbletClient({ newsUrl: 'https://h.test' }).fetchNews()).rejects.toThrow('403');
    spy.mockRestore();
  });
});
