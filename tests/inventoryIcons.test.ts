import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { carregarIcones, dicasParaIa, encontrarGrelha, reconhecerInventario } from '../src/features/inventoryIcons.js';
import { decodePng, type Rgba } from '../src/lib/png.js';

const PASTA = './catalogo/icones';

/** Desenha um inventário falso: fundo bege, quadrados azul-claros, um ícone ampliado em cada quadrado. */
function inventario(codigos: string[][], cel = 128, gap = 24): Rgba {
  const cols = codigos[0]!.length, rows = codigos.length;
  const w = cols * (cel + gap) + gap, h = rows * (cel + gap) + gap, px = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) px.set([233, 233, 225, 255], i * 4);
  const escala = cel / 44.5;
  codigos.forEach((linha, r) => linha.forEach((codigo, c) => {
    const x0 = gap + c * (cel + gap), y0 = gap + r * (cel + gap);
    for (let y = 0; y < cel; y++) for (let x = 0; x < cel; x++) px.set(y > cel * 0.8 ? [176, 184, 192, 255] : [179, 198, 205, 255], ((y0 + y) * w + x0 + x) * 4);
    const ic = decodePng(readFileSync(`${PASTA}/${codigo.replace(/\*/g, '__')}.png`));
    const ox = x0 + cel / 2 - (ic.w * escala) / 2, oy = y0 + (cel * 0.76) / 2 - (ic.h * escala) / 2 + 3;
    for (let y = 0; y < ic.h * escala; y++) for (let x = 0; x < ic.w * escala; x++) {
      const s = (Math.floor(y / escala) * ic.w + Math.floor(x / escala)) * 4;
      if (ic.px[s + 3]! > 200) px.set([ic.px[s]!, ic.px[s + 1]!, ic.px[s + 2]!, 255], ((Math.round(oy + y)) * w + Math.round(ox + x)) * 4);
    }
  }));
  return { w, h, px };
}

describe('comparação com os ícones do inventário', () => {
  const icones = carregarIcones(PASTA);

  it('carrega os ícones oficiais com o código no nome do ficheiro', () => {
    expect(icones.length).toBeGreaterThan(2000);
    expect(icones.some((i) => i.codigo === 'rare_fan*8')).toBe(true);
  });

  it('encontra a grelha e reconhece cada quadrado', () => {
    const grade = [['pillow_silver', 'svnr_aus', 'pillow_silver'], ['rare_fan*8', 'pillow_silver', 'skorea_r22_bukdrum']];
    const img = inventario(grade);
    const { cols, rows } = encontrarGrelha(img);
    expect([cols.length, rows.length]).toEqual([3, 2]);
    const cel = reconhecerInventario(img, icones);
    expect(cel.map((c) => c.candidatos[0]?.codigo)).toEqual(grade.flat());
  });

  it('reconhece os raros LTD novos do catálogo do Habblet', () => {
    const grade = [['Habblet_boat26', 'moony', 'sleepingbag*10', 'ranch_r26_statue'], ['hween_r26_cursedcauldron', 'sunnow', 'stellar_r23_startree', 'shadow_rare_summermuse2']];
    const cel = reconhecerInventario(inventario(grade), icones);
    expect(cel.map((c) => c.candidatos[0]?.codigo)).toEqual(grade.flat());
  });

  it('sem grelha (não é um inventário) não devolve nada', () => {
    const w = 300, h = 200, px = new Uint8Array(w * h * 4).fill(120);
    expect(reconhecerInventario({ w, h, px }, icones)).toEqual([]);
  });

  it('as dicas para a IA trazem a posição, o nome e a nota', () => {
    const texto = dicasParaIa([{ linha: 1, coluna: 2, candidatos: [{ codigo: 'pillow_silver', nota: 0.51 }] }], new Map([['pillow_silver', 'Almofada Prata LTD']]));
    expect(texto).toContain('L1C2: Almofada Prata LTD [pillow_silver] 0.51');
    expect(dicasParaIa([], new Map())).toBe('');
  });
});
