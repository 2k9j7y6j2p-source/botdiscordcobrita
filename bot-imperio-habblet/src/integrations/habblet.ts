import { createHash } from 'node:crypto';
import { safeUrl } from '../lib/format.js';

export interface HabbletNews {
  id: string;
  title: string;
  summary?: string;
  imageUrl?: string;
  link?: string;
  date?: string;
}

export interface HabbletProfile {
  /** Identificador estável da conta, quando a API o fornece (o nome pode mudar). */
  id?: string;
  name: string;
  motto?: string;
  figure?: string;
  createdAt?: string;
  online?: boolean;
  avatarUrl?: string;
  link?: string;
}

export class HabbletApiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'HabbletApiError';
  }
}

type Obj = Record<string, unknown>;

function pick(obj: Obj, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'string' && value !== '') return value;
    if (typeof value === 'number') return String(value);
  }
  return undefined;
}

function stripHtml(value: string | undefined): string | undefined {
  return value?.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() || undefined;
}

/** Como a documentação ainda não é conhecida, aceita os nomes de campo mais comuns. */
export function normalizeNews(payload: unknown): HabbletNews[] {
  const root = payload as Obj | unknown[] | null;
  const list = Array.isArray(root)
    ? root
    : [root?.data, root?.items, root?.news, root?.articles, root?.results].find(Array.isArray) as unknown[] | undefined;
  if (!list) return [];
  const result: HabbletNews[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Obj;
    const title = pick(item, ['title', 'titulo', 'name', 'headline']);
    if (!title) continue;
    const link = safeUrl(pick(item, ['link', 'url', 'permalink']));
    const id = pick(item, ['id', 'uuid', 'slug']) ?? createHash('sha1').update(`${title}|${link ?? ''}`).digest('hex');
    result.push({
      id,
      title,
      summary: stripHtml(pick(item, ['summary', 'resumo', 'description', 'descricao', 'excerpt', 'body', 'content'])),
      imageUrl: safeUrl(pick(item, ['image', 'imagem', 'image_url', 'imageUrl', 'thumbnail', 'banner'])),
      link,
      date: pick(item, ['date', 'data', 'published_at', 'publishedAt', 'created_at', 'createdAt']),
    });
  }
  return result;
}

export function normalizeProfile(payload: unknown): Omit<HabbletProfile, 'avatarUrl' | 'link'> | undefined {
  const root = payload as Obj | null;
  const obj = (root && typeof root === 'object' && typeof root.data === 'object' ? root.data : root) as Obj | null;
  if (!obj || typeof obj !== 'object') return undefined;
  const name = pick(obj, ['name', 'username', 'nickname', 'nick']);
  if (!name) return undefined;
  const online = obj.online ?? obj.is_online ?? obj.isOnline;
  return {
    id: pick(obj, ['id', 'uniqueId', 'unique_id', 'user_id', 'userId', 'uid']),
    name,
    motto: pick(obj, ['motto', 'missao', 'mission']),
    figure: pick(obj, ['figure', 'figureString', 'look', 'avatar']),
    createdAt: pick(obj, ['created_at', 'createdAt', 'memberSince', 'account_created', 'data_criacao']),
    online: typeof online === 'boolean' ? online : undefined,
  };
}

export interface HabbletConfig {
  newsUrl?: string;
  profileUrl?: string;
  avatarUrl?: string;
  profileLink?: string;
  apiKey?: string;
}

export class HabbletClient {
  constructor(private readonly config: HabbletConfig) {}

  get newsEnabled(): boolean {
    return Boolean(this.config.newsUrl);
  }

  get profileEnabled(): boolean {
    return Boolean(this.config.profileUrl);
  }

  private async get(url: string): Promise<unknown | null> {
    let response: Response;
    try {
      response = await fetch(url, {
        signal: AbortSignal.timeout(8000),
        headers: {
          accept: 'application/json',
          'user-agent': 'ImperioHabbletBot/1.0',
          ...(this.config.apiKey ? { authorization: `Bearer ${this.config.apiKey}` } : {}),
        },
      });
    } catch (err) {
      throw new HabbletApiError(`Não foi possível contactar a API do Habblet: ${String(err)}`);
    }
    if (response.status === 404) return null;
    if (!response.ok) throw new HabbletApiError(`A API do Habblet respondeu ${response.status}`, response.status);
    try {
      return await response.json();
    } catch {
      throw new HabbletApiError('A API do Habblet não devolveu JSON');
    }
  }

  async fetchNews(): Promise<HabbletNews[]> {
    if (!this.config.newsUrl) return [];
    return normalizeNews(await this.get(this.config.newsUrl));
  }

  async fetchProfile(nickname: string): Promise<HabbletProfile | null> {
    if (!this.config.profileUrl) return null;
    const payload = await this.get(this.config.profileUrl.replaceAll('{nickname}', encodeURIComponent(nickname)));
    if (payload === null) return null;
    const profile = normalizeProfile(payload);
    if (!profile) return null;
    const fill = (template?: string) => safeUrl(template
      ?.replaceAll('{nickname}', encodeURIComponent(profile.name))
      .replaceAll('{figure}', encodeURIComponent(profile.figure ?? '')));
    return { ...profile, avatarUrl: fill(this.config.avatarUrl), link: fill(this.config.profileLink) };
  }
}
