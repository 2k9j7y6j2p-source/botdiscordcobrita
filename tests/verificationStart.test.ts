import { PermissionFlagsBits } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { syncPanels } from '../src/features/panels.js';
import {
  MAX_OPEN_VERIFY_TICKETS, VERIFY_TICKET_TTL_MS, expireVerifyTickets, handleVerificationMessage, handleVerificationStart,
  handleVerificationStartModal,
} from '../src/features/verification.js';
import { fakeChannel, fakeContext } from './helpers.js';

function member(id: string, roles: string[] = []) {
  return {
    id, user: { id, tag: `${id}#0`, username: id }, displayName: id,
    roles: { cache: new Map(roles.map((r) => [r, {}])) }, permissions: { has: () => false },
    displayAvatarURL: () => 'https://a.b/a.png', toString: () => `<@${id}>`,
  } as any;
}
const image = { contentType: 'image/png', url: 'https://cdn.discordapp.com/p.png' };
const message = (m: any, content: string, channelId: string, attachments: any[] = [image]) => ({
  id: 'src', content, channelId, member: m, author: { bot: false },
  attachments: { find: (fn: any) => attachments.find(fn) },
  reply: vi.fn(async (_p: any) => ({ id: 'card', delete: vi.fn(async () => undefined) })),
}) as any;

function setup() {
  const publicChannel = fakeChannel('v');
  const h = fakeContext({ channels: [publicChannel] });
  h.settings.setMany({ verification_channel_id: 'v', verified_role_ids: 'membro,verificado', verification_staff_role_ids: 'moderador,admin', tickets_category_id: 'cat' });
  const created: any[] = [];
  const guild = {
    channels: {
      create: vi.fn(async (opts: any) => {
        const ch = fakeChannel(`tk${created.length + 1}`);
        created.push({ opts, ch });
        return ch;
      }),
    },
  };
  const modal = (m: any, nick: string) => ({
    customId: 'verify:start-modal', member: m, user: m.user, guild, guildId: 'g',
    fields: { getTextInputValue: () => nick },
    reply: vi.fn(async () => undefined), deferReply: vi.fn(async () => undefined), editReply: vi.fn(async () => undefined),
  }) as any;
  return { ...h, publicChannel, created, modal };
}
const answer = (i: any) => { const c = (i.editReply.mock.calls.at(-1) ?? i.reply.mock.calls.at(-1))?.[0]; return typeof c === 'string' ? c : c?.content ?? ''; };

describe('verificação só por print, num ticket privado', () => {
  it('o painel tem só o botão Iniciar verificação', async () => {
    const h = setup();
    await syncPanels(h.ctx);
    const row = h.publicChannel.sent[0].components[0].toJSON();
    expect(row.components.map((c: any) => [c.custom_id, c.label])).toEqual([['verify:start', 'Iniciar verificação']]);
  });

  it('o botão pede o nick; quem já é verificado não precisa', async () => {
    const h = setup();
    const btn = (m: any) => ({ customId: 'verify:start', member: m, user: m.user, reply: vi.fn(async () => undefined), showModal: vi.fn(async () => undefined) }) as any;
    const i = btn(member('u1'));
    await handleVerificationStart(h.ctx, i);
    expect(i.showModal).toHaveBeenCalledOnce();
    const done = btn(member('u2', ['membro', 'verificado']));
    await handleVerificationStart(h.ctx, done);
    expect(done.showModal).not.toHaveBeenCalled();
  });

  it('o nick abre um canal privado: só a pessoa, a staff da verificação e o bot o veem', async () => {
    const h = setup();
    const i = h.modal(member('u1'), 'Rei');
    await handleVerificationStartModal(h.ctx, i);
    const { opts, ch } = h.created[0];
    expect(opts.name).toBe('verificacao-0001-rei');
    expect(opts.parent).toBe('cat');
    const ow = (id: string) => opts.permissionOverwrites.find((o: any) => o.id === id);
    expect(ow('g').deny).toContain(PermissionFlagsBits.ViewChannel);
    expect(ow('u1').allow).toContain(PermissionFlagsBits.AttachFiles);
    expect(ow('moderador').allow).toContain(PermissionFlagsBits.ViewChannel);
    expect(ow('admin').allow).toContain(PermissionFlagsBits.ViewChannel);
    expect(opts.permissionOverwrites).toHaveLength(5);
    const sent = ch.sent[0];
    expect(sent.content).toBe('<@u1> <@&moderador> <@&admin>');
    expect(sent.embeds[0].toJSON().description).toContain('tela inteira');
    expect(answer(i)).toContain('<#tk1>');
  });

  it('o print enviado no ticket vira pedido para a staff, com o nick do formulário', async () => {
    const h = setup();
    const m = member('u1');
    await handleVerificationStartModal(h.ctx, h.modal(m, 'Rei'));
    const msg = message(m, '', 'tk1');
    await handleVerificationMessage(h.ctx, msg);
    expect(h.db.prepare('SELECT nickname, channel_id, status FROM verifications').get()).toEqual({ nickname: 'Rei', channel_id: 'tk1', status: 'pending' });
    expect(msg.reply.mock.calls[0][0].components[0].toJSON().components.map((c: any) => c.label)).toEqual(['Aprovar', 'Rejeitar', 'Alterar nick']);
  });

  it('prints no canal público não contam; só os do dono do ticket contam', async () => {
    const h = setup();
    const m = member('u1');
    const pub = message(m, 'Rei', 'v');
    await handleVerificationMessage(h.ctx, pub);
    expect(pub.reply.mock.calls[0][0].content).toContain('ticket privado');
    await handleVerificationStartModal(h.ctx, h.modal(m, 'Rei'));
    await handleVerificationMessage(h.ctx, message(member('intruso'), 'Rei', 'tk1'));
    expect(h.db.prepare('SELECT count(*) c FROM verifications').get()).toEqual({ c: 0 });
  });

  it('uma pessoa só tem um ticket de verificação; com muitos abertos, recusa novos', async () => {
    const h = setup();
    const m = member('u1');
    await handleVerificationStartModal(h.ctx, h.modal(m, 'Rei'));
    const again = h.modal(m, 'Rei');
    await handleVerificationStartModal(h.ctx, again);
    expect(answer(again)).toContain('Já tens um ticket de verificação aberto: <#tk1>');
    expect(h.created).toHaveLength(1);

    const insert = h.db.prepare("INSERT INTO tickets (user_id, category, channel_id, opened_at) VALUES (?, 'verify', ?, ?)");
    for (let n = 0; n < MAX_OPEN_VERIFY_TICKETS; n++) insert.run(`x${n}`, `c${n}`, Date.now());
    const busy = h.modal(member('u2'), 'Outro');
    await handleVerificationStartModal(h.ctx, busy);
    expect(answer(busy)).toContain('muitos pedidos');
    expect(h.audit.log).toHaveBeenCalledWith('Limite de tickets de verificação atingido', 'warning', expect.anything());
  });

  it('recusa nicks com menções ou caracteres estranhos, sem abrir canal', async () => {
    const h = setup();
    const i = h.modal(member('u1'), '<@&123>');
    await handleVerificationStartModal(h.ctx, i);
    expect(i.reply.mock.calls[0][0].content).toContain('caracteres');
    expect(h.created).toHaveLength(0);
  });

  it('tickets esquecidos sem print fecham sozinhos; os que têm pedido à espera ficam', async () => {
    const h = setup();
    const old = Date.now() - VERIFY_TICKET_TTL_MS - 1;
    const insert = h.db.prepare("INSERT INTO tickets (user_id, category, channel_id, opened_at) VALUES (?, 'verify', ?, ?)");
    insert.run('esquecido', 'c1', old);
    insert.run('a-espera', 'c2', old);
    h.db.prepare("INSERT INTO verifications (user_id, nickname, channel_id, source_message_id, created_at) VALUES ('a-espera', 'X', 'c2', 'm', ?)").run(old);
    await expireVerifyTickets(h.ctx);
    // Sem canal de transcripts no teste, o fecho falha e fica registado: prova qual ticket foi escolhido.
    expect(h.audit.error.mock.calls.map((c: any[]) => c[0])).toEqual(['ticket-close:1']);
  });
});
