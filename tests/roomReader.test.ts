import { afterEach, describe, expect, it, vi } from 'vitest';
import { commandsFor } from '../src/commands.js';
import { MAX_POR_DIA, _reiniciarEstado, calcularQuarto, catalogoParaIa, handleRoomButton, handleRoomMessage } from '../src/features/roomReader.js';
import { avaliarRascunho } from '../src/features/evaluationPanel.js';
import { sincronizarCatalogo } from '../src/features/prices.js';
import { MODELO_VISAO, lerQuarto } from '../src/integrations/roomVision.js';
import { fakeContext } from './helpers.js';

const raro = (codigo: string, nome: string, preco: number) => ({ id: codigo, codigo, nome, preco }) as any;

function setup(resposta: object | null = null) {
  const h = fakeContext();
  sincronizarCatalogo(h.db, [raro('svnr_aus', 'Coala Australiano LTD', 400), raro('pillow*2', 'Almofada Vermelha', 4), raro('pillow*7', 'Almofada Roxa', 6)]);
  const create = vi.fn(async () => ({
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: JSON.stringify(resposta ?? {
      itens: [
        { codigo: 'svnr_aus', quantidade: 1, confianca: 'alta', onde: 'canto' },
        { codigo: 'pillow*2', quantidade: 10, confianca: 'alta', onde: 'grade' },
        { codigo: 'pillow*2', quantidade: 4, confianca: 'media', onde: 'grade, 2.ª página' },
        { codigo: 'inventado_123', quantidade: 2, confianca: 'baixa', onde: 'troféu azul' },
      ],
      nao_identificados: ['estátua dourada'],
      aviso: '',
    }) }],
  }));
  (h.ctx as any).visao = { beta: { messages: { create } } };
  h.settings.setMany({ room_reader_channel_id: 'canal-prints', staff_role_ids: 'staff' });
  return { ...h, create };
}

/** Mensagem no canal: por defeito, enviada pela Staff (s1) com o print e a menção ao membro u1. */
function mensagem(opts: Partial<{ channelId: string; bot: boolean; tipo: string | null; size: number; autor: string; staff: boolean; alvo: string | null; texto: string; membros: any[] }> = {}) {
  const editado = vi.fn(async () => undefined);
  const anexos = new Map(opts.tipo === null ? [] : [['a', { contentType: opts.tipo ?? 'image/png', size: opts.size ?? 1000, width: 1500, height: 700, url: 'https://cdn.discordapp.com/x.png' }]]);
  const alvo = opts.alvo === undefined ? 'u1' : opts.alvo;
  const staff = opts.staff ?? true;
  return {
    id: 'm1', channelId: opts.channelId ?? 'canal-prints', author: { id: opts.autor ?? 's1', bot: opts.bot ?? false }, attachments: anexos,
    content: opts.texto ?? (alvo ? `<@${alvo}>` : ''),
    mentions: { users: new Map(alvo && opts.texto === undefined ? [[alvo, { id: alvo, bot: false }]] : []) },
    member: { permissions: { has: () => false }, roles: { cache: { has: (r: string) => staff && r === 'staff' } } },
    guild: { members: { fetch: vi.fn(async () => new Map((opts.membros ?? []).map((m) => [m.id, m]))) } },
    reply: vi.fn(async () => ({ edit: editado })), editado,
  } as any;
}

afterEach(() => { _reiniciarEstado(); vi.unstubAllGlobals(); });

describe('leitura do print pela IA', () => {
  it('pede ao Claude com o catálogo em cache, só aceita códigos do catálogo e junta repetidos', async () => {
    const { db, create, ctx } = setup();
    const leitura = await lerQuarto((ctx as any).visao, catalogoParaIa(db), { data: Buffer.from('png'), mediaType: 'image/png' });
    const pedido = (create.mock.calls[0] as any)[0];
    expect(pedido.model).toBe(MODELO_VISAO);
    expect(pedido.fallbacks).toBe('default');
    expect(pedido.output_config.format.type).toBe('json_schema');
    expect(pedido.system[0].cache_control).toEqual({ type: 'ephemeral', ttl: '1h' });
    expect(pedido.system[0].text).toContain('svnr_aus | Coala Australiano LTD');
    expect(pedido.messages[0].content[0]).toMatchObject({ type: 'image', source: { type: 'base64', media_type: 'image/png' } });
    expect(leitura.itens.map((i) => [i.codigo, i.quantidade])).toEqual([['svnr_aus', 1], ['pillow*2', 14]]);
    expect(leitura.naoIdentificados).toEqual(['estátua dourada', 'troféu azul']);
  });

  it('recusa da IA vira um aviso, sem itens', async () => {
    const { db, ctx } = setup();
    (ctx as any).visao.beta.messages.create = vi.fn(async () => ({ stop_reason: 'refusal', content: [] }));
    const leitura = await lerQuarto((ctx as any).visao, catalogoParaIa(db), { data: Buffer.from('x'), mediaType: 'image/png' });
    expect(leitura).toMatchObject({ itens: [], aviso: expect.stringContaining('não quis') });
  });

  it('o lote 1 de um LTD vale o dobro', () => {
    const { db } = setup();
    const r = calcularQuarto(db, { itens: [{ codigo: 'svnr_aus', quantidade: 3, confianca: 'alta', onde: '', lote1: 1 }], naoIdentificados: [] });
    expect(r.total).toBe(1600);
    expect(r.linhas[0]).toMatchObject({ quantidade: 3, lote1: 1, subtotal: 1600 });
  });

  it('soma com os preços da tabela', () => {
    const { db } = setup();
    const r = calcularQuarto(db, { itens: [{ codigo: 'svnr_aus', quantidade: 1, confianca: 'alta', onde: '' }, { codigo: 'pillow*7', quantidade: 3, confianca: 'media', onde: '' }], naoIdentificados: [] });
    expect(r.total).toBe(418);
    expect(r.linhas[0]).toMatchObject({ item: 'Coala Australiano LTD', subtotal: 400 });
  });
});

describe('canal de avaliação por print', () => {
  it('responde com o valor estimado e o botão de conferir', async () => {
    const { ctx, db } = setup();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) })));
    const m = mensagem();
    await handleRoomMessage(ctx, m);
    expect(m.reply.mock.calls[0][0].content).toContain('Lendo o inventário de <@u1>');
    const cartao = m.editado.mock.calls[0][0];
    const embed = cartao.embeds[0].toJSON();
    expect(embed.title).toBe('💰 Valor estimado: 456 Reais');
    expect(embed.description).toContain('14× **Almofada Vermelha**');
    expect(cartao.allowedMentions).toEqual({ parse: [] });
    expect(cartao.components[0].toJSON().components[0].custom_id).toMatch(/^quarto:conferir:\d+$/);
    expect(db.prepare('SELECT total FROM quarto_leituras').all()).toEqual([{ total: 456 }]);
    // Já fica no /patrimonio do membro avaliado, com quem enviou o print.
    expect(db.prepare('SELECT user_id, total, origem, avaliado_por FROM patrimonio').all()).toEqual([{ user_id: 'u1', total: 456, origem: 'print', avaliado_por: 's1' }]);
  });

  it('manda à IA as dicas da comparação com os ícones', async () => {
    const { ctx, create } = setup();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) })));
    (ctx as any).icones = vi.fn(async () => [{ linha: 1, coluna: 1, candidatos: [{ codigo: 'svnr_aus', nota: 0.6 }] }]);
    await handleRoomMessage(ctx, mensagem());
    const textos = (create.mock.calls[0] as any)[0].messages[0].content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n');
    expect(textos).toContain('L1C1: Coala Australiano LTD [svnr_aus] 0.60');
  });

  it('aceita o print reencaminhado de outra conversa', async () => {
    const { ctx } = setup();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) })));
    const m = mensagem({ tipo: null });
    m.messageSnapshots = new Map([['s', { attachments: new Map([['a', { contentType: 'image/png', size: 1000, width: 1080, height: 1855, url: 'https://cdn.discordapp.com/y.png' }]]) }]]);
    await handleRoomMessage(ctx, m);
    expect(m.editado.mock.calls[0][0].embeds[0].toJSON().title).toBe('💰 Valor estimado: 456 Reais');
  });

  it('ignora outros canais, bots e mensagens sem imagem', async () => {
    const { ctx, create } = setup();
    for (const m of [mensagem({ channelId: 'outro' }), mensagem({ bot: true }), mensagem({ tipo: null }), mensagem({ tipo: 'application/pdf' })]) {
      await handleRoomMessage(ctx, m);
      expect(m.reply).not.toHaveBeenCalled();
    }
    expect(create).not.toHaveBeenCalled();
  });

  it('só a Staff envia, e tem de dizer de quem é o inventário', async () => {
    const { ctx, create } = setup();
    const membro = mensagem({ staff: false, autor: 'u1' }); await handleRoomMessage(ctx, membro);
    expect(membro.reply.mock.calls[0][0].content).toContain('Só a Staff');
    const semNome = mensagem({ alvo: null }); await handleRoomMessage(ctx, semNome);
    expect(semNome.reply.mock.calls[0][0].content).toContain('o membro a avaliar');
    expect(create).not.toHaveBeenCalled();
  });

  it('o membro pode vir pelo nick do Habblet ou pelo nome no Discord', async () => {
    const { ctx, db } = setup();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) })));
    db.prepare(`INSERT INTO habblet_links VALUES ('u7', 'Cobra', 'cobra', NULL, 'manual', 's', 1)`).run();
    const porNick = mensagem({ texto: 'cobra' }); await handleRoomMessage(ctx, porNick);
    expect(porNick.reply.mock.calls[0][0].content).toContain('<@u7>');
    _reiniciarEstado();
    const porNome = mensagem({ texto: 'LaFirma', membros: [{ id: 'u8', user: { username: 'lafirma', globalName: null }, displayName: 'LaFirma', nickname: null }] });
    await handleRoomMessage(ctx, porNome);
    expect(porNome.reply.mock.calls[0][0].content).toContain('<@u8>');
    expect(db.prepare('SELECT user_id FROM quarto_leituras ORDER BY id').all()).toEqual([{ user_id: 'u7' }, { user_id: 'u8' }]);
  });

  it('sem a chave da IA avisa; prints grandes, intervalo da Staff e 1 print por membro por dia', async () => {
    const { ctx, db } = setup();
    const semIa = { ...ctx, visao: null } as any;
    const a = mensagem(); await handleRoomMessage(semIa, a);
    expect(a.reply.mock.calls[0][0].content).toContain('ainda não está ativa');
    const grande = mensagem({ size: 6 * 1024 * 1024 }); await handleRoomMessage(ctx, grande);
    expect(grande.reply.mock.calls[0][0].content).toContain('5 MB');
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) })));
    await handleRoomMessage(ctx, mensagem(), 1_000_000);
    const logo = mensagem({ alvo: 'u3' }); await handleRoomMessage(ctx, logo, 1_010_000);
    expect(logo.reply.mock.calls[0][0].content).toContain('Espere');
    expect(MAX_POR_DIA).toBe(1);
    const deNovo = mensagem({ autor: 's2' }); await handleRoomMessage(ctx, deNovo, 1_100_000);
    expect(deNovo.reply.mock.calls[0][0].content).toContain('últimas 24 horas');
    const amanha = mensagem({ autor: 's2' }); await handleRoomMessage(ctx, amanha, 1_000_000 + 24 * 3600_000 + 1);
    expect(amanha.reply.mock.calls[0][0].content).toContain('Lendo o inventário');
    void db;
  });

  it('o botão carrega os raros no painel do /avaliar, só para o dono', async () => {
    const { ctx, db } = setup();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) })));
    const m = mensagem(); await handleRoomMessage(ctx, m);
    const customId = m.editado.mock.calls[0][0].components[0].toJSON().components[0].custom_id;
    const outro = { customId, user: { id: 'u9' }, reply: vi.fn(async () => undefined) } as any;
    await handleRoomButton(ctx, outro);
    expect(outro.reply.mock.calls[0][0].content).toContain('membro avaliado');
    const dono = { customId, user: { id: 'u1' }, reply: vi.fn(async () => undefined) } as any;
    await handleRoomButton(ctx, dono);
    expect(dono.reply.mock.calls[0][0].flags).toBe(64);
    expect(avaliarRascunho(db, 'u1').total).toBe(456);
    // O mesmo print não entra duas vezes.
    await handleRoomButton(ctx, { ...dono, reply: vi.fn(async () => undefined) });
    expect(avaliarRascunho(db, 'u1').total).toBe(456);
  });

  it('o /setup tem o canal_prints', () => {
    const setupCmd = commandsFor({ NOVAS_FERRAMENTAS: true }).find((c) => c.name === 'setup')!.toJSON();
    expect(setupCmd.options!.map((o) => o.name)).toContain('canal_prints');
  });
});
