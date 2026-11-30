import type { AddressInfo } from 'node:net';
import { Collection } from 'discord.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createMockSite, sendSignedEvent } from '../scripts/mock-site.js';
import { handleSiteEvent } from '../src/features/siteEvents.js';
import { fetchAllMessages, inlineImages } from '../src/features/transcript.js';
import { buildServer } from '../src/http/server.js';
import { HttpSiteApi, RareCatalog } from '../src/integrations/site.js';
import { fakeChannel, fakeContext } from './helpers.js';

const SECRET = 'w'.repeat(32);

describe('site → webhook HTTP real → Discord', () => {
  const mock = createMockSite('k');
  const channel = fakeChannel('pr');
  let h: ReturnType<typeof fakeContext>;
  let app: ReturnType<typeof buildServer>;
  let url: string;

  beforeAll(async () => {
    await new Promise<void>((r) => mock.server.listen(0, '127.0.0.1', r));
    const site = new HttpSiteApi(`http://127.0.0.1:${(mock.server.address() as AddressInfo).port}`, 'k');
    h = fakeContext({ site, channels: [channel] });
    (h.ctx as any).rares = site;
    (h.ctx as any).catalog = new RareCatalog(site);
    h.settings.setMany({ possible_rares_channel_id: 'pr' });
    app = buildServer({
      db: h.db, settings: h.settings, audit: h.audit as never,
      adminPassword: 'p'.repeat(12), sessionSecret: 's'.repeat(32), webhookSecret: SECRET,
      trustProxy: false, cookieSecure: false, isDiscordReady: () => true,
      onSiteEvent: (e) => handleSiteEvent(h.ctx, e), onSettingsChanged: async () => undefined,
      directory: { load: async () => ({ channels: [], roles: [] }) },
    });
    url = `${await app.listen({ host: '127.0.0.1', port: 0 })}/webhooks/site`;
  });
  afterAll(async () => {
    await app.close();
    mock.server.close();
  });

  const settle = () => vi.waitFor(() => { if (channel.send.mock.calls.length === 0) throw new Error('à espera'); });

  it('novo possível raro é publicado com os dados do site', async () => {
    mock.possible.push({ id: 'p2', name: 'Estátua Nova', url: 'https://a.b/p2', ballots: new Map(), baseLikes: 3, baseDislikes: 1 });
    const res = await sendSignedEvent(url, SECRET, { id: 'ev1', type: 'possible_rare.created', data: { id: 'p2' } });
    expect(res.status).toBe(202);
    await settle();
    const embed = channel.sent[0].embeds[0].toJSON();
    expect(embed.title).toContain('Estátua Nova');
    expect(JSON.stringify(embed.fields)).toContain('Gostei — 75%');
  });
  it('alteração no site edita a mensagem em vez de publicar outra', async () => {
    mock.possible.at(-1)!.baseLikes = 1;
    mock.possible.at(-1)!.baseDislikes = 1;
    await sendSignedEvent(url, SECRET, { id: 'ev2', type: 'possible_rare.votes_updated', data: { id: 'p2' } });
    await vi.waitFor(() => expect(channel.messages.edit).toHaveBeenCalledTimes(1));
    expect(channel.sent).toHaveLength(1);
    expect(JSON.stringify((channel.messages.edit.mock.calls[0]![1] as any).embeds[0].toJSON())).toContain('Gostei — 50%');
  });
  it('remoção no site apaga a mensagem', async () => {
    await sendSignedEvent(url, SECRET, { id: 'ev3', type: 'possible_rare.deleted', data: { id: 'p2' } });
    await vi.waitFor(() => expect(channel.messages.delete).toHaveBeenCalledTimes(1));
  });
  it('tipos desconhecidos são aceites e ignorados', async () => {
    const res = await sendSignedEvent(url, SECRET, { id: 'ev4', type: 'futuro.qualquer', data: {} });
    expect(res.status).toBe(202);
  });
});

describe('leitura da conversa para o transcript', () => {
  const msg = (n: number) => ({
    id: String(n), author: { id: 'u', tag: 'u#0', bot: false }, createdTimestamp: n, cleanContent: `m${n}`, embeds: [], attachments: new Collection(),
  });
  it('percorre todas as páginas e devolve por ordem cronológica', async () => {
    // O Discord devolve do mais recente para o mais antigo: 250 mensagens em páginas de 100.
    const all = Array.from({ length: 250 }, (_, i) => msg(250 - i));
    const fetch = vi.fn(async ({ before }: { before?: string }) => {
      const start = before ? all.findIndex((m) => m.id === before) + 1 : 0;
      return new Collection(all.slice(start, start + 100).map((m) => [m.id, m]));
    });
    const result = await fetchAllMessages({ messages: { fetch } } as never);
    expect(result).toHaveLength(250);
    expect(result[0]!.content).toBe('m1');
    expect(result.at(-1)!.content).toBe('m250');
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it('embute imagens do Discord dentro do limite e ignora o resto', async () => {
    const image = (name: string, url: string) => ({ name, url, isImage: true });
    const messages = [{
      id: '1', authorId: 'u', authorTag: 'u', authorIsBot: false, createdAt: 0, content: '', embeds: [],
      attachments: [
        image('ok.png', 'https://cdn.discordapp.com/ok.png'),
        image('externa.png', 'https://malicioso.test/x.png'),
        image('grande.png', 'https://cdn.discordapp.com/grande.png'),
        image('svg.svg', 'https://cdn.discordapp.com/x.svg'),
      ],
    }] as any[];
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('grande')) return new Response(new Uint8Array(2_000_000), { headers: { 'content-type': 'image/png' } });
      if (url.endsWith('.svg')) return new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } });
      return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } });
    });
    await inlineImages(messages);
    const [ok, external, big, svg] = messages[0].attachments;
    expect(ok.dataUri).toBe('data:image/png;base64,AQID');
    expect(external.dataUri).toBeUndefined();
    expect(big.dataUri).toBeUndefined();
    expect(svg.dataUri).toBeUndefined();
    expect(spy.mock.calls.map((c) => String(c[0]))).not.toContain('https://malicioso.test/x.png');
    spy.mockRestore();
  });
});
