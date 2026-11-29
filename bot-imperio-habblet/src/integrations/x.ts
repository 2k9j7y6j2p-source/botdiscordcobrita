/**
 * Leitura dos posts de uma conta do X pela API oficial (v2), com um Bearer Token da conta de developer.
 * A API cobra por post lido: por isso só se pedem posts novos (since_id), sem respostas nem reposts.
 */
import { z } from 'zod';

const API = 'https://api.x.com/2';

const mediaSchema = z.object({
  media_key: z.string(),
  type: z.string(),
  url: z.string().optional(),
  preview_image_url: z.string().optional(),
});
const postSchema = z.object({
  id: z.string(),
  text: z.string(),
  created_at: z.string().optional(),
  attachments: z.object({ media_keys: z.array(z.string()).optional() }).optional(),
  entities: z.object({
    urls: z.array(z.object({ url: z.string(), expanded_url: z.string().optional(), display_url: z.string().optional(), media_key: z.string().optional() })).optional(),
  }).optional(),
});
const timelineSchema = z.object({
  data: z.array(postSchema).optional(),
  includes: z.object({ media: z.array(mediaSchema).optional() }).optional(),
  meta: z.object({ newest_id: z.string().optional(), result_count: z.number().optional() }).optional(),
});

export interface XPost {
  id: string;
  text: string;
  createdAt?: string;
  imageUrl?: string;
  url: string;
}

export class XApiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'XApiError';
  }
}

/** Troca os links curtos t.co pelos verdadeiros e tira o link da própria imagem, que já vai no cartão. */
export function cleanText(post: z.infer<typeof postSchema>): string {
  let text = post.text;
  for (const u of post.entities?.urls ?? []) {
    text = text.replaceAll(u.url, u.media_key || /\/(photo|video)\/\d+$/.test(u.expanded_url ?? '') ? '' : (u.expanded_url ?? u.url));
  }
  return text.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
}

export function parseTimeline(payload: unknown, username: string): XPost[] {
  const data = timelineSchema.parse(payload);
  const media = new Map((data.includes?.media ?? []).map((m) => [m.media_key, m]));
  return (data.data ?? []).map((post) => {
    const first = post.attachments?.media_keys?.map((k) => media.get(k)).find(Boolean);
    return {
      id: post.id,
      text: cleanText(post),
      createdAt: post.created_at,
      // Foto: a própria imagem. Vídeo ou GIF: a miniatura.
      imageUrl: first ? (first.type === 'photo' ? first.url : first.preview_image_url) : undefined,
      url: `https://x.com/${username}/status/${post.id}`,
    };
  });
}

export class XClient {
  constructor(private readonly bearerToken: string) {}

  private async get(path: string): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(`${API}${path}`, {
        headers: { authorization: `Bearer ${this.bearerToken}`, 'user-agent': 'ImperioHabbletBot/1.0' },
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      throw new XApiError(`Não foi possível contactar a API do X: ${String(err)}`);
    }
    if (response.status === 429) throw new XApiError('A API do X pediu para esperar (limite de pedidos)', 429);
    if (response.status === 402) throw new XApiError('A conta de developer do X ficou sem créditos', 402);
    if (!response.ok) throw new XApiError(`A API do X respondeu ${response.status}`, response.status);
    return response.json();
  }

  /** ID e nome público da conta (por exemplo "Império Habblet"). */
  async user(username: string): Promise<{ id: string; name: string }> {
    const data = z.object({ data: z.object({ id: z.string(), name: z.string() }) }).parse(await this.get(`/users/by/username/${encodeURIComponent(username)}`));
    return data.data;
  }

  /** Posts mais recentes primeiro. Sem sinceId, só o mais recente (para marcar o ponto de partida). */
  async latestPosts(userId: string, username: string, sinceId?: string): Promise<XPost[]> {
    const params = new URLSearchParams({
      max_results: sinceId ? '20' : '5',
      exclude: 'replies,retweets',
      'tweet.fields': 'created_at,attachments,entities',
      expansions: 'attachments.media_keys',
      'media.fields': 'url,preview_image_url,type',
    });
    if (sinceId) params.set('since_id', sinceId);
    return parseTimeline(await this.get(`/users/${userId}/tweets?${params}`), username);
  }
}
