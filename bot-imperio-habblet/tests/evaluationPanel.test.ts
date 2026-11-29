import { describe, expect, it, vi } from 'vitest';
import {
  adicionarAoRascunho, avaliarRascunho, handlePanelButton, handlePanelModal, handlePanelSelect, painelAvaliacao,
} from '../src/features/evaluationPanel.js';
import { definirPreco, removerPreco } from '../src/features/prices.js';
import { fakeContext } from './helpers.js';

const member = { id: 'u1', displayName: 'Cobra', user: { displayAvatarURL: () => 'https://cdn/a.png' } };
const ids = (payload: any) => payload.components.flatMap((r: any) => r.toJSON().components.map((c: any) => c.custom_id));

function setup() {
  const h = fakeContext();
  definirPreco(h.db, 'Trono Viking', 4, 's');
  definirPreco(h.db, 'Trono Dourado', 10, 's');
  definirPreco(h.db, 'Ventilador Turquesa', 2.5, 's');
  return h;
}
const base = (customId: string, extra: object = {}) => ({
  customId, user: { id: 'u1' }, member,
  update: vi.fn(async () => undefined), reply: vi.fn(async () => undefined), followUp: vi.fn(async () => undefined),
  showModal: vi.fn(async () => undefined), deferUpdate: vi.fn(async () => undefined), editReply: vi.fn(async () => undefined),
  isModalSubmit: () => false, ...extra,
}) as any;

describe('painel do /avaliar', () => {
  it('procurar → clicar no item → escolher quantidade → repetir → calcular', async () => {
    const { ctx, db } = setup();
    // 1. Procurar "trono": aparecem os dois tronos para clicar.
    const busca = base('avaliar:busca:u1', { fields: { getTextInputValue: () => 'trono' }, isModalSubmit: () => true });
    await handlePanelModal(ctx, busca);
    const comResultados = busca.editReply.mock.calls[0][0];
    const menu = comResultados.components[1].toJSON().components[0];
    expect(menu.custom_id).toBe('avaliar:escolher:u1');
    expect(menu.options.map((o: any) => o.label)).toEqual(['Trono Viking', 'Trono Dourado']);

    // 2. Clicar no Trono Viking: abre logo a caixa para digitar a quantidade (já com 1).
    const rid = menu.options[0].value;
    const escolher = base('avaliar:escolher:u1', { values: [rid] });
    await handlePanelSelect(ctx, escolher);
    const caixa = escolher.showModal.mock.calls[0][0].toJSON();
    expect(caixa.custom_id).toBe(`avaliar:qtdmodal:u1:${rid}`);
    expect(caixa.components[0].components[0]).toMatchObject({ custom_id: 'quantidade', value: '1' });

    // 3. Digitar 2 (a caixa veio do painel: o painel é atualizado no lugar).
    const dois = base(`avaliar:qtdmodal:u1:${rid}`, { fields: { getTextInputValue: () => '2' }, isModalSubmit: () => true, isFromMessage: () => true });
    await handlePanelModal(ctx, dois);
    expect(dois.editReply).toHaveBeenCalledOnce();
    // 4. Mais um raro, pela caixa de quantidade.
    const vent = (db.prepare(`SELECT rowid AS rid FROM precos WHERE item = 'Ventilador Turquesa'`).get() as any).rid;
    await handlePanelModal(ctx, base(`avaliar:qtdmodal:u1:${vent}`, { fields: { getTextInputValue: () => '3' }, isModalSubmit: () => true, isFromMessage: () => true }));
    expect(avaliarRascunho(db, 'u1').total).toBe(15.5);

    // 5. Calcular: o resultado vai para o canal, o painel fecha e a lista é limpa.
    const calcular = base('avaliar:calcular:u1');
    await handlePanelButton(ctx, calcular);
    const publicado = calcular.followUp.mock.calls[0][0];
    expect(publicado.flags).toBeUndefined();
    expect(publicado.embeds[0].toJSON().title).toBe('💰 Total: 15,50 Reais');
    expect(calcular.update.mock.calls[0][0].components).toEqual([]);
    expect(db.prepare('SELECT total FROM patrimonio').all()).toEqual([{ total: 15.5 }]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM avaliar_rascunho').get()).toEqual({ n: 0 });
  });

  it('o mesmo item escolhido duas vezes soma as quantidades; remover tira da lista', async () => {
    const { ctx, db } = setup();
    adicionarAoRascunho(db, 'u1', 'trono viking', 2);
    adicionarAoRascunho(db, 'u1', 'trono viking', 3);
    expect(avaliarRascunho(db, 'u1').reconhecidos).toEqual([{ item: 'Trono Viking', quantidade: 5, unitario: 4, subtotal: 20 }]);
    const remover = base('avaliar:remover:u1', { values: ['trono viking'] });
    await handlePanelSelect(ctx, remover);
    expect(avaliarRascunho(db, 'u1').reconhecidos).toEqual([]);
  });

  it('um item retirado da tabela depois de escolhido não conta no total', () => {
    const { db } = setup();
    adicionarAoRascunho(db, 'u1', 'trono viking', 1);
    adicionarAoRascunho(db, 'u1', 'trono dourado', 1);
    removerPreco(db, 'Trono Dourado');
    const r = avaliarRascunho(db, 'u1');
    expect(r.total).toBe(4);
    expect(r.naoEncontrados).toEqual(['trono dourado']);
  });

  it('o painel de outra pessoa não responde a quem não é o dono', async () => {
    const { ctx } = setup();
    const i = base('avaliar:limpar:outro');
    await handlePanelButton(ctx, i);
    expect(i.reply.mock.calls[0][0].content).toContain('outra pessoa');
    expect(i.update).not.toHaveBeenCalled();
  });

  it('quantidade inválida volta a pedir a quantidade', async () => {
    const { ctx, db } = setup();
    const rid = (db.prepare(`SELECT rowid AS rid FROM precos WHERE item = 'Trono Viking'`).get() as any).rid;
    const m = base(`avaliar:qtdmodal:u1:${rid}`, { fields: { getTextInputValue: () => '0' }, isModalSubmit: () => true, isFromMessage: () => true });
    await handlePanelModal(ctx, m);
    expect(m.editReply.mock.calls[0][0].embeds[0].toJSON().description).toContain('Quantidade inválida');
    // Um botão volta a abrir a caixa para digitar outra vez.
    expect(ids(m.editReply.mock.calls[0][0])).toContain(`avaliar:qtdbtn:u1:${rid}`);
    const btn = base(`avaliar:qtdbtn:u1:${rid}`);
    await handlePanelButton(ctx, btn);
    expect(btn.showModal).toHaveBeenCalledOnce();
  });

  it('o painel cabe nos limites do Discord com a lista cheia', () => {
    const { ctx, db } = setup();
    for (let k = 0; k < 60; k++) definirPreco(db, `Item ${k}`, 1, 's');
    for (let k = 0; k < 61; k++) adicionarAoRascunho(db, 'u1', `item ${k}`, 1);
    const p = painelAvaliacao(ctx, 'u1');
    expect(p.components.length).toBeLessThanOrEqual(5);
    for (const row of p.components) expect(() => row.toJSON()).not.toThrow();
    expect(p.embeds[0]!.toJSON().fields![0]!.value).toContain('60/60');
  });
});

describe('/avaliar raro:', () => {
  const item = (nome: string, quantidade: number | null = null) => ({
    options: { getString: () => nome, getInteger: () => quantidade }, user: { id: 'u1' }, member,
    reply: vi.fn(async () => undefined), showModal: vi.fn(async () => undefined),
  }) as any;

  it('raro escolhido na lista → caixa da quantidade → painel novo com a lista; repetir junta na mesma lista', async () => {
    const { handleEvaluateCommand } = await import('../src/features/evaluationPanel.js');
    const { ctx, db } = setup();
    const primeiro = item('Trono Viking');
    await handleEvaluateCommand(ctx, primeiro);
    const caixa = primeiro.showModal.mock.calls[0][0].toJSON();
    const rid = caixa.custom_id.split(':')[3];
    // A caixa veio do comando (não de uma mensagem): a resposta é um painel novo, só para quem usou.
    const envio = base(caixa.custom_id, { fields: { getTextInputValue: () => '2' }, isModalSubmit: () => true, isFromMessage: () => false });
    await handlePanelModal(ctx, envio);
    expect(envio.reply.mock.calls[0][0].flags).toBe(64);
    expect(envio.reply.mock.calls[0][0].embeds[0].toJSON().description).toContain('2× **Trono Viking**');
    expect(rid).toBeTruthy();

    const segundo = item('Ventilador Turquesa');
    await handleEvaluateCommand(ctx, segundo);
    await handlePanelModal(ctx, base(segundo.showModal.mock.calls[0][0].toJSON().custom_id, { fields: { getTextInputValue: () => '4' }, isModalSubmit: () => true, isFromMessage: () => false }));
    expect(avaliarRascunho(db, 'u1').total).toBe(18);
  });

  it('com a quantidade preenchida no comando, entra direto na lista sem abrir a caixa', async () => {
    const { handleEvaluateCommand } = await import('../src/features/evaluationPanel.js');
    const { ctx, db } = setup();
    const i = item('Trono Viking', 5);
    await handleEvaluateCommand(ctx, i);
    expect(i.showModal).not.toHaveBeenCalled();
    expect(i.reply.mock.calls[0][0].flags).toBe(64);
    expect(i.reply.mock.calls[0][0].embeds[0].toJSON().description).toContain('5× **Trono Viking**');
    expect(avaliarRascunho(db, 'u1').total).toBe(20);
  });

  it('nome que não está na tabela pede para escolher na lista', async () => {
    const { handleEvaluateCommand } = await import('../src/features/evaluationPanel.js');
    const { ctx } = setup();
    const i = item('xyzw');
    await handleEvaluateCommand(ctx, i);
    expect(i.reply.mock.calls[0][0]).toMatchObject({ flags: 64, content: expect.stringContaining('escolha na lista') });
    expect(i.showModal).not.toHaveBeenCalled();
  });
});

describe('lista de raros ao escrever no /avaliar', () => {
  it('mostra os raros com o preço e devolve o nome exato', async () => {
    const { ctx } = setup();
    const { handleEvaluateAutocomplete } = await import('../src/features/evaluation.js');
    const respond = vi.fn(async () => undefined);
    await handleEvaluateAutocomplete(ctx, { options: { getFocused: () => 'vent' }, respond } as any);
    expect((respond.mock.calls[0] as any)[0]).toEqual([{ name: 'Ventilador Turquesa — 2,50 Reais', value: 'Ventilador Turquesa' }]);
  });

  it('o /avaliar tem o campo raro, com lista, e depois a quantidade', async () => {
    const { novasFerramentas } = await import('../src/commands.js');
    const opts = novasFerramentas.find((c) => c.name === 'avaliar')!.toJSON().options!;
    expect(opts.map((o) => o.name)).toEqual(['raro', 'quantidade']);
    expect(opts[0]).toMatchObject({ required: true, autocomplete: true });
    expect(novasFerramentas.some((c) => c.name === 'item')).toBe(false);
  });
});

describe('➕ Adicionar outro raro: lista de raros por letra', () => {
  const menus = (payload: any) => payload.components.map((r: any) => r.toJSON().components[0]);

  it('abre a lista na letra A; trocar de letra e de página; clicar no raro abre a caixa e depois a lista volta', async () => {
    const { ctx, db } = setup();
    for (let k = 0; k < 30; k++) definirPreco(db, `Trono Extra ${String(k).padStart(2, '0')}`, 1, 's');
    definirPreco(db, 'Árvore Dourada', 6, 's');

    const abrir = base('avaliar:buscar:u1');
    await handlePanelButton(ctx, abrir);
    const painel = abrir.update.mock.calls[0][0];
    const [, letras, raros, nav] = menus(painel);
    expect(letras.custom_id).toBe('avaliar:letra:u1');
    expect(letras.options.find((o: any) => o.default).value).toBe('A');
    // "Árvore" conta na letra A (sem acento).
    expect(raros.options.map((o: any) => o.label)).toEqual(['Árvore Dourada']);
    expect(nav.custom_id).toBe('avaliar:pag:u1:A:-1');
    expect(painel.components.length).toBeLessThanOrEqual(5);

    // Letra T: 32 tronos → 2 páginas de 25.
    const letraT = base('avaliar:letra:u1', { values: ['T'] });
    await handlePanelSelect(ctx, letraT);
    const t1 = menus(letraT.update.mock.calls[0][0]);
    expect(t1[2].options).toHaveLength(25);
    const proxima = base('avaliar:pag:u1:T:1');
    await handlePanelButton(ctx, proxima);
    const t2 = menus(proxima.update.mock.calls[0][0]);
    expect(t2[2].custom_id).toBe('avaliar:escolher:u1:T:1');
    expect(t2[2].options).toHaveLength(7);

    // Clicar num raro da página 2 → caixa da quantidade lembra a letra e a página.
    const escolher = base('avaliar:escolher:u1:T:1', { values: [t2[2].options[0].value] });
    await handlePanelSelect(ctx, escolher);
    const caixa = escolher.showModal.mock.calls[0][0].toJSON();
    expect(caixa.custom_id).toMatch(/^avaliar:qtdmodal:u1:\d+:T:1$/);
    const envio = base(caixa.custom_id, { fields: { getTextInputValue: () => '2' }, isModalSubmit: () => true, isFromMessage: () => true });
    await handlePanelModal(ctx, envio);
    const depois = envio.editReply.mock.calls[0][0];
    expect(depois.embeds[0].toJSON().description).toContain('✅ Adicionado: 2×');
    // A lista volta a aparecer na mesma letra e página, para escolher o próximo.
    expect(menus(depois)[2].custom_id).toBe('avaliar:escolher:u1:T:1');
  });

  it('com a lista aberta e itens já escolhidos, o painel não passa de 5 linhas', async () => {
    const { ctx, db } = setup();
    adicionarAoRascunho(db, 'u1', 'trono viking', 1);
    const p = painelAvaliacao(ctx, 'u1', { navegar: { grupo: 'T', pagina: 0 } });
    expect(p.components).toHaveLength(5);
    for (const row of p.components) expect(() => row.toJSON()).not.toThrow();
  });

  it('o botão 🔍 Procurar pelo nome abre a caixa de procura', async () => {
    const { ctx } = setup();
    const i = base('avaliar:procurar:u1');
    await handlePanelButton(ctx, i);
    expect(i.showModal.mock.calls[0][0].toJSON().custom_id).toBe('avaliar:busca:u1');
  });
});
