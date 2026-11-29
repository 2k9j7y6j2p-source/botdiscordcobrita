/**
 * Catálogo de raros guardado num ficheiro (catalogo/raros.json), importado da página pública
 * imperiohabblet.com/valores e atualizado à mão quando chega um valor novo.
 */
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { safeUrl } from '../lib/format.js';
import { SiteApiError, type Rare, type RareSummary } from './site.js';

export const VALORES_URL = 'https://imperiohabblet.com/valores';

/** Um raro tal como vem na página /valores. */
const siteItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  classname: z.string().min(1),
  imageUrl: z.string().nullish(),
  price: z.number().nonnegative(),
  currency: z.string().nullish(),
  isLtd: z.boolean().nullish(),
  ltdLots: z.number().int().nonnegative().nullish(),
  category: z.string().nullish(),
  subcategory: z.string().nullish(),
  createdAt: z.string().nullish(),
});
export type SiteItem = z.infer<typeof siteItemSchema>;

/** Um raro no ficheiro do bot. */
export const catalogRareSchema = z.object({
  id: z.string().min(1),
  nome: z.string().min(1),
  codigo: z.string().min(1),
  imagem: z.string().nullable(),
  preco: z.number().nonnegative(),
  ltd: z.boolean(),
  lotes: z.number().int().nonnegative().nullable(),
  categoria: z.string().nullable(),
  subcategoria: z.string().nullable(),
  adicionado_em: z.string().nullable(),
  /** Preenchido quando o valor foi mudado à mão, depois da importação. */
  atualizado_em: z.string().nullable(),
  manual: z.boolean(),
});
export type CatalogRare = z.infer<typeof catalogRareSchema>;

export const catalogFileSchema = z.object({
  fonte: z.string(),
  importado_em: z.string(),
  raros: z.array(catalogRareSchema),
});
export type CatalogFile = z.infer<typeof catalogFileSchema>;

/** Nomes das categorias como aparecem no site. */
export const CATEGORY_LABELS: Record<string, string> = {
  black_friday: 'Black Friday', bonus_mensal: 'Bônus Mensal', caixa_surpresa: 'Caixa Surpresa', catalogo: 'Catálogo',
  eventos: 'Eventos', ltd: 'LTD', ltd_vip: 'LTD VIP', pack: 'Pack', prestigio: 'Prestígio', rubi: 'Rubi',
  staff: 'Staff', super_raros: 'Super Raros',
};

/** Lê os raros embutidos no HTML da página /valores (dados do Next.js com aspas escapadas). */
export function parseValoresPage(html: string): SiteItem[] {
  const text = html.replace(/\\\\"/g, '"').replace(/\\"/g, '"');
  const found = new Map<string, SiteItem>();
  for (const match of text.matchAll(/\{"id":"[0-9a-f-]{36}","name":.*?"createdAt":"[^"]*"\}/g)) {
    let raw: unknown;
    try {
      raw = JSON.parse(match[0]);
    } catch {
      continue;
    }
    const parsed = siteItemSchema.safeParse(raw);
    if (parsed.success) found.set(parsed.data.id, parsed.data);
  }
  return [...found.values()];
}

export function fromSiteItem(item: SiteItem): CatalogRare {
  return {
    id: item.id,
    nome: item.name.trim(),
    codigo: item.classname,
    imagem: safeUrl(item.imageUrl) ?? null,
    preco: item.price,
    ltd: item.isLtd === true,
    lotes: item.isLtd ? item.ltdLots ?? null : null,
    categoria: item.category ?? null,
    subcategoria: item.subcategory ?? null,
    adicionado_em: item.createdAt ?? null,
    atualizado_em: null,
    manual: false,
  };
}

/** "R$ 12", "R$ 2.500" ou "R$ 0,20", como o site mostra. */
export function formatPrice(value: number): string {
  const decimals = Number.isInteger(value) ? 0 : 2;
  return `R$ ${value.toLocaleString('pt-BR', { minimumFractionDigits: decimals, maximumFractionDigits: 2 })}`;
}

/** Como o bot antigo mostrava: "8 Reais", "2.000 Reais", "0,20 Reais". */
export function formatReais(value: number): string {
  const decimals = Number.isInteger(value) ? 0 : 2;
  return `${value.toLocaleString('pt-BR', { minimumFractionDigits: decimals, maximumFractionDigits: 2 })} Reais`;
}

/** Aceita "12", "1.500", "2500", "0,2", "0.5" e "R$ 12". */
export function parsePrice(input: string): number | null {
  let s = input.replace(/r\$/i, '').replace(/\s+/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const value = Number(s);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function categoryLabel(rare: CatalogRare): string | undefined {
  const labels = [rare.categoria, rare.subcategoria]
    .filter((c): c is string => Boolean(c))
    .map((c) => CATEGORY_LABELS[c] ?? c);
  return [...new Set(labels)].join(' · ') || undefined;
}

/**
 * As imagens de images.habblet.city não abrem no Discord (o Habblet bloqueia acessos automáticos).
 * Com um endereço próprio, por exemplo "https://imperiohabblet.com/icones/{codigo}.png", o bot usa esse.
 */
/**
 * Nome do ficheiro da foto de um raro, sem extensão. As variantes de cor têm `*` no código
 * (`rare_fan*3`), que passa a `__` (`rare_fan__3`). Códigos com outros símbolos não têm foto local.
 */
export function imageFileBase(codigo: string): string | undefined {
  const base = codigo.replace(/\*/g, '__');
  return /^[\w.-]+$/.test(base) ? base : undefined;
}

export function imageFor(rare: CatalogRare, template?: string): string | undefined {
  if (template) return safeUrl(template.replaceAll('{codigo}', encodeURIComponent(rare.codigo)));
  return rare.imagem ?? undefined;
}

export function toRare(rare: CatalogRare, imageTemplate?: string): Rare {
  const extra: Record<string, string> = {};
  if (rare.atualizado_em) {
    extra['Valor atualizado em'] = new Date(rare.atualizado_em).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  }
  return {
    id: rare.id,
    name: rare.nome,
    aliases: [rare.codigo],
    image_url: imageFor(rare, imageTemplate),
    average_price: formatReais(rare.preco),
    category: categoryLabel(rare)?.toUpperCase(),
    lots: rare.ltd && rare.lotes ? `${rare.lotes} Lotes` : undefined,
    description: undefined,
    // O site não tem página própria por raro, mas ?q= abre a lista já filtrada nele.
    url: `${VALORES_URL}?q=${encodeURIComponent(rare.nome)}`,
    extra,
  };
}

export function readCatalogFile(path: string): CatalogFile {
  return catalogFileSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

/** Grava primeiro num ficheiro temporário: o bot nunca lê um ficheiro a meio de ser escrito. */
export function writeCatalogFile(path: string, data: CatalogFile): void {
  const sorted: CatalogFile = { ...data, raros: [...data.raros].sort((a, b) => a.nome.localeCompare(b.nome, 'pt') || a.codigo.localeCompare(b.codigo)) };
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(sorted, null, 2)}\n`);
  renameSync(tmp, path);
}

export interface RareProvider {
  listRares(): Promise<RareSummary[]>;
  getRare(id: string): Promise<Rare>;
}

/** Lê o ficheiro e volta a lê-lo sozinho quando muda: um valor atualizado aparece sem reiniciar o bot. */
export class LocalRareSource implements RareProvider {
  private byId = new Map<string, CatalogRare>();
  private mtime = -1;

  constructor(private readonly path: string, private readonly imageTemplate?: string, private readonly imageDir?: string) {}

  private load(): void {
    const mtime = statSync(this.path).mtimeMs;
    if (mtime === this.mtime) return;
    const file = readCatalogFile(this.path);
    this.byId = new Map(file.raros.map((r) => [r.id, r]));
    this.mtime = mtime;
  }

  private current(): Map<string, CatalogRare> {
    try {
      this.load();
    } catch (err) {
      // Um ficheiro estragado não apaga o catálogo que já estava carregado.
      if (this.byId.size === 0) throw new SiteApiError(`Não foi possível ler o catálogo de raros em ${this.path}: ${String(err)}`);
    }
    return this.byId;
  }

  async listRares(): Promise<RareSummary[]> {
    return [...this.current().values()].map((r) => ({ id: r.id, name: r.nome, aliases: [r.codigo] }));
  }

  async getRare(id: string): Promise<Rare> {
    const rare = this.current().get(id);
    if (!rare) throw new SiteApiError(`Raro ${id} não existe no catálogo`, 404);
    const result = toRare(rare, this.imageTemplate);
    // Uma foto na pasta do bot tem prioridade: vai como anexo e abre sempre no Discord.
    if (this.imageDir) {
      for (const ext of ['png', 'gif', 'jpg', 'webp']) {
        const base = imageFileBase(rare.codigo);
        const file = base && join(this.imageDir, `${base}.${ext}`);
        if (file && existsSync(file)) return { ...result, image_file: file };
      }
    }
    return result;
  }
}
