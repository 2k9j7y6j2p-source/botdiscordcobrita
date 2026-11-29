/**
 * Catálogo de raros do bot (catalogo/raros.json).
 *
 *   npm run valores -- importar [--arquivo pagina.html] [--substituir-manuais]
 *   npm run valores -- atualizar "<nome ou código>" <valor> [--lotes N]
 *   npm run valores -- procurar "<texto>"
 *
 * Cada alteração fica registada em catalogo/alteracoes.jsonl.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  VALORES_URL, formatPrice, fromSiteItem, parsePrice, parseValoresPage, readCatalogFile, writeCatalogFile,
  type CatalogFile, type CatalogRare,
} from '../src/integrations/localRares.js';
import { fuzzySearch, normalize } from '../src/lib/fuzzy.js';

export const CATALOG_PATH = process.env.RARES_FILE ?? 'catalogo/raros.json';
const LOG_PATH = () => `${dirname(CATALOG_PATH)}/alteracoes.jsonl`;

function log(entry: Record<string, unknown>): void {
  appendFileSync(LOG_PATH(), `${JSON.stringify({ em: new Date().toISOString(), ...entry })}\n`);
}

export interface ImportReport {
  total: number;
  novos: string[];
  removidos: string[];
  precosMudados: { nome: string; de: number; para: number }[];
  manuaisMantidos: { nome: string; manual: number; site: number }[];
}

/** Junta os dados novos do site com o ficheiro atual. Valores mudados à mão só são substituídos se pedido. */
export function mergeImport(previous: CatalogFile | null, html: string, replaceManual: boolean, now = new Date()): { file: CatalogFile; report: ImportReport } {
  const items = parseValoresPage(html).map(fromSiteItem);
  if (items.length === 0) throw new Error('Não encontrei raros na página. O formato do site pode ter mudado.');
  const old = new Map((previous?.raros ?? []).map((r) => [r.id, r]));
  const report: ImportReport = { total: items.length, novos: [], removidos: [], precosMudados: [], manuaisMantidos: [] };
  const merged: CatalogRare[] = items.map((fresh) => {
    const before = old.get(fresh.id);
    if (!before) {
      report.novos.push(fresh.nome);
      return fresh;
    }
    if (before.manual && !replaceManual && before.preco !== fresh.preco) {
      report.manuaisMantidos.push({ nome: fresh.nome, manual: before.preco, site: fresh.preco });
      return { ...fresh, preco: before.preco, lotes: before.lotes, atualizado_em: before.atualizado_em, manual: true };
    }
    if (before.preco !== fresh.preco) report.precosMudados.push({ nome: fresh.nome, de: before.preco, para: fresh.preco });
    return fresh;
  });
  const ids = new Set(items.map((i) => i.id));
  for (const r of previous?.raros ?? []) if (!ids.has(r.id)) report.removidos.push(r.nome);
  return { file: { fonte: VALORES_URL, importado_em: now.toISOString(), raros: merged }, report };
}

export type FindResult = { ok: true; rare: CatalogRare } | { ok: false; message: string };

/** Procura pelo código ou pelo nome exato; se houver dúvida, não escolhe sozinho. */
export function findRare(file: CatalogFile, query: string): FindResult {
  const q = normalize(query);
  const byCode = file.raros.filter((r) => r.codigo.toLowerCase() === query.trim().toLowerCase());
  if (byCode.length === 1) return { ok: true, rare: byCode[0]! };
  const byName = file.raros.filter((r) => normalize(r.nome) === q);
  if (byName.length === 1) return { ok: true, rare: byName[0]! };
  if (byName.length > 1) {
    return { ok: false, message: `Há ${byName.length} raros com o nome "${query}". Usa o código:\n${byName.map((r) => `  ${r.codigo} — ${formatPrice(r.preco)}`).join('\n')}` };
  }
  const similar = fuzzySearch(query, file.raros.map((r) => ({ id: r.id, name: r.nome, aliases: [r.codigo] })), 5);
  return { ok: false, message: `Não encontrei "${query}".${similar.length ? ` Parecidos:\n${similar.map((m) => `  ${m.item.name} (${m.item.aliases[0]})`).join('\n')}` : ''}` };
}

export function updatePrice(file: CatalogFile, rare: CatalogRare, price: number, lots: number | null | undefined, now = new Date()): CatalogFile {
  return {
    ...file,
    raros: file.raros.map((r) => (r.id === rare.id
      ? { ...r, preco: price, lotes: lots === undefined ? r.lotes : lots, atualizado_em: now.toISOString(), manual: true }
      : r)),
  };
}

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main(argv: string[]): Promise<number> {
  const [command, ...args] = argv;
  const previous = existsSync(CATALOG_PATH) ? readCatalogFile(CATALOG_PATH) : null;

  if (command === 'importar') {
    const file = flag(args, '--arquivo');
    let html: string;
    if (file) {
      html = readFileSync(file, 'utf8');
    } else {
      const response = await fetch(VALORES_URL, { headers: { 'user-agent': 'ImperioHabbletBot/1.0 (importacao de valores)' }, signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`O site respondeu ${response.status}`);
      html = await response.text();
    }
    const { file: next, report } = mergeImport(previous, html, args.includes('--substituir-manuais'));
    mkdirSync(dirname(CATALOG_PATH), { recursive: true });
    writeCatalogFile(CATALOG_PATH, next);
    log({ acao: 'importar', total: report.total, novos: report.novos.length, removidos: report.removidos.length, precos_mudados: report.precosMudados.length });
    console.info(`Importados ${report.total} raros para ${CATALOG_PATH}.`);
    if (previous) {
      console.info(`Novos: ${report.novos.length}. Removidos do site: ${report.removidos.length}. Valores mudados no site: ${report.precosMudados.length}.`);
      for (const c of report.precosMudados.slice(0, 30)) console.info(`  ${c.nome}: ${formatPrice(c.de)} → ${formatPrice(c.para)}`);
      if (report.manuaisMantidos.length) {
        console.info(`Mantidos ${report.manuaisMantidos.length} valores mudados à mão (usa --substituir-manuais para trocar pelos do site):`);
        for (const m of report.manuaisMantidos) console.info(`  ${m.nome}: fica ${formatPrice(m.manual)} (site: ${formatPrice(m.site)})`);
      }
    }
    return 0;
  }

  if (!previous) {
    console.error(`Ainda não há catálogo em ${CATALOG_PATH}. Corre primeiro: npm run valores -- importar`);
    return 1;
  }

  if (command === 'atualizar') {
    const [query, rawPrice] = args;
    const price = rawPrice ? parsePrice(rawPrice) : null;
    if (!query || price === null) {
      console.error('Uso: npm run valores -- atualizar "<nome ou código>" <valor> [--lotes N]');
      return 1;
    }
    const rawLots = flag(args, '--lotes');
    const lots = rawLots === undefined ? undefined : Number.parseInt(rawLots, 10);
    if (lots !== undefined && (!Number.isInteger(lots) || lots < 0)) {
      console.error('--lotes tem de ser um número inteiro.');
      return 1;
    }
    const found = findRare(previous, query);
    if (!found.ok) {
      console.error(found.message);
      return 1;
    }
    const { rare } = found;
    writeCatalogFile(CATALOG_PATH, updatePrice(previous, rare, price, lots));
    log({ acao: 'atualizar', id: rare.id, codigo: rare.codigo, nome: rare.nome, de: rare.preco, para: price, lotes_de: rare.lotes, lotes_para: lots ?? rare.lotes });
    console.info(`${rare.nome} (${rare.codigo}): ${formatPrice(rare.preco)} → ${formatPrice(price)}${lots !== undefined ? `, lotes ${rare.lotes ?? '—'} → ${lots}` : ''}`);
    return 0;
  }

  if (command === 'procurar') {
    const query = args.join(' ');
    const matches = fuzzySearch(query, previous.raros.map((r) => ({ id: r.id, name: r.nome, aliases: [r.codigo] })), 10);
    const byId = new Map(previous.raros.map((r) => [r.id, r]));
    for (const m of matches) {
      const r = byId.get(m.item.id)!;
      console.info(`${r.nome} (${r.codigo}) — ${formatPrice(r.preco)}${r.ltd && r.lotes ? `, ${r.lotes} lotes` : ''}${r.manual ? ' [mudado à mão]' : ''}`);
    }
    if (matches.length === 0) console.info('Nada encontrado.');
    return 0;
  }

  console.error('Comandos: importar, atualizar, procurar. Ver o topo de scripts/valores.ts.');
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
