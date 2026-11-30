import { z } from 'zod';
import { safeUrl } from '../lib/format.js';

const id = z.union([z.string().min(1), z.number()]).transform(String);
const url = z.string().nullish().transform((v) => safeUrl(v));
const text = z.union([z.string(), z.number()]).nullish().transform((v) => (v === null || v === undefined || v === '' ? undefined : String(v)));
const extra = z.record(z.string(), z.union([z.string(), z.number()])).nullish().transform((v) => v ?? {});
const count = z.coerce.number().int().nonnegative().catch(0);

const votesSchema = z.object({ likes: count, dislikes: count });

const rareSummarySchema = z.object({
  id,
  name: z.string().min(1),
  aliases: z.array(z.string()).nullish().transform((v) => v ?? []),
});
const rareSchema = rareSummarySchema.extend({
  image_url: url,
  average_price: text,
  category: text,
  lots: text,
  description: text,
  url,
  extra,
});
const possibleRareSchema = z.object({
  id,
  name: z.string().min(1),
  image_url: url,
  category: text,
  description: text,
  url,
  published_at: text,
  votes: votesSchema.nullish().transform((v) => v ?? { likes: 0, dislikes: 0 }),
  extra,
});
const voteResultSchema = z.object({
  status: z.enum(['recorded', 'changed', 'already_voted', 'removed']),
  votes: votesSchema,
  user_choice: z.enum(['like', 'dislike']).nullish(),
});

const rankingEntrySchema = z.object({
  position: z.coerce.number().int().positive(),
  name: z.string().min(1),
  /** Texto já formatado pelo site, por exemplo "25 recordes" ou "717h 49m online". */
  value_label: z.string().min(1),
});
const rankingSchema = z.object({
  title: text,
  url,
  updated_at: text,
  items: z.array(rankingEntrySchema),
});

export type RareSummary = z.infer<typeof rareSummarySchema>;
export type Ranking = z.infer<typeof rankingSchema>;
/** `image_file`: foto guardada numa pasta do bot, enviada como anexo (não depende do Habblet). */
export type Rare = z.infer<typeof rareSchema> & { image_file?: string };
export type PossibleRare = z.infer<typeof possibleRareSchema>;
export type VoteChoice = 'like' | 'dislike';
export type VoteResult = z.infer<typeof voteResultSchema>;

export class SiteApiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'SiteApiError';
  }
}

export interface SiteApi {
  listRares(): Promise<RareSummary[]>;
  getRare(id: string): Promise<Rare>;
  listPossibleRares(limit?: number): Promise<PossibleRare[]>;
  getPossibleRare(id: string): Promise<PossibleRare>;
  vote(rareId: string, discordUserId: string, discordUsername: string, choice: VoteChoice): Promise<VoteResult>;
  getRanking(slug: string, limit?: number): Promise<Ranking>;
}

export class HttpSiteApi implements SiteApi {
  private readonly base: string;

  constructor(baseUrl: string, private readonly apiKey: string | undefined, private readonly timeoutMs = 8000) {
    this.base = baseUrl.replace(/\/+$/, '');
  }

  private async request<S extends z.ZodType>(path: string, schema: S, init: RequestInit = {}): Promise<z.output<S>> {
    const isGet = (init.method ?? 'GET') === 'GET';
    let lastError: unknown;
    // Só os GET são repetidos: repetir um voto poderia registá-lo duas vezes.
    for (let attempt = 0; attempt < (isGet ? 2 : 1); attempt++) {
      try {
        const response = await fetch(`${this.base}${path}`, {
          ...init,
          signal: AbortSignal.timeout(this.timeoutMs),
          headers: {
            accept: 'application/json',
            ...(init.body ? { 'content-type': 'application/json' } : {}),
            ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
          },
        });
        if (!response.ok) {
          const error = new SiteApiError(`O site respondeu ${response.status} em ${path}`, response.status);
          if (response.status < 500) throw error;
          lastError = error;
          continue;
        }
        const parsed = schema.safeParse(await response.json());
        if (!parsed.success) throw new SiteApiError(`Resposta inválida do site em ${path}: ${parsed.error.issues[0]?.message}`);
        return parsed.data;
      } catch (err) {
        if (err instanceof SiteApiError) throw err;
        lastError = err;
      }
    }
    if (lastError instanceof SiteApiError) throw lastError;
    throw new SiteApiError(`Não foi possível contactar o site em ${path}: ${String(lastError)}`);
  }

  async listRares(): Promise<RareSummary[]> {
    const data = await this.request('/rares', z.object({ items: z.array(rareSummarySchema) }));
    return data.items;
  }

  getRare(rareId: string): Promise<Rare> {
    return this.request(`/rares/${encodeURIComponent(rareId)}`, rareSchema);
  }

  async listPossibleRares(limit = 50): Promise<PossibleRare[]> {
    const data = await this.request(`/possible-rares?limit=${limit}`, z.object({ items: z.array(possibleRareSchema) }));
    return data.items;
  }

  getPossibleRare(rareId: string): Promise<PossibleRare> {
    return this.request(`/possible-rares/${encodeURIComponent(rareId)}`, possibleRareSchema);
  }

  vote(rareId: string, discordUserId: string, discordUsername: string, choice: VoteChoice): Promise<VoteResult> {
    return this.request(`/possible-rares/${encodeURIComponent(rareId)}/votes`, voteResultSchema, {
      method: 'POST',
      body: JSON.stringify({ discord_user_id: discordUserId, discord_username: discordUsername, choice }),
    });
  }

  getRanking(slug: string, limit = 10): Promise<Ranking> {
    return this.request(`/rankings/${encodeURIComponent(slug)}?limit=${limit}`, rankingSchema);
  }
}

/** Cópia em memória dos nomes, usada só para a pesquisa aproximada. O site continua a ser a fonte dos dados. */
export class RareCatalog {
  private items: RareSummary[] = [];
  private loadedAt = 0;
  private loading: Promise<void> | undefined;

  constructor(private readonly site: Pick<SiteApi, 'listRares'>, private readonly ttlMs = 10 * 60_000) {}

  invalidate(): void {
    this.loadedAt = 0;
  }

  /** Só devolve o que já está em memória, porque o autocomplete tem de responder em 3 segundos. */
  cached(): RareSummary[] {
    if (Date.now() - this.loadedAt > this.ttlMs) void this.refresh().catch(() => undefined);
    return this.items;
  }

  async all(): Promise<RareSummary[]> {
    if (Date.now() - this.loadedAt > this.ttlMs) {
      try {
        await this.refresh();
      } catch (err) {
        // Dados antigos são melhores do que nenhuns se o site falhar por momentos.
        if (this.items.length === 0) throw err;
      }
    }
    return this.items;
  }

  private refresh(): Promise<void> {
    this.loading ??= this.site.listRares()
      .then((items) => {
        this.items = items;
        this.loadedAt = Date.now();
      })
      .finally(() => {
        this.loading = undefined;
      });
    return this.loading;
  }
}
