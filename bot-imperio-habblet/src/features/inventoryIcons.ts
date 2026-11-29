import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodePng, type Rgba } from '../lib/png.js';

/**
 * Reconhece os quadrados de um print do inventário do Habblet comparando cada um com os ícones
 * oficiais dos raros (catalogo/icones, os mesmos que o inventário mostra). Não custa nada e serve de
 * dica para a IA, que confere olhando para o print e lê as quantidades.
 */

export interface Icone { codigo: string; w: number; h: number; pts: Uint8Array }
export interface Celula { linha: number; coluna: number; candidatos: { codigo: string; nota: number }[] }

/** Lê a pasta de ícones (nome do ficheiro = código, com __ no lugar de *). */
export function carregarIcones(pasta: string): Icone[] {
  const out: Icone[] = [];
  for (const f of readdirSync(pasta)) {
    if (!f.endsWith('.png')) continue;
    let img: Rgba; try { img = decodePng(readFileSync(join(pasta, f))); } catch { continue; }
    const pts: number[] = [];
    for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) { const i = (y * img.w + x) * 4; if (img.px[i + 3]! > 200) pts.push(x, y, img.px[i]!, img.px[i + 1]!, img.px[i + 2]!); }
    if (pts.length / 5 < 20) continue;
    // No máximo ~100 pontos por ícone, espalhados.
    const n = pts.length / 5, passo = Math.max(1, Math.floor(n / 100)), amostra: number[] = [];
    for (let k = 0; k < n; k += passo) amostra.push(...pts.slice(k * 5, k * 5 + 5));
    out.push({ codigo: f.slice(0, -4).replace(/__/g, '*'), w: img.w, h: img.h, pts: Uint8Array.from(amostra) });
  }
  return out;
}

const dif = (img: Rgba, x: number, y: number, c: readonly number[]) => {
  const i = (y * img.w + x) * 4; return Math.abs(img.px[i]! - c[0]!) + Math.abs(img.px[i + 1]! - c[1]!) + Math.abs(img.px[i + 2]! - c[2]!);
};

/** Colunas e linhas de quadrados: faixas onde a cor deixa de ser a do fundo da janela. */
export function encontrarGrelha(img: Rgba): { cols: [number, number][]; rows: [number, number][] } {
  const fundo = [img.px[0]!, img.px[1]!, img.px[2]!];
  const faixas = (len: number, frac: (i: number) => number) => {
    const out: [number, number][] = []; let ini = -1;
    for (let i = 0; i <= len; i++) { const on = i < len && frac(i) > 0.5; if (on && ini < 0) ini = i; if (!on && ini >= 0) { out.push([ini, i]); ini = -1; } }
    return out;
  };
  let cols = faixas(img.w, (x) => { let n = 0, t = 0; for (let y = 0; y < img.h; y += 3) { t++; if (dif(img, x, y, fundo) > 18) n++; } return n / t; });
  if (cols.length < 2) return { cols: [], rows: [] };
  const larg = cols.map(([a, b]) => b - a).sort((a, b) => a - b), med = larg[larg.length >> 1]!;
  cols = cols.filter(([a, b]) => Math.abs(b - a - med) < med * 0.2);
  const rows = faixas(img.h, (y) => { let n = 0, t = 0; for (const [a, b] of cols) for (let x = a; x < b; x += 3) { t++; if (dif(img, x, y, fundo) > 18) n++; } return t ? n / t : 0; })
    .filter(([a, b]) => Math.abs(b - a - med) < med * 0.25);
  // Precisa de parecer uma grelha de inventário: quadrados de tamanho parecido, pelo menos 2×2.
  if (cols.length < 2 || rows.length < 2 || med < 20) return { cols: [], rows: [] };
  return { cols, rows };
}

/** Para cada quadrado, os ícones que mais se parecem (nota já descontada da nota média do ícone). */
export function reconhecerInventario(img: Rgba, icones: readonly Icone[], tamanhoQuadradoNoJogo = 44.5): Celula[] {
  const { cols, rows } = encontrarGrelha(img);
  if (!cols.length) return [];
  const escala = (cols[0]![1] - cols[0]![0]) / tamanhoQuadradoNoJogo;
  const notas: Float32Array[] = [];
  const celulas: { linha: number; coluna: number }[] = [];
  for (let ri = 0; ri < rows.length; ri++) for (let ci = 0; ci < cols.length; ci++) {
    const [x0, x1] = cols[ci]!, [y0, y1] = rows[ri]!;
    // Zona do ícone, sem a moldura nem a barra do lote em baixo.
    const zx0 = x0 + 8, zx1 = x1 - 8, zy0 = y0 + 6, zy1 = Math.round(y1 - (y1 - y0) * 0.24);
    const cx = (zx0 + zx1) / 2, cy = (zy0 + zy1) / 2;
    const linha = new Float32Array(icones.length);
    icones.forEach((ic, k) => {
      const iw = ic.w * escala, ih = ic.h * escala;
      if (iw > (zx1 - zx0) * 1.15 || ih > (zy1 - zy0) * 1.25) return;
      const n = ic.pts.length / 5;
      let best = 0;
      for (let dy = -9; dy <= 9; dy += 3) for (let dx = -9; dx <= 9; dx += 3) {
        const ox = cx - iw / 2 + dx, oy = cy - ih / 2 + dy;
        let ok = 0;
        for (let p = 0; p < ic.pts.length; p += 5) {
          const X = Math.round(ox + (ic.pts[p]! + 0.5) * escala), Y = Math.round(oy + (ic.pts[p + 1]! + 0.5) * escala);
          if (X < x0 || Y < y0 || X >= x1 || Y >= y1) continue;
          const i = (Y * img.w + X) * 4;
          if (Math.abs(img.px[i]! - ic.pts[p + 2]!) < 36 && Math.abs(img.px[i + 1]! - ic.pts[p + 3]!) < 36 && Math.abs(img.px[i + 2]! - ic.pts[p + 4]!) < 36) ok++;
        }
        if (ok / n > best) best = ok / n;
      }
      linha[k] = best;
    });
    notas.push(linha); celulas.push({ linha: ri + 1, coluna: ci + 1 });
  }
  // Um ícone que "bate" em quase todos os quadrados não prova nada: desconta a nota média dele.
  const media = new Float32Array(icones.length);
  for (const l of notas) for (let k = 0; k < icones.length; k++) media[k]! += l[k]! / notas.length;
  return celulas.map((c, i) => {
    const l = notas[i]!;
    const top = [...l.keys()].map((k) => ({ k, aj: l[k]! - media[k]!, nota: l[k]! })).sort((a, b) => b.aj - a.aj).slice(0, 3);
    return { ...c, candidatos: top.filter((t) => t.nota > 0.2).map((t) => ({ codigo: icones[t.k]!.codigo, nota: Math.round(t.nota * 100) / 100 })) };
  });
}

/** Texto para a IA: as dicas da comparação de ícones, quadrado a quadrado. */
export function dicasParaIa(celulas: readonly Celula[], nomes: ReadonlyMap<string, string>): string {
  if (!celulas.length) return '';
  return [
    'Dicas da comparação automática com os ícones oficiais (linha, coluna da grade; candidatos do mais parecido para o menos, com a nota de 0 a 1).',
    'Notas a partir de 0,45 costumam estar certas; abaixo disso, confira olhando para o ícone. Use sempre a sua leitura para quantidades e lotes.',
    ...celulas.map((c) => `L${c.linha}C${c.coluna}: ${c.candidatos.length ? c.candidatos.map((k) => `${nomes.get(k.codigo) ?? k.codigo} [${k.codigo}] ${k.nota.toFixed(2)}`).join('; ') : 'sem candidato'}`),
  ].join('\n');
}
