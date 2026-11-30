export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Distância de edição que conta a troca de duas letras seguidas como um só erro. */
export function editDistance(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const d: number[][] = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
  for (let i = 0; i < rows; i++) d[i]![0] = i;
  for (let j = 0; j < cols; j++) d[0]![j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, d[i - 2]![j - 2]! + 1);
      }
      d[i]![j] = value;
    }
  }
  return d[a.length]![b.length]!;
}

function tokenSimilarity(query: string, token: string): number {
  if (token === query) return 1;
  if (token.startsWith(query)) return 0.9;
  // Palavras muito curtas geram demasiados falsos positivos com erros de escrita.
  if (query.length < 3) return 0;
  const whole = 1 - editDistance(query, token) / Math.max(query.length, token.length);
  // Permite erros numa palavra ainda incompleta: "coop" / "copr" contra "cooper".
  const prefix = token.length > query.length
    ? (1 - editDistance(query, token.slice(0, query.length)) / query.length) * 0.85
    : 0;
  return Math.max(whole, prefix);
}

/** Pontuação entre 0 e 1. Zero significa que não há relação suficiente. */
export function score(queryRaw: string, nameRaw: string): number {
  const query = normalize(queryRaw);
  const name = normalize(nameRaw);
  if (!query || !name) return 0;
  if (name === query) return 1;
  if (name.startsWith(`${query} `)) return 0.97;
  if (name.startsWith(query)) return 0.95;

  const queryTokens = query.split(' ');
  const nameTokens = name.split(' ');
  if (queryTokens.every((q) => nameTokens.some((t) => t.startsWith(q)))) return 0.88;
  if (name.includes(query)) return 0.8;

  let total = 0;
  for (const q of queryTokens) {
    const best = Math.max(...nameTokens.map((t) => tokenSimilarity(q, t)));
    if (best < 0.6) return 0;
    total += best;
  }
  return (total / queryTokens.length) * 0.75;
}

export interface Searchable {
  id: string;
  name: string;
  aliases?: string[];
}

export interface FuzzyMatch<T> {
  item: T;
  score: number;
}

export function fuzzySearch<T extends Searchable>(query: string, items: readonly T[], limit = 25): FuzzyMatch<T>[] {
  const matches: FuzzyMatch<T>[] = [];
  for (const item of items) {
    const best = Math.max(score(query, item.name), ...(item.aliases ?? []).map((a) => score(query, a)));
    if (best > 0) matches.push({ item, score: best });
  }
  return matches
    .sort((a, b) => b.score - a.score || a.item.name.length - b.item.name.length || a.item.name.localeCompare(b.item.name, 'pt'))
    .slice(0, limit);
}
