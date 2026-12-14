import { describe, expect, it, vi } from 'vitest';
import { commands } from '../src/commands.js';
import { handleAnnouncementModal } from '../src/features/announcements.js';
import { syncNews } from '../src/features/news.js';
import { publishPossibleRare, renderPossibleRare, syncPossibleRares, handleVoteButton, voteSummary } from '../src/features/possibleRares.js';
import { renderRare } from '../src/features/rareSearch.js';
import { gameName, ticketChannelName, handleChannelDeleted, handleMediatorModal, handleTicketButton, handleTicketCategorySelect, handleTicketServiceSelect, ticketOverwrites } from '../src/features/tickets.js';
import { aplicarAjustesOficiais, GUILD_OFICIAL } from '../src/features/ajustesOficiais.js';
import { getMeta, setMeta } from '../src/db.js';
import { renderTranscriptHtml } from '../src/features/transcript.js';
import { handleVerificationButton, handleVerificationMessage } from '../src/features/verification.js';
import { handleMemberJoin } from '../src/features/welcome.js';
import type { PossibleRare, SiteApi } from '../src/integrations/site.js';
import { fakeChannel, fakeContext } from './helpers.js';

/** A verificação agora só aceita prints dentro do ticket de verificação da própria pessoa. */
function inTicket(h: { db: any }, msg: any) {
  const ch = `t-${msg.member?.id ?? 'x'}`;
  msg.channelId = ch;
  if (msg.member && !h.db.prepare('SELECT 1 FROM tickets WHERE channel_id = ?').get(ch)) {
    h.db.prepare("INSERT INTO tickets (user_id, category, channel_id, opened_at) VALUES (?, 'verify', ?, ?)").run(msg.member.id, ch, Date.now());
  }
  return msg;
}

const rare = (id: string, votes = { likes: 3, dislikes: 1 }): PossibleRare => ({
  id, name: `Raro ${id}`, image_url: 'https://a.b/i.png', category: 'Decoração', description: 'Desc', url: 'https://a.b/r', published_at: undefined, votes, extra: { Lote: 2 },
});

function fakeSite(items: PossibleRare[]): SiteApi {
  return {
    listRares: vi.fn(), getRare: vi.fn(),
    listPossibleRares: vi.fn(async () => items),
    getPossibleRare: vi.fn(async (id: string) => items.find((i) => i.id === id)!),
    vote: vi.fn(),
  } as unknown as SiteApi;
}

function member(id: string, roles: string[] = [], opts: Record<string, unknown> = {}) {
  return {
    id,
    user: { id, tag: `${id}#0` },
    displayName: id,
    kickable: true,
    manageable: true,
    roles: { cache: new Map(roles.map((r) => [r, {}])), add: vi.fn(async () => undefined) },
    permissions: { has: () => false },
    displayAvatarURL: () => 'https://a.b/avatar.png',
    kick: vi.fn(async () => undefined),
    send: vi.fn(async () => undefined),
    setNickname: vi.fn(async () => undefined),
    toString: () => `<@${id}>`,
    ...opts,
  };
}

describe('comandos', () => {
  it('as definições são válidas para o Discord', () => {
    expect(commands.map((c) => c.toJSON().name)).toEqual(['vincular', 'meunick', 'darnick', 'atualizacao', 'atualizar-nicks', 'anuncio', 'procurar-raro', 'perfil', 'verificacao', 'kickar', 'mutar', 'dar-ponto', 'resetar-ranking']);
  });
});

describe('boas-vindas', () => {
  it('menciona o membro, indica a verificação e mostra data e total', async () => {
    const channel = fakeChannel('w');
    const { ctx, settings } = fakeContext({ channels: [channel] });
    settings.setMany({ welcome_channel_id: 'w', verification_channel_id: 'v' });
    await handleMemberJoin(ctx, { ...member('u1'), joinedTimestamp: 1_800_000_000_000, guild: { name: 'Império', memberCount: 1234 } } as never);
    const sent = channel.sent[0];
    const embed = sent.embeds[0].toJSON();
    expect(sent.content).toBe('<@u1>');
    expect(sent.allowedMentions).toEqual({ users: ['u1'] });
    expect(embed.description).toContain('<#v>');
    expect(embed.fields.map((f: any) => f.name)).toEqual(['Utilizador', 'Data de entrada', 'Membros']);
  });
  it('sem canal configurado não faz nada', async () => {
    const { ctx } = fakeContext();
    await expect(handleMemberJoin(ctx, member('u1') as never)).resolves.toBeUndefined();
  });
});

describe('verificação', () => {
  const image = { contentType: 'image/png', url: 'https://cdn.discordapp.com/x.png' };
  function setup() {
    const channel = fakeChannel('v');
    const h = fakeContext({ channels: [channel] });
    h.settings.setMany({ verification_channel_id: 'v', verified_role_ids: 'm,ver', staff_role_ids: 'staff' });
    return { ...h, channel };
  }
  const message = (m: any, content: string, attachments: any[] = [image], id = 'src') => ({
    id, content, channelId: 'v', member: m, author: { bot: false },
    attachments: { find: (fn: any) => attachments.find(fn) },
    reply: vi.fn(async (_payload: any) => ({ id: 'card', delete: vi.fn(async () => undefined) })),
  });
  const button = (customId: string, m: any, target: any) => {
    const i: any = {
      customId, member: m, user: { id: m.id, tag: `${m.id}#0`, toString: () => `<@${m.id}>` },
      guild: { members: { fetch: vi.fn(async () => target) }, roles: { cache: new Map([['m', { name: 'Membro' }], ['ver', { name: 'Verificado' }]]) } },
      reply: vi.fn(async () => undefined), deferReply: vi.fn(async () => undefined), editReply: vi.fn(async () => undefined),
      update: vi.fn(async () => undefined), showModal: vi.fn(async () => undefined),
    };
    return i;
  };
  const pendingId = async (h: ReturnType<typeof setup>, target: any) => {
    await handleVerificationMessage(h.ctx, inTicket(h, message(target, 'Rei <@&123>')) as never);
    return (h.db.prepare('SELECT id FROM verifications').get() as { id: number }).id;
  };

  it('print + nickname cria um pedido para a staff com botões', async () => {
    const h = setup();
    const target = member('u1');
    const msg = message(target, 'Nick: Rei');
    await handleVerificationMessage(h.ctx, inTicket(h, msg) as never);
    const row = h.db.prepare('SELECT * FROM verifications').get() as any;
    expect(row).toMatchObject({ user_id: 'u1', nickname: 'Rei', status: 'pending', card_message_id: 'card' });
    const card = msg.reply.mock.calls[0]![0] as any;
    expect(card.components[0].toJSON().components.map((c: any) => c.label)).toEqual(['Aprovar', 'Rejeitar', 'Alterar nick']);
  });
  it('falta de print ou nickname gera aviso e não cria pedido', async () => {
    const h = setup();
    const noImage = message(member('u1'), 'Rei', []);
    await handleVerificationMessage(h.ctx, inTicket(h, noImage) as never);
    expect((noImage.reply.mock.calls[0]![0] as any).content).toContain('o print');
    const noNick = message(member('u1'), '<@&123>');
    await handleVerificationMessage(h.ctx, inTicket(h, noNick) as never);
    expect((noNick.reply.mock.calls[0]![0] as any).content).toContain('o nickname');
    expect(h.db.prepare('SELECT count(*) c FROM verifications').get()).toEqual({ c: 0 });
  });
  it('ignora staff, membros já verificados, bots e outros canais', async () => {
    const h = setup();
    await handleVerificationMessage(h.ctx, inTicket(h, message(member('s', ['staff']), 'Rei')) as never);
    await handleVerificationMessage(h.ctx, inTicket(h, message(member('v', ['m', 'ver']), 'Rei')) as never);
    await handleVerificationMessage(h.ctx, { ...message(member('b'), 'Rei'), author: { bot: true } } as never);
    await handleVerificationMessage(h.ctx, { ...message(member('o'), 'Rei'), channelId: 'outro' } as never);
    expect(h.db.prepare('SELECT count(*) c FROM verifications').get()).toEqual({ c: 0 });
  });
  it('um novo envio substitui o anterior', async () => {
    const h = setup();
    const target = member('u1');
    await handleVerificationMessage(h.ctx, inTicket(h, message(target, 'Rei')) as never);
    await handleVerificationMessage(h.ctx, inTicket(h, message(target, 'Rei2', [image], 'src2')) as never);
    const rows = h.db.prepare('SELECT status, nickname FROM verifications ORDER BY id').all();
    expect(rows).toEqual([{ status: 'superseded', nickname: 'Rei' }, { status: 'pending', nickname: 'Rei2' }]);
  });
  it('quem não é staff não pode aprovar', async () => {
    const h = setup();
    const target = member('u1');
    const id = await pendingId(h, target);
    const i = button(`verify:approve:${id}`, member('intruso'), target);
    await handleVerificationButton(h.ctx, i);
    expect(target.roles.add).not.toHaveBeenCalled();
    expect(i.reply.mock.calls[0][0].content).toContain('staff');
  });
  it('aprovar atribui os cargos, regista nos logs e não repete em duplo clique', async () => {
    const h = setup();
    const target = member('u1');
    const id = await pendingId(h, target);
    const staff = member('s', ['staff']);
    await handleVerificationButton(h.ctx, button(`verify:approve:${id}`, staff, target));
    expect(target.roles.add).toHaveBeenCalledTimes(1);
    expect((target.roles.add.mock.calls[0] as any[])[0]).toEqual(['m', 'ver']);
    expect(h.db.prepare('SELECT status, decided_by FROM verifications').get()).toEqual({ status: 'approved', decided_by: 's' });
    const log = h.audit.log.mock.calls[0] as any[];
    expect(log[0]).toBe('Verificação aprovada');
    expect(JSON.stringify(log[2])).toContain('Membro + Verificado');
    // A aprovação em si não falha. Aqui só o fecho do ticket regista erro, porque o teste não tem canal de transcripts.
    expect(h.audit.error.mock.calls.map((c: any[]) => c[0])).toEqual(['ticket-close:1']);
    expect(h.db.prepare('SELECT status FROM tickets').get()).toEqual({ status: 'open' });
    await handleVerificationButton(h.ctx, button(`verify:approve:${id}`, staff, target));
    expect(target.roles.add).toHaveBeenCalledTimes(1);
  });
  it('falha nos cargos deixa o pedido pendente e regista o erro', async () => {
    const h = setup();
    const target = member('u1');
    target.roles.add.mockRejectedValueOnce(new Error('Missing Permissions'));
    const id = await pendingId(h, target);
    const i = button(`verify:approve:${id}`, member('s', ['staff']), target);
    await handleVerificationButton(h.ctx, i);
    expect(h.db.prepare('SELECT status FROM verifications').get()).toEqual({ status: 'pending' });
    expect(h.audit.error).toHaveBeenCalled();
  });
  it('rejeitar pede confirmação antes de expulsar', async () => {
    const h = setup();
    const target = member('u1');
    const id = await pendingId(h, target);
    const staff = member('s', ['staff']);
    const ask = button(`verify:reject:${id}`, staff, target);
    await handleVerificationButton(h.ctx, ask);
    expect(target.kick).not.toHaveBeenCalled();
    expect(ask.reply.mock.calls[0][0].components).toHaveLength(1);
    await handleVerificationButton(h.ctx, button('verify:reject-cancel', staff, target));
    expect(target.kick).not.toHaveBeenCalled();
    await handleVerificationButton(h.ctx, button(`verify:reject-confirm:${id}`, staff, target));
    expect(target.kick).toHaveBeenCalledTimes(1);
    expect(target.send).toHaveBeenCalled();
    expect(h.db.prepare('SELECT status FROM verifications').get()).toEqual({ status: 'rejected' });
    expect((h.audit.log.mock.calls[0] as any[])[0]).toContain('rejeitada');
  });
  it('utilizador que o bot não pode expulsar continua pendente', async () => {
    const h = setup();
    const target = member('u1', [], { kickable: false });
    const id = await pendingId(h, target);
    const i = button(`verify:reject-confirm:${id}`, member('s', ['staff']), target);
    await handleVerificationButton(h.ctx, i);
    expect(target.kick).not.toHaveBeenCalled();
    expect(h.db.prepare('SELECT status FROM verifications').get()).toEqual({ status: 'pending' });
  });
});

describe('anúncios', () => {
  it('formulário expirado não publica', async () => {
    const channel = fakeChannel('a');
    const { ctx, settings } = fakeContext({ channels: [channel] });
    settings.setMany({ staff_role_ids: 'staff' });
    const i: any = {
      customId: 'announce:desconhecido', member: member('s', ['staff']), user: { tag: 's#0' },
      deferReply: vi.fn(async () => undefined), editReply: vi.fn(async () => undefined),
    };
    await handleAnnouncementModal(ctx, i);
    expect(i.editReply.mock.calls[0][0]).toContain('expirou');
    expect(channel.send).not.toHaveBeenCalled();
  });
});

describe('tickets', () => {
  function setup(transcriptOk = true) {
    const ticket = fakeChannel('t1');
    const transcripts = fakeChannel('tr');
    if (!transcriptOk) transcripts.send.mockRejectedValue(new Error('sem permissão'));
    const h = fakeContext({ channels: [ticket, transcripts] });
    h.settings.setMany({ transcripts_channel_id: 'tr', ticket_staff_role_ids: 'staff' });
    const page = new Map();
    Object.assign(page, { last: () => undefined });
    ticket.messages.fetch.mockResolvedValue(page);
    h.db.prepare(`INSERT INTO tickets (id, user_id, category, channel_id, opened_at) VALUES (1, 'u1', 'help', 't1', 1000)`).run();
    return { ...h, ticket, transcripts };
  }
  const button = (customId: string, m: any) => ({
    customId, member: m, user: { id: m.id, tag: `${m.id}#0`, toString: () => `<@${m.id}>` },
    reply: vi.fn(async () => undefined), update: vi.fn(async () => undefined), editReply: vi.fn(async () => undefined),
  }) as any;

  it('o nome do canal usa o nick do jogo, não o usuário do Discord', () => {
    const h = setup();
    const user = { id: 'u9', username: 'discord_user' };
    expect(gameName(h.ctx, user, null)).toBe('discord_user');
    expect(gameName(h.ctx, user, { nickname: 'ApelidoServidor' })).toBe('ApelidoServidor');
    h.db.prepare(`INSERT INTO habblet_links (discord_id, habblet_name, habblet_name_key, method, linked_at) VALUES ('u9', 'Rei.Cobrita', 'rei.cobrita', 'print', 1)`).run();
    expect(gameName(h.ctx, user, { nickname: 'ApelidoServidor' })).toBe('Rei.Cobrita');
    expect(ticketChannelName(7, 'Rei.Cobrita')).toBe('ticket-0007-rei-cobrita');
  });
  it('Mediador: pede os dados, abre com os mediadores e junta a outra parte', async () => {
    const h = setup();
    h.db.prepare(`UPDATE tickets SET status = 'closed'`).run();
    h.settings.setMany({ mediator_role_ids: 'med' });
    const pick = { values: ['mediator'], showModal: vi.fn(async () => undefined), update: vi.fn(async () => undefined) } as any;
    await handleTicketCategorySelect(h.ctx, pick);
    expect(pick.showModal).toHaveBeenCalledOnce();
    expect(pick.update).not.toHaveBeenCalled();

    const novo = fakeChannel('med1');
    const create = vi.fn(async () => novo);
    const partner = { id: '222222222222222222', user: { username: 'joao', tag: 'joao#0', bot: false }, displayName: 'João', nickname: null, toString: () => '<@222222222222222222>' };
    const values: Record<string, string> = { raro: 'Trono do Dragão', outra: '<@222222222222222222>', valor: '150c' };
    const modal = {
      user: { id: 'u1', tag: 'u1#0', username: 'u1', toString: () => '<@u1>' }, guildId: '1',
      guild: { channels: { create }, members: { fetch: vi.fn(async () => partner), search: vi.fn() } },
      fields: { getTextInputValue: (k: string) => values[k]! },
      deferReply: vi.fn(async () => undefined), editReply: vi.fn(async () => undefined),
    } as any;
    await handleMediatorModal(h.ctx, modal);
    const opts = (create.mock.calls[0] as any[])[0];
    expect(opts.name).toMatch(/^mediacao-/);
    expect(opts.permissionOverwrites.map((o: any) => o.id)).toEqual(['1', expect.any(String), 'u1', 'med', '222222222222222222']);
    const sent = novo.sent[0];
    expect(sent.content).toContain('<@222222222222222222>');
    expect(sent.content).toContain('<@&med>');
    expect(JSON.stringify(sent.embeds[0].toJSON().fields)).toContain('Trono do Dragão');
    expect(h.db.prepare(`SELECT category FROM tickets WHERE status = 'open'`).get()).toEqual({ category: 'mediator' });
    // Os mediadores podem fechar o ticket de mediação.
    const id = (h.db.prepare(`SELECT id FROM tickets WHERE status = 'open'`).get() as any).id;
    const close = button(`ticket:close:${id}`, member('m', ['med']));
    await handleTicketButton(h.ctx, close);
    expect(close.reply.mock.calls[0][0].content).toContain('Fechar este ticket');
  });

  it('o canal só é visível para quem abriu, staff e bot', () => {
    const list = ticketOverwrites('guild', 'bot', 'u1', ['staff']) as any[];
    expect(list.map((o) => o.id)).toEqual(['guild', 'bot', 'u1', 'staff']);
    expect(list[0].deny).toBeDefined();
    expect(list[0].allow).toBeUndefined();
  });
  it('membros não podem fechar', async () => {
    const h = setup();
    const i = button('ticket:close:1', member('u1'));
    await handleTicketButton(h.ctx, i);
    expect(i.reply.mock.calls[0][0].content).toContain('staff');
    expect(h.ticket.delete).not.toHaveBeenCalled();
  });
  it('fechar envia o transcript primeiro e só depois elimina o canal', async () => {
    const h = setup();
    const staff = member('s', ['staff']);
    await handleTicketButton(h.ctx, button('ticket:close-confirm:1', staff));
    expect(h.transcripts.send).toHaveBeenCalledTimes(1);
    expect(h.transcripts.send.mock.invocationCallOrder[0]!).toBeLessThan(h.ticket.delete.mock.invocationCallOrder[0]!);
    // O HTML da conversa não vai para o canal de log, que outras pessoas podem ver.
    expect(h.transcripts.sent[0].files ?? []).toEqual([]);
    expect(JSON.stringify(h.transcripts.sent[0].embeds)).toContain('Conversa completa');
    expect(h.db.prepare('SELECT status, closed_by FROM tickets').get()).toEqual({ status: 'closed', closed_by: 's' });
    expect((h.audit.log.mock.calls[0] as any[])[0]).toBe('Ticket encerrado');
  });
  it('se o transcript falhar, o canal NÃO é eliminado e o ticket continua aberto', async () => {
    const h = setup(false);
    const i = button('ticket:close-confirm:1', member('s', ['staff']));
    await handleTicketButton(h.ctx, i);
    expect(h.ticket.delete).not.toHaveBeenCalled();
    expect(h.db.prepare('SELECT status FROM tickets').get()).toEqual({ status: 'open' });
    expect(i.editReply.mock.calls.at(-1)[0].content).toContain('continua aberto');
  });
  it('duplo clique em fechar só produz um transcript', async () => {
    const h = setup();
    const staff = member('s', ['staff']);
    await Promise.all([
      handleTicketButton(h.ctx, button('ticket:close-confirm:1', staff)),
      handleTicketButton(h.ctx, button('ticket:close-confirm:1', staff)),
    ]);
    expect(h.transcripts.send).toHaveBeenCalledTimes(1);
  });
  it('não abre um segundo ticket; falha na criação liberta o utilizador', async () => {
    const h = setup();
    const select = (create: any) => ({
      values: ['help'], user: { id: 'u1', tag: 'u1#0', username: 'u1', toString: () => '<@u1>' }, guildId: '1',
      guild: { channels: { create } }, update: vi.fn(async () => undefined), editReply: vi.fn(async () => undefined),
    }) as any;
    const create = vi.fn(async () => fakeChannel('novo'));
    const dup = select(create);
    await handleTicketCategorySelect(h.ctx, dup);
    expect(create).not.toHaveBeenCalled();
    expect(dup.editReply.mock.calls[0][0].content).toContain('Já tens');

    h.db.prepare(`UPDATE tickets SET status = 'closed'`).run();
    const fail = select(vi.fn(async () => { throw new Error('limite de canais'); }));
    await handleTicketCategorySelect(h.ctx, fail);
    expect(h.audit.error).toHaveBeenCalled();
    expect(h.db.prepare(`SELECT count(*) c FROM tickets WHERE status = 'open'`).get()).toEqual({ c: 0 });

    const ok = select(create);
    await handleTicketCategorySelect(h.ctx, ok);
    expect(create).toHaveBeenCalledTimes(1);
    expect(h.db.prepare(`SELECT channel_id FROM tickets WHERE status = 'open'`).get()).toEqual({ channel_id: 'novo' });
  });
  it('Serviços: mostra Pedir Construção e Pedir Wired e abre o ticket do serviço escolhido', async () => {
    const h = setup();
    h.db.prepare(`UPDATE tickets SET status = 'closed'`).run();
    const pick = { values: ['services'], update: vi.fn(async () => undefined), editReply: vi.fn(async () => undefined) } as any;
    await handleTicketCategorySelect(h.ctx, pick);
    const menu = pick.update.mock.calls[0][0].components[0].toJSON().components[0];
    expect(menu.custom_id).toBe('ticket:service');
    expect(menu.options.map((o: any) => o.label)).toEqual(['Pedir Construção', 'Pedir Wired']);

    const novo = fakeChannel('srv1');
    const create = vi.fn(async () => novo);
    const escolha = {
      values: ['wired'], user: { id: 'u1', tag: 'u1#0', username: 'u1', toString: () => '<@u1>' }, guildId: '1',
      guild: { channels: { create } }, update: vi.fn(async () => undefined), editReply: vi.fn(async () => undefined),
    } as any;
    await handleTicketServiceSelect(h.ctx, escolha);
    expect((create.mock.calls[0] as any[])[0].topic).toContain('Pedir Wired');
    expect(h.db.prepare(`SELECT category FROM tickets WHERE status = 'open'`).get()).toEqual({ category: 'wired' });
  });
  it('ajuste do servidor oficial: Central só no 📮┇tickets e X no chat geral e no Twitter, uma vez', () => {
    const h = setup();
    h.settings.setMany({ tickets_panel_channel_id: '1518630381757272195', tickets_description: 'texto antigo' });
    setMeta(h.db, 'panel:tickets', JSON.stringify({ channelId: '1518630381757272195', messageId: 'm-servicos' }));
    expect(aplicarAjustesOficiais(h.db, h.settings, 'outro-servidor')).toEqual([]);
    expect(aplicarAjustesOficiais(h.db, h.settings, GUILD_OFICIAL).sort()).toEqual(['tickets_description', 'tickets_panel_channel_id', 'x_news_channel_ids']);
    expect(h.settings.get('tickets_panel_channel_id')).toBe('1514338832240218223');
    expect(h.settings.ids('x_news_channel_ids')).toEqual(['1514298914596196383', '1568011710193864745']);
    expect(h.settings.get('tickets_description')).toContain('Mediador');
    expect(h.settings.get('tickets_description')).toContain('**Serviços**');
    expect(JSON.parse(getMeta(h.db, 'panel:tickets')!)).toEqual({ channelId: '1514338832240218223', messageId: '1577346172228608011' });
    h.settings.setMany({ x_news_channel_ids: '1514298914596196383' });
    expect(aplicarAjustesOficiais(h.db, h.settings, GUILD_OFICIAL)).toEqual([]);
    expect(h.settings.get('x_news_channel_ids')).toBe('1514298914596196383');
  });
  it('canal apagado à mão liberta o utilizador e fica registado', async () => {
    const h = setup();
    await handleChannelDeleted(h.ctx, { id: 't1' } as never);
    expect(h.db.prepare('SELECT status FROM tickets').get()).toEqual({ status: 'closed' });
    expect(h.audit.log).toHaveBeenCalled();
  });
});

describe('transcript', () => {
  const data = {
    ticketNumber: '0001', category: 'Outros', openerTag: 'a#0', openerId: '1', openedAt: 0, closedAt: 1000, closedByTag: 's#0',
    staff: ['s#0'], timeZone: 'Europe/Lisbon',
    messages: [{
      id: '1', authorId: '1', authorTag: 'a<script>#0', authorIsBot: false, createdAt: 0,
      content: '<img src=x onerror=alert(1)>\nlinha 2', embeds: ['<b>embed</b>'],
      attachments: [{ name: 'f"><script>.png', url: 'javascript:alert(1)', isImage: false }, { name: 'ok.png', url: 'https://cdn.discordapp.com/ok.png', isImage: true }],
    }],
  };
  it('contém todos os dados pedidos', () => {
    const html = renderTranscriptHtml(data);
    for (const text of ['Ticket #0001', 'Outros', 'a#0', 's#0', '01/01/1970', 'linha 2', 'ok.png']) expect(html).toContain(text);
  });
  it('conteúdo dos utilizadores não consegue injetar HTML ou links perigosos', () => {
    const html = renderTranscriptHtml(data);
    expect(html).not.toMatch(/<img src=x/);
    expect(html).not.toMatch(/<script>/);
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('&lt;b&gt;embed');
    expect(html).toContain("default-src 'none'");
  });
});

describe('possíveis raros', () => {
  function setup(items: PossibleRare[]) {
    const channel = fakeChannel('pr');
    const h = fakeContext({ site: fakeSite(items), channels: [channel] });
    h.settings.setMany({ possible_rares_channel_id: 'pr' });
    return { ...h, channel, items };
  }
  it('mostra os dados, a votação e os botões', () => {
    const { settings } = fakeContext();
    const payload = renderPossibleRare({ settings }, rare('1', { likes: 73, dislikes: 27 }));
    const embed = (payload.embeds![0] as any).toJSON();
    expect(embed.title).toContain('Raro 1');
    expect(embed.image.url).toBe('https://a.b/i.png');
    expect(JSON.stringify(embed.fields)).toContain('Gostei — 73%');
    const labels = (payload.components![0] as any).toJSON().components.map((c: any) => c.label);
    expect(labels).toEqual(['Gostei', 'Não gostei', 'Ver no site']);
  });
  it('dados mínimos do site não fazem o Discord recusar a mensagem', () => {
    const { settings } = fakeContext();
    const payload = renderPossibleRare({ settings }, { id: 'x', name: 'y'.repeat(400), votes: { likes: 0, dislikes: 0 }, extra: { '': 'a', b: '  ' } } as never);
    const embed = (payload.embeds![0] as any).toJSON();
    expect(embed.title.length).toBeLessThanOrEqual(256);
    expect(embed.fields.map((f: any) => f.name)).toEqual(['Votação']);
    for (const f of embed.fields) expect(f.value.length).toBeGreaterThan(0);
  });
  it('resumo sem votos', () => expect(voteSummary({ likes: 0, dislikes: 0 })).toContain('0 votos'));
  it('eventos repetidos não duplicam a publicação', async () => {
    const h = setup([rare('1')]);
    expect(await publishPossibleRare(h.ctx, rare('1'))).toBe('published');
    expect(await publishPossibleRare(h.ctx, rare('1'))).toBe('exists');
    expect(h.channel.send).toHaveBeenCalledTimes(1);
  });
  it('falha ao publicar permite tentar de novo', async () => {
    const h = setup([rare('1')]);
    h.channel.send.mockRejectedValueOnce(new Error('falha'));
    await expect(publishPossibleRare(h.ctx, rare('1'))).rejects.toThrow();
    expect(await publishPossibleRare(h.ctx, rare('1'))).toBe('published');
  });
  it('a primeira sincronização não inunda o canal, as seguintes publicam só os novos', async () => {
    const h = setup([rare('1'), rare('2')]);
    await syncPossibleRares(h.ctx);
    expect(h.channel.send).not.toHaveBeenCalled();
    h.items.unshift(rare('3'));
    await syncPossibleRares(h.ctx);
    expect(h.channel.send).toHaveBeenCalledTimes(1);
    expect(h.channel.sent[0].embeds[0].toJSON().title).toContain('Raro 3');
  });
  it('votos feitos no site atualizam a mensagem do Discord, sem edições desnecessárias', async () => {
    const h = setup([rare('1')]);
    await syncPossibleRares(h.ctx);
    h.db.prepare(`UPDATE possible_rares SET channel_id = 'pr', message_id = 'm', render_hash = 'antigo'`).run();
    await syncPossibleRares(h.ctx);
    expect(h.channel.messages.edit).toHaveBeenCalledTimes(1);
    await syncPossibleRares(h.ctx);
    expect(h.channel.messages.edit).toHaveBeenCalledTimes(1);
    h.items[0] = rare('1', { likes: 50, dislikes: 50 });
    await syncPossibleRares(h.ctx);
    expect(h.channel.messages.edit).toHaveBeenCalledTimes(2);
    expect(JSON.stringify((h.channel.messages.edit.mock.calls[1]![1] as any).embeds[0].toJSON())).toContain('50%');
  });
  it('sem canal não marca como visto, para publicar quando for configurado', async () => {
    const h = setup([rare('1')]);
    h.settings.setMany({ possible_rares_channel_id: '' });
    expect(await publishPossibleRare(h.ctx, rare('1'))).toBe('no-channel');
    h.settings.setMany({ possible_rares_channel_id: 'pr' });
    expect(await publishPossibleRare(h.ctx, rare('1'))).toBe('published');
  });

  const voteButton = (m: any, choice = 'like', id = '1') => ({
    customId: `rare:vote:${choice}:${id}`, member: m, user: { id: m.id, tag: `${m.id}#0` },
    reply: vi.fn(async () => undefined), deferUpdate: vi.fn(async () => undefined),
    editReply: vi.fn(async () => undefined), followUp: vi.fn(async () => undefined),
  }) as any;

  it('só membros verificados votam', async () => {
    const h = setup([rare('1')]);
    h.settings.setMany({ verified_role_ids: 'ver' });
    const i = voteButton(member('u1'));
    await handleVoteButton(h.ctx, i);
    expect(i.reply.mock.calls[0][0].content).toContain('verificados');
    expect(h.ctx.site!.vote).not.toHaveBeenCalled();
  });
  it('o voto vai para o site e o resultado aparece no Discord', async () => {
    const h = setup([rare('1')]);
    (h.ctx.site!.vote as any).mockResolvedValue({ status: 'recorded', votes: { likes: 3, dislikes: 1 } });
    const i = voteButton(member('u1'));
    await handleVoteButton(h.ctx, i);
    expect(h.ctx.site!.vote).toHaveBeenCalledWith('1', 'u1', 'u1#0', 'like');
    expect(JSON.stringify(i.editReply.mock.calls[0][0].embeds[0].toJSON())).toContain('75%');
    expect(i.followUp.mock.calls[0][0].content).toContain('registado');
  });
  it('voto repetido é explicado; site em baixo não finge sucesso', async () => {
    const h = setup([rare('1')]);
    (h.ctx.site!.vote as any).mockResolvedValueOnce({ status: 'already_voted', votes: { likes: 3, dislikes: 1 } });
    const again = voteButton(member('u1'));
    await handleVoteButton(h.ctx, again);
    expect(again.followUp.mock.calls[0][0].content).toContain('Já tinhas votado');
    (h.ctx.site!.vote as any).mockRejectedValueOnce(new Error('em baixo'));
    const down = voteButton(member('u2'));
    await handleVoteButton(h.ctx, down);
    expect(down.editReply).not.toHaveBeenCalled();
    expect(down.followUp.mock.calls[0][0].content).toContain('Não foi possível');
    expect(h.audit.error).toHaveBeenCalled();
  });
  it('ids com caracteres especiais sobrevivem ao botão', async () => {
    const h = setup([rare('a:b/c')]);
    (h.ctx.site!.vote as any).mockResolvedValue({ status: 'recorded', votes: { likes: 1, dislikes: 0 } });
    const payload = renderPossibleRare(h.ctx, rare('a:b/c'));
    const customId = (payload.components![0] as any).toJSON().components[0].custom_id;
    await handleVoteButton(h.ctx, { ...voteButton(member('u1')), customId });
    expect(h.ctx.site!.vote).toHaveBeenCalledWith('a:b/c', 'u1', 'u1#0', 'like');
  });
});

describe('ficha do raro', () => {
  it('apresenta os campos disponíveis e omite os vazios', () => {
    const { settings } = fakeContext();
    const payload = renderRare({ settings }, {
      id: '1', name: 'Mini Cooper', aliases: [], image_url: 'https://a.b/i.png', average_price: '1 500', category: undefined, lots: '12',
      description: undefined, url: 'https://a.b/1', extra: { Raridade: 'Alta' },
    });
    const embed = (payload.embeds![0] as any).toJSON();
    expect(embed.fields.map((f: any) => f.name)).toEqual(['Valor', 'Lotes LTD', 'Raridade']);
    expect(embed.url).toBe('https://a.b/1');
    expect(payload.components).toHaveLength(1);
  });
});

describe('notícias', () => {
  it('desligadas sem API; primeira leitura não inunda; depois publica só as novas', async () => {
    const channel = fakeChannel('n');
    const h = fakeContext({ channels: [channel] });
    h.settings.setMany({ news_channel_id: 'n' });
    await syncNews(h.ctx);
    const items = [{ id: '1', title: 'Antiga' }];
    (h.ctx as any).habblet = { newsEnabled: true, fetchNews: async () => items };
    await syncNews(h.ctx);
    expect(channel.send).not.toHaveBeenCalled();
    items.unshift({ id: '2', title: 'Nova' });
    await syncNews(h.ctx);
    await syncNews(h.ctx);
    expect(channel.send).toHaveBeenCalledTimes(1);
    expect(channel.sent[0].embeds[0].toJSON().title).toBe('Nova');
  });
});
