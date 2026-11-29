import { describe, expect, it, vi } from 'vitest';
import { renderXPost, syncXNews } from '../src/features/xNews.js';
import { parseTimeline, type XPost } from '../src/integrations/x.js';
import { fakeChannel, fakeContext } from './helpers.js';

/** Resposta no formato da API v2 do X (GET /2/users/:id/tweets com expansions=attachments.media_keys). */
const timeline = {
  data: [
    {
      id: '1900000000000000002', created_at: '2026-11-29T15:00:00.000Z',
      text: 'NOVIDADES NO HABBLET! Novos raros no catálogo &amp; muito mais https://t.co/abc https://t.co/img',
      attachments: { media_keys: ['3_1'] },
      entities: { urls: [
        { url: 'https://t.co/abc', expanded_url: 'https://habblet.city/noticias/1', display_url: 'habblet.city/noticias/1' },
        { url: 'https://t.co/img', expanded_url: 'https://x.com/MeuHabblet/status/1900000000000000002/photo/1', media_key: '3_1' },
      ] },
    },
    { id: '1900000000000000001', text: 'Vídeo do evento', attachments: { media_keys: ['7_2'] } },
  ],
  includes: { media: [
    { media_key: '3_1', type: 'photo', url: 'https://pbs.twimg.com/media/foto.jpg' },
    { media_key: '7_2', type: 'video', preview_image_url: 'https://pbs.twimg.com/ext_tw_video_thumb/capa.jpg' },
  ] },
  meta: { newest_id: '1900000000000000002', result_count: 2 },
};

describe('posts do X', () => {
  it('lê texto, imagem e link de cada post', () => {
    const [photo, video] = parseTimeline(timeline, 'MeuHabblet');
    expect(photo).toEqual({
      id: '1900000000000000002', createdAt: '2026-11-29T15:00:00.000Z',
      text: 'NOVIDADES NO HABBLET! Novos raros no catálogo & muito mais https://habblet.city/noticias/1',
      imageUrl: 'https://pbs.twimg.com/media/foto.jpg',
      url: 'https://x.com/MeuHabblet/status/1900000000000000002',
    });
    expect(video!.imageUrl).toBe('https://pbs.twimg.com/ext_tw_video_thumb/capa.jpg');
    expect(parseTimeline({ meta: { result_count: 0 } }, 'MeuHabblet')).toEqual([]);
  });

  it('o cartão leva a imagem grande, a autoria e o botão para o X', () => {
    const { ctx } = fakeContext();
    const [post] = parseTimeline(timeline, 'MeuHabblet') as [XPost];
    const payload = renderXPost(ctx, post, 'MeuHabblet', 'Habblet') as any;
    const embed = payload.embeds[0].toJSON();
    expect(embed.author.name).toBe('Habblet (@MeuHabblet)');
    expect(embed.image.url).toBe('https://pbs.twimg.com/media/foto.jpg');
    expect(embed.description).toContain('Novos raros');
    expect(payload.components[0].toJSON().components[0]).toMatchObject({ label: 'Ver no X', url: post.url });
    expect(payload.allowedMentions).toEqual({ parse: [] });
  });
});

describe('sincronização com o canal de Notícias', () => {
  function setup(posts: XPost[][]) {
    const channel = fakeChannel('n');
    const h = fakeContext({ channels: [channel] });
    h.settings.setMany({ news_channel_id: 'n' });
    const calls: (string | undefined)[] = [];
    const client = {
      user: vi.fn(async () => ({ id: '123', name: 'Habblet' })),
      latestPosts: vi.fn(async (_id: string, _u: string, since?: string) => { calls.push(since); return posts.shift() ?? []; }),
    };
    return { ...h, channel, client, calls, source: { client, username: 'MeuHabblet' } };
  }
  const post = (id: string): XPost => ({ id, text: `post ${id}`, url: `https://x.com/MeuHabblet/status/${id}` });

  it('na primeira vez só marca o ponto de partida; depois publica os novos do mais antigo para o mais recente', async () => {
    const h = setup([[post('10')], [post('12'), post('11')], []]);
    await syncXNews(h.ctx, h.source);
    expect(h.channel.send).not.toHaveBeenCalled();
    await syncXNews(h.ctx, h.source);
    expect(h.channel.sent.map((m: any) => m.embeds[0].toJSON().description)).toEqual(['post 11', 'post 12']);
    await syncXNews(h.ctx, h.source);
    // Só pede o que veio depois do último post publicado, para não pagar leituras repetidas.
    expect(h.calls).toEqual([undefined, '10', '12']);
    expect(h.client.user).toHaveBeenCalledOnce();
    expect(h.channel.sent[0].embeds[0].toJSON().author.name).toBe('Habblet (@MeuHabblet)');
  });

  it('nunca publica o mesmo post duas vezes', async () => {
    const h = setup([[post('10')], [post('11')], [post('11')]]);
    await syncXNews(h.ctx, h.source);
    await syncXNews(h.ctx, h.source);
    await syncXNews(h.ctx, h.source);
    expect(h.channel.send).toHaveBeenCalledOnce();
  });

  it('várias contas: cada uma tem o seu ponto de partida e uma falha não trava as outras', async () => {
    const h = setup([]);
    const client = (name: string, posts: XPost[][]) => ({
      user: vi.fn(async () => ({ id: name, name })),
      latestPosts: vi.fn(async () => { const p = posts.shift(); if (!p) throw new Error('429'); return p; }),
    });
    const habblet = client('Habblet', [[post('10')], [post('11')]]);
    const imperio = client('Império Habblet', [[post('50')], [post('51')]]);
    const sources = [{ client: habblet, username: 'MeuHabblet' }, { client: imperio, username: 'ImperioHBT' }];
    await syncXNews(h.ctx, sources);
    await syncXNews(h.ctx, sources);
    expect(h.channel.sent.map((m: any) => m.embeds[0].toJSON().author.name)).toEqual(['Habblet (@MeuHabblet)', 'Império Habblet (@ImperioHBT)']);
    await syncXNews(h.ctx, sources);
    expect(h.audit.error).toHaveBeenCalledTimes(2);
  });

  it('publica em todos os canais de "Notícias do X"; um canal com erro não trava os outros', async () => {
    const geral = fakeChannel('geral');
    const twitter = fakeChannel('twitter');
    (twitter as any).name = 'twitter';
    const h = fakeContext({ channels: [geral, twitter] });
    h.settings.setMany({ news_channel_id: 'noticias', x_news_channel_ids: 'geral,twitter' });
    const posts = [[post('10')], [post('11')], [post('12')]];
    const client = { user: vi.fn(async () => ({ id: '1', name: 'Habblet' })), latestPosts: vi.fn(async () => posts.shift() ?? []) };
    const source = { client, username: 'MeuHabblet' };
    await syncXNews(h.ctx, source);
    await syncXNews(h.ctx, source);
    expect(geral.send).toHaveBeenCalledOnce();
    expect(twitter.send).toHaveBeenCalledOnce();
    // O canal twitter falha: o post sai na mesma no chat geral e não se repete depois.
    twitter.send.mockRejectedValueOnce(new Error('sem permissão'));
    await syncXNews(h.ctx, source);
    expect(geral.send).toHaveBeenCalledTimes(2);
    expect(h.audit.error).toHaveBeenCalledOnce();
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM news_seen WHERE news_id = 'x:12'").get()).toEqual({ n: 1 });
  });

  it('se nenhum canal aceitar o post, ele fica por publicar e volta a ser tentado', async () => {
    const geral = fakeChannel('geral');
    const h = fakeContext({ channels: [geral] });
    h.settings.setMany({ x_news_channel_ids: 'geral' });
    const posts = [[post('10')], [post('11')], [post('11')]];
    const client = { user: vi.fn(async () => ({ id: '1', name: 'Habblet' })), latestPosts: vi.fn(async (_i: string, _u: string, since?: string) => posts.shift() ?? []) };
    const source = { client, username: 'MeuHabblet' };
    await syncXNews(h.ctx, source);
    geral.send.mockRejectedValueOnce(new Error('fora do ar'));
    await expect(syncXNews(h.ctx, source)).rejects.toThrow('fora do ar');
    await syncXNews(h.ctx, source);
    expect(geral.sent.map((m: any) => m.embeds[0].toJSON().description)).toEqual(['post 11']);
  });

  it('sem token ou sem canal não faz nada', async () => {
    const h = setup([[post('10')]]);
    await syncXNews(h.ctx, null);
    h.settings.setMany({ news_channel_id: '' });
    await syncXNews(h.ctx, h.source);
    expect(h.client.latestPosts).not.toHaveBeenCalled();
  });
});
