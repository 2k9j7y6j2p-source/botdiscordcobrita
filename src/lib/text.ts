/**
 * Texto livre escrito por membros, pronto para aparecer no Discord: sem menções (que poderiam
 * notificar alguém) e sem markdown (que poderia esconder ou deformar o texto).
 */
export function limparTexto(text: string, max: number): string {
  const clean = text
    .replace(/<@[!&]?\d+>|<#\d+>|<\/[^:>]+:\d+>|<a?:\w+:\d+>/g, '')
    .replace(/@(everyone|here)/gi, '$1')
    .replace(/[*_~`|>#\\[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}

/** Forma única de comparar nomes de itens: sem diferença entre maiúsculas e minúsculas e sem espaços extras. */
export function chaveItem(item: string): string {
  return item.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

const BLOCOS = '▁▂▃▄▅▆▇█';

/** Minigráfico em blocos. Valores todos iguais ficam a meia altura. */
export function sparkline(values: readonly number[]): string {
  if (values.length === 0) return '';
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (max === min) return BLOCOS[3]!.repeat(values.length);
  return values.map((v) => BLOCOS[Math.round(((v - min) / (max - min)) * (BLOCOS.length - 1))]!).join('');
}

export interface Variacao {
  percentual: number | null;
  tendencia: 'alta' | 'baixa' | 'estável';
}

/** Variação de `anterior` para `atual`. Menos de 1% para cada lado conta como estável. */
export function variacao(anterior: number, atual: number): Variacao {
  if (anterior === atual) return { percentual: 0, tendencia: 'estável' };
  if (anterior === 0) return { percentual: null, tendencia: atual > 0 ? 'alta' : 'estável' };
  const percentual = ((atual - anterior) / anterior) * 100;
  return { percentual, tendencia: percentual >= 1 ? 'alta' : percentual <= -1 ? 'baixa' : 'estável' };
}

export function textoVariacao(v: Variacao): string {
  const seta = v.tendencia === 'alta' ? '📈 Alta' : v.tendencia === 'baixa' ? '📉 Baixa' : '➖ Estável';
  if (v.percentual === null) return seta;
  const sinal = v.percentual > 0 ? '+' : '';
  return `${seta} (${sinal}${v.percentual.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%)`;
}
