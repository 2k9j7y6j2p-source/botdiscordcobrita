/** Simula a API do site descrita em docs/API-SITE.md. Serve para desenvolvimento e para os testes. */
import { createServer, type Server } from 'node:http';
import { pathToFileURL } from 'node:url';
import { signPayload } from '../src/lib/signature.js';

export interface MockRare { id: string; name: string; aliases?: string[]; image_url?: string; average_price?: string; category?: string; lots?: number; description?: string; url?: string; extra?: Record<string, string | number> }
export interface MockPossible { id: string; name: string; image_url?: string; category?: string; description?: string; url?: string; published_at?: string; extra?: Record<string, string | number>; ballots: Map<string, 'like' | 'dislike'>; baseLikes: number; baseDislikes: number }

const BASE = 'https://exemplo.invalid';

export function createMockSite(apiKey = 'dev-key') {
  const rares: MockRare[] = [
    { id: '1', name: 'Mini Cooper', average_price: '1 500 moedas', category: 'Veículos', lots: 12, description: 'Raro de exemplo.', url: `${BASE}/raros/1`, image_url: `${BASE}/img/1.png` },
    { id: '2', name: 'Mini Cooper Dourado', average_price: '9 000 moedas', category: 'Veículos', lots: 2, url: `${BASE}/raros/2` },
    { id: '3', name: 'Miniatura de Trono', average_price: '700 moedas', category: 'Decoração', lots: 30, url: `${BASE}/raros/3` },
    { id: '4', name: 'Trono Imperial', aliases: ['Cadeira do Rei'], average_price: '25 000 moedas', category: 'Decoração', lots: 1, url: `${BASE}/raros/4` },
  ];
  const possible: MockPossible[] = [
    { id: 'p1', name: 'Pilar Antigo', category: 'Decoração', description: 'Possível raro já existente.', url: `${BASE}/possiveis/p1`, published_at: '2026-11-01T12:00:00Z', ballots: new Map(), baseLikes: 73, baseDislikes: 27 },
  ];
  const view = (p: MockPossible) => {
    const { ballots, baseLikes, baseDislikes, ...rest } = p;
    const values = [...ballots.values()];
    return { ...rest, votes: { likes: baseLikes + values.filter((v) => v === 'like').length, dislikes: baseDislikes + values.filter((v) => v === 'dislike').length } };
  };

  const server: Server = createServer((req, res) => {
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.headers.authorization !== `Bearer ${apiKey}`) return send(401, { error: 'unauthorized' });
    const url = new URL(req.url ?? '/', 'http://mock');
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);

    if (req.method === 'GET' && parts[0] === 'rankings' && parts.length === 2) {
      const limit = Number(url.searchParams.get('limit') ?? 10);
      const data: Record<string, { title: string; items: [string, string][] }> = {
        recordes: { title: 'Ranking de Recordes', items: [['caua', '25 recordes'], ['NYC', '23 recordes'], ['Martinha', '15 recordes']] },
        'tempo-online': { title: 'Ranking de Tempo Online', items: [['Martinha', '717h 49m online'], ['LaFirma', '622h 47m online'], ['Hgg', '445h 25m online']] },
      };
      const ranking = data[parts[1]!];
      if (!ranking) return send(404, { error: 'not_found' });
      return send(200, {
        title: ranking.title,
        url: `${BASE}/ranking/${parts[1]}`,
        updated_at: new Date().toISOString(),
        items: ranking.items.slice(0, limit).map(([name, value_label], i) => ({ position: i + 1, name, value_label })),
      });
    }
    if (req.method === 'GET' && parts[0] === 'rares' && parts.length === 1) return send(200, { items: rares.map(({ id, name, aliases }) => ({ id, name, aliases })) });
    if (req.method === 'GET' && parts[0] === 'rares' && parts.length === 2) {
      const rare = rares.find((r) => r.id === parts[1]);
      return rare ? send(200, rare) : send(404, { error: 'not_found' });
    }
    if (parts[0] === 'possible-rares') {
      if (req.method === 'GET' && parts.length === 1) return send(200, { items: possible.map(view).reverse() });
      const item = possible.find((p) => p.id === parts[1]);
      if (!item) return send(404, { error: 'not_found' });
      if (req.method === 'GET' && parts.length === 2) return send(200, view(item));
      if (req.method === 'POST' && parts[2] === 'votes') {
        let raw = '';
        req.on('data', (chunk) => { raw += chunk; });
        req.on('end', () => {
          const { discord_user_id: user, choice } = JSON.parse(raw) as { discord_user_id: string; choice: 'like' | 'dislike' };
          const previous = item.ballots.get(user);
          const status = previous === choice ? 'already_voted' : previous ? 'changed' : 'recorded';
          item.ballots.set(user, choice);
          send(200, { status, votes: view(item).votes, user_choice: choice });
        });
        return;
      }
    }
    send(404, { error: 'not_found' });
  });

  return { server, rares, possible };
}

/** Assina e envia um evento, tal como o site deverá fazer. */
export async function sendSignedEvent(webhookUrl: string, secret: string, event: unknown): Promise<Response> {
  const body = JSON.stringify(event);
  const timestamp = String(Math.floor(Date.now() / 1000));
  return fetch(webhookUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-imperio-timestamp': timestamp, 'x-imperio-signature': signPayload(secret, timestamp, body) },
    body,
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.PORT ?? 4010);
  createMockSite(process.env.SITE_API_KEY ?? 'dev-key').server.listen(port, '127.0.0.1', () => {
    console.info(`Site simulado em http://127.0.0.1:${port} (chave: Bearer ${process.env.SITE_API_KEY ?? 'dev-key'})`);
  });
}
