import { describe, expect, it, vi } from 'vitest';
import { commands, commandsFor } from '../src/commands.js';
import {
  handleEvaluationButton, handleEvaluationResultModal, handleManualEvaluationCommand,
} from '../src/features/evaluation.js';
import {
  comPrecoAtual, definirPreco, encontrarPreco, getPreco, handlePriceCommand, historico, removerPreco, sincronizarCatalogo, valorReferencia,
} from '../src/features/prices.js';
import {
  contarTrocas, handleComplaintCommand, handleNickCommand, handleTradeCommand, ranking, registrarReclamacao, registrarTroca,
} from '../src/features/reputation.js';
import { handleSetupCommand } from '../src/features/setup.js';
import { catalogoParaIa } from '../src/features/roomReader.js';
import { getLink } from '../src/features/habbletLinks.js';
import { handleInteraction } from '../src/interactions.js';
import { chaveItem, limparTexto, sparkline, variacao } from '../src/lib/text.js';
import { fakeContext } from './helpers.js';

const DIA = 24 * 60 * 60_000;

function membro(id: string, opts: { staff?: boolean; admin?: boolean; roles?: string[] } = {}) {
  const roles = new Set([...(opts.roles ?? []), ...(opts.staff ? ['staff'] : [])]);
  return {
    id, displayName: `m${id}`, joinedTimestamp: 1_700_000_000_000, user: { displayAvatarURL: () => 'https://cdn/a.png' },
    permissions: { has: () => Boolean(opts.admin) },
    roles: { cache: { has: (r: string) => roles.has(r) }, add: vi.fn(async (r: string) => { roles.add(r); }), highest: { position: 99 } },
    send: vi.fn(async () => undefined),
  };
}

function comando(opts: Record<string, unknown>, extra: Partial<{ member: any; sub: string; userId: string; members: Map<string, any> }> = {}) {
  const userId = extra.userId ?? 'u1';
  const members = extra.members ?? new Map();
  const get = (n: string) => (n in opts ? opts[n] : null);
  return {
    user: { id: userId, bot: false, username: 'u', displayAvatarURL: () => 'https://cdn/a.png' },
    member: extra.member ?? membro(userId),
    guildId: 'g',
    guild: { name: 'Império', members: { fetch: vi.fn(async (id: string) => members.get(id) ?? null), cache: members, me: { roles: { highest: { position: 99 } } } }, roles: { cache: new Map() } },
    options: {
      getSubcommand: () => extra.sub,
      getString: (n: string) => get(n), getNumber: (n: string) => get(n), getInteger: (n: string) => get(n),
      getUser: (n: string) => get(n), getChannel: (n: string) => get(n), getRole: (n: string) => get(n), getAttachment: (n: string) => get(n),
    },
    reply: vi.fn(async () => undefined),
    showModal: vi.fn(async () => undefined),
    deferReply: vi.fn(async () => undefined),
    editReply: vi.fn(async () => undefined),
    followUp: vi.fn(async () => undefined),
  } as any;
}
const user = (id: string) => ({ id, bot: false, username: id });
const resposta = (i: any) => i.reply.mock.calls[0][0];

describe('textos e minigráfico', () => {
  it('tira menções e markdown do texto livre', () => {
    expect(limparTexto('**oi** <@123> @everyone `x` <#9> __ok__', 100)).toBe('oi everyone x ok');
  });
  it('nome do item sem diferença de maiúsculas nem espaços extras', () => {
    expect(chaveItem('  Trono   VIKING ')).toBe('trono viking');
  });
  it('minigráfico em blocos', () => {
    expect(sparkline([1, 2, 3, 4, 5, 6, 7, 8])).toBe('▁▂▃▄▅▆▇█');
    expect(sparkline([5, 5, 5])).toBe('▄▄▄');
  });
  it('alta, baixa e estável', () => {
    expect(variacao(10, 12).tendencia).toBe('alta');
    expect(variacao(10, 8)).toEqual({ percentual: -20, tendencia: 'baixa' });
    expect(variacao(100, 100.5).tendencia).toBe('estável');
  });
});

describe('tabela de preços', () => {
  it('definir muda o valor atual e só acrescenta ao histórico', () => {
    const { db } = fakeContext();
    definirPreco(db, 'Trono', 10, 's', 1000);
    definirPreco(db, '  TRONO ', 12, 's', 2000);
    expect(getPreco(db, 'trono')).toMatchObject({ item: 'Trono', valor: 12, atualizado_por: 's' });
    expect(historico(db, 'Trono').map((h) => h.valor)).toEqual([10, 12]);
  });

  it('variação contra 30 dias atrás, ou contra o registo mais antigo', () => {
    const { db } = fakeContext();
    const now = 100 * DIA;
    definirPreco(db, 'Trono', 5, 's', now - 60 * DIA);
    definirPreco(db, 'Trono', 8, 's', now - 40 * DIA);
    definirPreco(db, 'Trono', 10, 's', now - 5 * DIA);
    expect(valorReferencia(db, 'Trono', now)?.valor).toBe(8);
    definirPreco(db, 'Sofá', 3, 's', now - 2 * DIA);
    expect(valorReferencia(db, 'Sofá', now)?.valor).toBe(3);
  });

  it('remover esconde o item, mas o histórico fica', () => {
    const { db } = fakeContext();
    definirPreco(db, 'Trono', 10, 's');
    expect(removerPreco(db, 'TRONO')).toBe(true);
    expect(getPreco(db, 'Trono')).toBeUndefined();
    expect(historico(db, 'Trono')).toHaveLength(1);
  });

  it('o catálogo entra uma vez; a staff manda até o catálogo mudar', () => {
    const { db } = fakeContext();
    const raro = (codigo: string, nome: string, preco: number) => ({ id: codigo, codigo, nome, preco, imagem: '', ltd: false, lotes: null, categoria: null, subcategoria: null, adicionado_em: null, atualizado_em: null, manual: false }) as any;
    expect(sincronizarCatalogo(db, [raro('fan', 'Ventilador', 2), raro('fita1', 'Fita Adesiva', 1), raro('fita2', 'Fita Adesiva', 1)])).toEqual({ novos: 3, atualizados: 0 });
    expect(getPreco(db, 'Fita Adesiva (fita2)')).toBeDefined();
    definirPreco(db, 'Ventilador', 5, 'staff');
    expect(sincronizarCatalogo(db, [raro('fan', 'Ventilador', 2)])).toEqual({ novos: 0, atualizados: 0 });
    expect(getPreco(db, 'Ventilador')!.valor).toBe(5);
    expect(sincronizarCatalogo(db, [raro('fan', 'Ventilador', 3)])).toEqual({ novos: 0, atualizados: 1 });
    expect(getPreco(db, 'Ventilador')!.valor).toBe(3);
    removerPreco(db, 'Ventilador');
    sincronizarCatalogo(db, [raro('fan', 'Ventilador', 4)]);
    expect(getPreco(db, 'Ventilador')).toBeUndefined();
  });

  it('o /procurar-raro usa o valor da tabela', () => {
    const { db } = fakeContext();
    sincronizarCatalogo(db, [{ id: 'x', codigo: 'fan', nome: 'Ventilador', preco: 2 } as any]);
    definirPreco(db, 'Ventilador', 7.5, 'staff');
    expect(comPrecoAtual(db, { id: 'x', name: 'Ventilador', aliases: ['fan'], average_price: '2 Reais', extra: {} } as any).average_price).toBe('7,50 Reais');
  });

  it('encontra por nome exato, por código ou por um nome parecido sem dúvida', () => {
    const { db } = fakeContext();
    sincronizarCatalogo(db, [{ id: 'a', codigo: 'vikings_throne', nome: 'Trono Viking', preco: 4 }, { id: 'b', codigo: 'rare_fan*8', nome: 'Ventilador Turquesa', preco: 3 }] as any);
    expect(encontrarPreco(db, 'trono viking')?.item).toBe('Trono Viking');
    expect(encontrarPreco(db, 'RARE_FAN*8')?.item).toBe('Ventilador Turquesa');
    expect(encontrarPreco(db, 'ventilador turq')?.item).toBe('Ventilador Turquesa');
    expect(encontrarPreco(db, 'dragão')).toBeUndefined();
  });

  it('só a staff define e remove; valores inválidos são recusados', async () => {
    const { ctx } = fakeContext();
    ctx.settings.setMany({ staff_role_ids: 'staff' });
    const naoStaff = comando({ item: 'Trono', valor: 10 }, { sub: 'definir' });
    await handlePriceCommand(ctx, naoStaff);
    expect(resposta(naoStaff)).toMatchObject({ content: 'Só a staff pode usar este comando.', flags: 64 });
    const longo = comando({ item: 'x'.repeat(81), valor: 10 }, { sub: 'definir', member: membro('u1', { staff: true }) });
    await handlePriceCommand(ctx, longo);
    expect(resposta(longo).content).toContain('80 caracteres');
    const ok = comando({ item: 'Trono', valor: 10 }, { sub: 'definir', member: membro('u1', { staff: true }) });
    await handlePriceCommand(ctx, ok);
    expect(getPreco(ctx.db, 'trono')?.valor).toBe(10);
    const ver = comando({ item: 'trono' }, { sub: 'ver' });
    await handlePriceCommand(ctx, ver);
    const embed = resposta(ver).embeds[0].toJSON();
    expect(embed.fields.map((f: any) => f.name)).toContain('Valor atual');
  });

  it('um raro LTD do Habblet ainda sem valor entra com o código e passa a ser lido nos prints', async () => {
    const { ctx } = fakeContext();
    ctx.settings.setMany({ staff_role_ids: 'staff' });
    const staff = membro('u1', { staff: true });
    await handlePriceCommand(ctx, comando({ item: 'lancha de luxo ltd', valor: 40 }, { sub: 'definir', member: staff }));
    expect(getPreco(ctx.db, 'Lancha de Luxo LTD')).toMatchObject({ codigo: 'Habblet_boat26', valor: 40 });
    // Pelo código também; um nome parecido com outro raro não o troca.
    sincronizarCatalogo(ctx.db, [{ id: 't', codigo: 'totem_whth', nome: 'Totem Lendário Lunático', preco: 9 }] as any);
    await handlePriceCommand(ctx, comando({ item: 'totem_wht', valor: 12 }, { sub: 'definir', member: staff }));
    expect(getPreco(ctx.db, 'Totem do Fogo Lunático')).toMatchObject({ codigo: 'totem_wht', valor: 12 });
    expect(getPreco(ctx.db, 'Totem Lendário Lunático')!.valor).toBe(9);
    expect(catalogoParaIa(ctx.db).map((c) => c.codigo)).toEqual(expect.arrayContaining(['Habblet_boat26', 'totem_wht']));
  });
});

describe('avaliação manual', () => {
  it('sem canal_avaliacoes diz o que falta configurar', async () => {
    const { ctx } = fakeContext();
    const i = comando({});
    await handleManualEvaluationCommand(ctx, i);
    expect(resposta(i).content).toContain('`canal_avaliacoes` e `canal_logs`');
    expect(i.showModal).not.toHaveBeenCalled();
  });

  it('só a staff avalia, e só uma vez; o membro recebe o resultado e fica no patrimônio', async () => {
    const { ctx } = fakeContext();
    ctx.settings.setMany({ staff_role_ids: 'staff' });
    const send = vi.fn(async () => undefined);
    (ctx.client.users.fetch as any) = vi.fn(async (id: string) => ({ id, send }));
    ctx.db.prepare(`INSERT INTO avaliacoes_manuais (id, user_id, observacoes, criado_em) VALUES (7, 'autor', 'quarto', 1)`).run();
    const botao = (member: any) => ({ customId: 'avaliacao:avaliar:7', member, user: { id: member.id }, reply: vi.fn(async () => undefined), showModal: vi.fn(async () => undefined) }) as any;
    const naoStaff = botao(membro('x'));
    await handleEvaluationButton(ctx, naoStaff);
    expect(naoStaff.reply.mock.calls[0][0].content).toBe('Só a staff pode avaliar pedidos.');
    const staff = botao(membro('s', { staff: true }));
    await handleEvaluationButton(ctx, staff);
    expect(staff.showModal).toHaveBeenCalledOnce();

    const modal = () => ({
      customId: 'avaliacao:resultado:7', member: membro('s', { staff: true }), user: { id: 's' },
      fields: { getTextInputValue: (n: string) => (n === 'total' ? '1.250,5' : 'bom inventário') },
      reply: vi.fn(async () => undefined), deferReply: vi.fn(async function (this: any) { this.deferred = true; }), editReply: vi.fn(async () => undefined), followUp: vi.fn(async () => undefined),
      message: { embeds: [{ description: '**Autor:** <@autor>' }], edit: vi.fn(async () => undefined) },
    }) as any;
    const primeiro = modal();
    await handleEvaluationResultModal(ctx, primeiro);
    expect(send).toHaveBeenCalledOnce();
    expect(ctx.db.prepare('SELECT total, origem, avaliado_por FROM patrimonio').all()).toEqual([{ total: 1250.5, origem: 'manual', avaliado_por: 's' }]);
    expect(primeiro.message.edit.mock.calls[0][0].components).toEqual([]);
    const segundo = modal();
    await handleEvaluationResultModal(ctx, segundo);
    expect(segundo.reply.mock.calls[0][0].content).toBe('Este pedido já foi avaliado.');
  });
});

describe('reputação', () => {
  it('/nick definir: nick único e não sobrepõe uma conta confirmada pela staff', async () => {
    const { ctx } = fakeContext();
    const a = comando({ texto: 'Cobra' }, { userId: 'a' });
    await handleNickCommand(ctx, a);
    expect(getLink(ctx.db, 'a')).toMatchObject({ habblet_name: 'Cobra', method: 'declarado' });
    const b = comando({ texto: 'cobra' }, { userId: 'b' });
    await handleNickCommand(ctx, b);
    expect(resposta(b).content).toContain('já está vinculado a outro membro');
    ctx.db.prepare(`INSERT INTO habblet_links VALUES ('c', 'Real', 'real', NULL, 'manual', 's', 1)`).run();
    const c = comando({ texto: 'Outro' }, { userId: 'c' });
    await handleNickCommand(ctx, c);
    expect(resposta(c).content).toContain('já foi confirmado pela staff');
    const invalido = comando({ texto: 'com espaço' }, { userId: 'd' });
    await handleNickCommand(ctx, invalido);
    expect(resposta(invalido).flags).toBe(64);
  });

  it('ranking por trocas, empate desfeito por menos reclamações', () => {
    const { db } = fakeContext();
    registrarTroca(db, 'a', 'b', 'x', 's');
    registrarTroca(db, 'a', 'c', 'x', 's');
    registrarTroca(db, 'b', 'c', 'x', 's');
    registrarReclamacao(db, 'b', 'atrasou', 's');
    expect(ranking(db).map((l) => l.user_id)).toEqual(['a', 'c', 'b']);
  });

  it('/troca registrar: só staff, pede canal_logs, dá o cargo ao chegar ao mínimo e avisa por DM', async () => {
    const { ctx, audit } = fakeContext();
    const a = membro('a');
    const members = new Map([['a', a], ['b', membro('b')]]);
    (ctx.client.guilds.cache.get('1') as any).members = { fetch: vi.fn(async (id: string) => members.get(id)) };
    (ctx.client.guilds.cache.get('1') as any).roles = { cache: new Map([['conf', { name: 'Negociante Confiável' }]]) };
    (ctx.client.guilds.cache.get('1') as any).name = 'Império';
    ctx.settings.setMany({ staff_role_ids: 'staff' });
    const staff = membro('s', { staff: true });
    const troca = () => comando({ a: user('a'), b: user('b'), item: '**Trono** <@1>' }, { member: staff, userId: 's' });

    const semStaff = comando({ a: user('a'), b: user('b'), item: 'x' });
    await handleTradeCommand(ctx, semStaff);
    expect(resposta(semStaff).content).toBe('Só a staff pode registrar trocas.');
    const semLogs = troca();
    await handleTradeCommand(ctx, semLogs);
    expect(resposta(semLogs).content).toContain('`canal_logs`');

    ctx.settings.setMany({ logs_channel_id: 'logs', trust_role_id: 'conf', trades_for_trust: '2' });
    await handleTradeCommand(ctx, troca());
    expect(a.roles.add).not.toHaveBeenCalled();
    const segunda = troca();
    await handleTradeCommand(ctx, segunda);
    expect(contarTrocas(ctx.db, 'a')).toBe(2);
    expect(a.roles.add).toHaveBeenCalledWith('conf', expect.any(String));
    expect(a.send).toHaveBeenCalledOnce();
    expect(resposta(segunda).content).toContain('↔');
    expect(resposta(segunda).content).toContain('Trono');
    expect(resposta(segunda).content).not.toContain('<@1>');
    // Nos logs, só IDs do Discord.
    const log = (audit.log.mock.calls as any[]).find((c) => c[0] === 'Troca registrada');
    expect(log[2][0][1]).toContain('`a`');
    // Terceira troca: já tem o cargo, nada de novo.
    await handleTradeCommand(ctx, troca());
    expect(a.roles.add).toHaveBeenCalledOnce();
  });

  it('/reclamacao add é só da staff e responde em privado', async () => {
    const { ctx } = fakeContext();
    ctx.settings.setMany({ staff_role_ids: 'staff', logs_channel_id: 'logs' });
    const i = comando({ membro: user('b'), motivo: 'não entregou' }, { member: membro('s', { staff: true }) });
    await handleComplaintCommand(ctx, i);
    expect(resposta(i).flags).toBe(64);
    expect(ctx.db.prepare('SELECT user_id, motivo FROM reclamacoes').all()).toEqual([{ user_id: 'b', motivo: 'não entregou' }]);
  });
});

describe('/setup', () => {
  it('só administradores; cargo_staff acrescenta sem apagar os outros', async () => {
    const { ctx } = fakeContext();
    ctx.settings.setMany({ staff_role_ids: 'direcao,adm' });
    const naoAdmin = comando({ canal_logs: { id: 'c1' } });
    await handleSetupCommand(ctx, naoAdmin);
    expect(resposta(naoAdmin).content).toBe('Só administradores podem usar o /setup.');
    const admin = comando({ canal_logs: { id: 'c1' }, canal_avaliacoes: { id: 'c2' }, cargo_staff: { id: 'mod' }, remover_cargo_staff: { id: 'adm' }, trocas_para_verificado: 3 }, { member: membro('u1', { admin: true }) });
    await handleSetupCommand(ctx, admin);
    expect(ctx.settings.get('logs_channel_id')).toBe('c1');
    expect(ctx.settings.get('evaluation_channel_id')).toBe('c2');
    expect(ctx.settings.ids('staff_role_ids')).toEqual(['direcao', 'mod']);
    expect(ctx.settings.get('trades_for_trust')).toBe('3');
  });
});

describe('servidor de testes', () => {
  it('os comandos novos só entram com NOVAS_FERRAMENTAS', () => {
    expect(commandsFor({ NOVAS_FERRAMENTAS: false }).map((c) => c.name)).toEqual(commands.map((c) => c.name));
    const novos = commandsFor({ NOVAS_FERRAMENTAS: true }).map((c) => c.name);
    expect(novos).toEqual(expect.arrayContaining(['setup', 'nick', 'perfil', 'ranking', 'troca', 'reclamacao', 'preco', 'avaliar', 'avaliar_manual', 'patrimonio', 'ajuda']));
    expect(novos.filter((n) => n === 'perfil')).toHaveLength(1);
    for (const c of commandsFor({ NOVAS_FERRAMENTAS: true })) expect(() => c.toJSON()).not.toThrow();
  });

  it('com a chave desligada, o bot ignora os comandos novos', async () => {
    const { ctx } = fakeContext();
    (ctx.env as any).NOVAS_FERRAMENTAS = false;
    const i = { ...comando({}, { member: membro('u1', { admin: true }) }), commandName: 'setup', guildId: '1', inCachedGuild: () => true, isChatInputCommand: () => true };
    await handleInteraction(ctx, i);
    expect(i.reply).not.toHaveBeenCalled();
  });
});
