import { copyFileSync, mkdtempSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { handleRareSearch, handleRareSelect } from '../src/features/rareSearch.js';
import {
  LocalRareSource, formatPrice, imageFileBase, parsePrice, parseValoresPage, readCatalogFile, toRare, writeCatalogFile,
} from '../src/integrations/localRares.js';
import { RareCatalog } from '../src/integrations/site.js';
import { findRare, mergeImport, updatePrice } from '../scripts/valores.js';
import { fakeContext } from './helpers.js';

const REAL = 'catalogo/raros.json';

describe('catálogo importado de imperiohabblet.com/valores', () => {
  const file = readCatalogFile(REAL);

  it('tem os 2319 raros do site, sem repetidos', () => {
    expect(file.raros).toHaveLength(2319);
    expect(new Set(file.raros.map((r) => r.id)).size).toBe(2319);
    expect(new Set(file.raros.map((r) => r.codigo)).size).toBe(2319);
  });

  it('valores conferidos com o site', () => {
    const fonte = file.raros.find((r) => r.nome === 'Fonte Gárgula LTD')!;
    expect(toRare(fonte)).toMatchObject({ average_price: '12 Reais', lots: '80 Lotes', category: 'LTD' });
    expect(file.raros.find((r) => r.nome === 'Serpente Amaldiçoada LTD')).toMatchObject({ preco: 35, lotes: 50 });
  });
});

describe('foto do raro', () => {
  it('usa o endereço próprio quando configurado', async () => {
    const { imageFor } = await import('../src/integrations/localRares.js');
    const rare = readCatalogFile(REAL).raros.find((r) => r.nome === 'Fonte Gárgula LTD')!;
    expect(imageFor(rare, 'https://imperiohabblet.com/icones/{codigo}.png')).toBe('https://imperiohabblet.com/icones/hween_r26_gargoylefountain.png');
    expect(imageFor(rare)).toBe(rare.imagem);
    expect(imageFor(rare, 'javascript:alert({codigo})')).toBeUndefined();
  });
});

describe('foto guardada na pasta do bot', () => {
  it('vai como anexo e aparece grande no cartão', async () => {
    const { mkdirSync, writeFileSync } = await import('node:fs');
    const { renderRare } = await import('../src/features/rareSearch.js');
    const dir = mkdtempSync(join(tmpdir(), 'fotos-'));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'hween_r26_gargoylefountain.png'), Buffer.from('89504e47', 'hex'));
    const source = new LocalRareSource(REAL, undefined, dir);
    const id = readCatalogFile(REAL).raros.find((r) => r.nome === 'Fonte Gárgula LTD')!.id;
    const rare = await source.getRare(id);
    expect(rare.image_file).toBe(join(dir, 'hween_r26_gargoylefountain.png'));
    const payload = renderRare(fakeContext().ctx, rare) as any;
    expect(payload.files).toHaveLength(1);
    expect(payload.embeds[0].toJSON().image.url).toBe('attachment://raro.png');
    // Sem foto na pasta, usa o endereço normal.
    const other = await source.getRare(readCatalogFile(REAL).raros.find((r) => r.nome === 'Serpente Amaldiçoada LTD')!.id);
    expect(other.image_file).toBeUndefined();
  });

  it('variantes de cor: o * do código passa a __ no nome do ficheiro', async () => {
    const { writeFileSync } = await import('node:fs');
    expect(imageFileBase('rare_fan*3')).toBe('rare_fan__3');
    expect(imageFileBase('../segredo')).toBeUndefined();
    const dir = mkdtempSync(join(tmpdir(), 'fotos-'));
    writeFileSync(join(dir, 'rare_fan__3.png'), Buffer.from('89504e47', 'hex'));
    const source = new LocalRareSource(REAL, undefined, dir);
    const rare = await source.getRare(readCatalogFile(REAL).raros.find((r) => r.codigo === 'rare_fan*3')!.id);
    expect(rare.image_file).toBe(join(dir, 'rare_fan__3.png'));
  });
});

describe('formato dos valores', () => {
  it('mostra como o site', () => {
    expect(formatPrice(12)).toBe('R$ 12');
    expect(formatPrice(2500)).toBe('R$ 2.500');
    expect(formatPrice(0.2)).toBe('R$ 0,20');
  });
  it('aceita valores escritos de várias formas', () => {
    expect(parsePrice('1.500')).toBe(1500);
    expect(parsePrice('R$ 12')).toBe(12);
    expect(parsePrice('0,5')).toBe(0.5);
    expect(parsePrice('0.5')).toBe(0.5);
    expect(parsePrice('abc')).toBeNull();
    expect(parsePrice('-3')).toBeNull();
  });
  it('lê a página com aspas escapadas e ignora lixo', () => {
    const obj = '{\\"id\\":\\"11111111-2222-3333-4444-555555555555\\",\\"name\\":\\"Trono\\",\\"classname\\":\\"throne\\",\\"imageUrl\\":null,\\"price\\":7,\\"currency\\":\\"coroas\\",\\"isLtd\\":false,\\"isVip\\":false,\\"ltdLots\\":null,\\"category\\":\\"catalogo\\",\\"subcategory\\":null,\\"direction\\":null,\\"createdAt\\":\\"2026-01-01\\"}';
    expect(parseValoresPage(`<script>${obj} ${obj} {"id":"x"}</script>`)).toHaveLength(1);
  });
});

describe('atualizar um valor', () => {
  const file = readCatalogFile(REAL);

  it('nomes repetidos pedem o código em vez de escolher sozinho', () => {
    const dup = file.raros.find((r, i) => file.raros.findIndex((o) => o.nome.toLowerCase() === r.nome.toLowerCase()) !== i)!;
    const res = findRare(file, dup.nome);
    expect(res.ok).toBe(false);
    expect(findRare(file, dup.codigo)).toMatchObject({ ok: true, rare: { codigo: dup.codigo } });
  });

  it('o valor mudado à mão sobrevive a uma nova importação, a menos que se peça para substituir', () => {
    const fonte = findRare(file, 'Fonte Gárgula LTD');
    if (!fonte.ok) throw new Error(fonte.message);
    const changed = updatePrice(file, fonte.rare, 15, undefined);
    const html = JSON.stringify(file.raros.map((r) => ({ id: r.id, name: r.nome, classname: r.codigo, imageUrl: r.imagem, price: r.preco, currency: 'coroas', isLtd: r.ltd, isVip: false, ltdLots: r.lotes, category: r.categoria, subcategory: r.subcategoria, direction: null, createdAt: r.adicionado_em ?? '' })));
    const kept = mergeImport(changed, html, false);
    expect(kept.file.raros.find((r) => r.id === fonte.rare.id)!.preco).toBe(15);
    expect(kept.report.manuaisMantidos).toHaveLength(1);
    const replaced = mergeImport(changed, html, true);
    expect(replaced.file.raros.find((r) => r.id === fonte.rare.id)!.preco).toBe(12);
  });
});

describe('/procurar-raro com o catálogo real', () => {
  function setup() {
    const dir = mkdtempSync(join(tmpdir(), 'raros-'));
    const path = join(dir, 'raros.json');
    copyFileSync(REAL, path);
    const source = new LocalRareSource(path);
    const h = fakeContext();
    (h.ctx as any).rares = source;
    (h.ctx as any).catalog = new RareCatalog(source, 0);
    return { ...h, path };
  }
  const command = (nome: string) => ({
    user: { id: 'u' }, options: { getString: () => nome },
    deferReply: vi.fn(async () => undefined), editReply: vi.fn(async () => undefined), reply: vi.fn(async () => undefined),
  }) as any;
  const card = (i: any) => i.editReply.mock.calls.at(-1)[0].embeds[0].toJSON();

  it('com erro de escrita e sem acentos encontra o raro e mostra o valor do site', async () => {
    const h = setup();
    const i = command('fonte gargula ltd');
    await handleRareSearch(h.ctx, i);
    const embed = card(i);
    expect(embed.title).toBe('💎 Fonte Gárgula LTD');
    expect(embed.footer.text).toBe('Fonte: imperiohabblet.com/valores');
    const buttons = i.editReply.mock.calls.at(-1)[0].components[0].toJSON().components;
    expect(buttons.map((b: any) => b.label)).toEqual(['Ver no site']);
    expect(buttons[0].url).toBe('https://imperiohabblet.com/valores?q=Fonte%20G%C3%A1rgula%20LTD');
    // A foto abre grande na mensagem (imagem do embed, não miniatura).
    expect(embed.image?.url).toBe('https://images.habblet.city/library/hof_furni/icons/hween_r26_gargoylefountain_icon.png');
    expect(embed.thumbnail).toBeUndefined();
    expect(embed.fields).toEqual(expect.arrayContaining([{ name: 'Valor', value: '`12 Reais`', inline: true }, { name: 'Categoria', value: '`LTD`', inline: true }, { name: 'Lotes LTD', value: '`80 Lotes`', inline: true }]));
  });

  it('nome parcial mostra logo o mais parecido e um menu para escolher outro, como o bot antigo', async () => {
    const h = setup();
    const i = command('Lareira');
    await handleRareSearch(h.ctx, i);
    const reply = i.editReply.mock.calls.at(-1)[0];
    expect(reply.content).toMatch(/^🔍 Encontrei .* semelhantes para "\*\*Lareira\*\*"\. Mostrando o mais relevante/);
    expect(reply.embeds[0].toJSON().title).toMatch(/^💎 Lareira/);
    const menuRow = reply.components.at(-1).toJSON().components[0];
    expect(menuRow.placeholder).toBe('💡 Escolha uma opção da lista...');
    const option = menuRow.options[3];
    const select = { customId: 'raresearch:u', user: { id: 'u' }, values: [option.value], component: menuRow, deferUpdate: vi.fn(async () => undefined), editReply: vi.fn(async () => undefined), followUp: vi.fn(async () => undefined) } as any;
    await handleRareSelect(h.ctx, select);
    const edited = select.editReply.mock.calls[0][0];
    expect(edited.embeds[0].toJSON().title).toBe(`💎 ${option.label}`);
    expect(edited.components.at(-1).toJSON().components[0].type).toBe(3);
  });

  it('um valor atualizado no ficheiro aparece logo, sem reiniciar o bot', async () => {
    const h = setup();
    await handleRareSearch(h.ctx, command('Fonte Gárgula LTD'));
    const file = readCatalogFile(h.path);
    const fonte = file.raros.find((r) => r.nome === 'Fonte Gárgula LTD')!;
    writeCatalogFile(h.path, updatePrice(file, fonte, 18, undefined));
    utimesSync(h.path, new Date(), new Date(Date.now() + 5000));
    const i = command('Fonte Gárgula LTD');
    await handleRareSearch(h.ctx, i);
    const embed = card(i);
    expect(embed.fields).toEqual(expect.arrayContaining([{ name: 'Valor', value: '`18 Reais`', inline: true }]));
    expect(JSON.stringify(embed.fields)).toContain('Valor atualizado em');
  });
});

describe('autocomplete do /procurar-raro', () => {
  it('logo depois de arrancar espera pelo catálogo em vez de responder vazio', async () => {
    const { handleRareAutocomplete } = await import('../src/features/rareSearch.js');
    const { ctx } = fakeContext();
    (ctx as any).catalog = new RareCatalog({ listRares: async () => [{ id: '1', name: 'Ventilador Turquesa', aliases: ['rare_fan*8'] }] });
    const respond = vi.fn(async () => undefined);
    await handleRareAutocomplete(ctx, { options: { getFocused: () => 'ventilador tur' }, respond } as any);
    expect(respond).toHaveBeenCalledWith([{ name: 'Ventilador Turquesa', value: 'Ventilador Turquesa' }]);
  });
});
