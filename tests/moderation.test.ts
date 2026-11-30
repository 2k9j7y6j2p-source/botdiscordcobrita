import { describe, expect, it, vi } from 'vitest';
import { handleKickCommand, handleMuteCommand, hierarchyProblem, logMemberMovement } from '../src/features/moderation.js';
import { fakeChannel, fakeContext } from './helpers.js';

const guild = { id: 'g', name: 'Império', ownerId: 'dono' };

function member(id: string, position: number, opts: { perms?: bigint[]; kickable?: boolean; moderatable?: boolean; createdAgoDays?: number } = {}) {
  const perms = new Set(opts.perms ?? []);
  return {
    id, guild,
    user: { id, tag: `${id}#0`, createdTimestamp: Date.now() - (opts.createdAgoDays ?? 400) * 86_400_000, displayAvatarURL: () => 'https://a.b/a.png' },
    roles: { highest: { position, comparePositionTo: (other: { position: number }) => position - other.position }, cache: new Map() },
    permissions: { has: (p: bigint) => perms.has(p) },
    kickable: opts.kickable ?? true,
    moderatable: opts.moderatable ?? true,
    kick: vi.fn(async () => undefined),
    timeout: vi.fn(async () => undefined),
    send: vi.fn(async () => undefined),
    toString: () => `<@${id}>`,
  } as any;
}

const KICK = 1n << 1n;
const MODERATE = 1n << 40n;

function command(actor: any, target: any, options: Record<string, string>) {
  return {
    member: actor,
    user: { ...actor.user, toString: () => `<@${actor.id}>` },
    guild: { ...guild, members: { fetch: vi.fn(async () => target) } },
    options: { getUser: () => target.user, getString: (name: string) => options[name] },
    reply: vi.fn(async () => undefined), deferReply: vi.fn(async () => undefined), editReply: vi.fn(async () => undefined),
  } as any;
}

describe('hierarquia', () => {
  const mod = member('mod', 5);
  it('ninguém pune quem está ao seu nível ou acima, o dono, o bot ou a si próprio', () => {
    expect(hierarchyProblem(mod, member('igual', 5), 'bot')).toContain('abaixo do teu');
    expect(hierarchyProblem(mod, member('chefe', 9), 'bot')).toContain('abaixo do teu');
    expect(hierarchyProblem(mod, member('dono', 1), 'bot')).toContain('dono');
    expect(hierarchyProblem(mod, member('bot', 1), 'bot')).toContain('bot');
    expect(hierarchyProblem(mod, mod, 'bot')).toContain('ti próprio');
    expect(hierarchyProblem(mod, member('membro', 1), 'bot')).toBeNull();
  });
  it('o dono pode punir qualquer cargo', () => {
    expect(hierarchyProblem(member('dono', 1), member('chefe', 9), 'bot')).toBeNull();
  });
});

describe('/kickar', () => {
  it('exige a permissão de expulsar', async () => {
    const { ctx } = fakeContext();
    const target = member('alvo', 1);
    const i = command(member('x', 5), target, { motivo: 'spam' });
    await handleKickCommand(ctx, i);
    expect(i.reply.mock.calls[0][0].content).toContain('Expulsar membros');
    expect(target.kick).not.toHaveBeenCalled();
  });

  it('um moderador não expulsa alguém acima dele', async () => {
    const { ctx } = fakeContext();
    const target = member('admin', 9);
    const i = command(member('mod', 5, { perms: [KICK] }), target, { motivo: 'teste' });
    await handleKickCommand(ctx, i);
    expect(i.editReply.mock.calls[0][0]).toContain('abaixo do teu');
    expect(target.kick).not.toHaveBeenCalled();
  });

  it('avisa o membro, expulsa e regista com o motivo', async () => {
    const { ctx, audit } = fakeContext();
    const target = member('alvo', 1);
    const i = command(member('mod', 5, { perms: [KICK] }), target, { motivo: 'spam' });
    await handleKickCommand(ctx, i);
    expect(target.send).toHaveBeenCalled();
    expect(target.kick).toHaveBeenCalledWith('mod#0: spam');
    expect(audit.log).toHaveBeenCalledWith('Membro expulso', 'danger', expect.arrayContaining([['Motivo', 'spam']]));
  });
});

describe('/mutar', () => {
  it('aplica a duração escolhida e regista', async () => {
    const { ctx, audit } = fakeContext();
    const target = member('alvo', 1);
    const i = command(member('mod', 5, { perms: [MODERATE] }), target, { duracao: '1h', motivo: 'flood' });
    await handleMuteCommand(ctx, i);
    expect(target.timeout).toHaveBeenCalledWith(3_600_000, 'mod#0: flood');
    expect(audit.log).toHaveBeenCalledWith('Membro castigado', 'warning', expect.anything());
  });

  it('remover tira o castigo', async () => {
    const { ctx } = fakeContext();
    const target = member('alvo', 1);
    await handleMuteCommand(ctx, command(member('mod', 5, { perms: [MODERATE] }), target, { duracao: 'remover', motivo: 'ok' }));
    expect(target.timeout).toHaveBeenCalledWith(null, 'mod#0: ok');
  });

  it('recusa membros que o bot não pode castigar', async () => {
    const { ctx } = fakeContext();
    const target = member('alvo', 1, { moderatable: false });
    const i = command(member('mod', 5, { perms: [MODERATE] }), target, { duracao: '1h', motivo: 'x' });
    await handleMuteCommand(ctx, i);
    expect(target.timeout).not.toHaveBeenCalled();
  });
});

describe('entradas e saídas', () => {
  it('assinala contas recentes', async () => {
    const channel = fakeChannel('log');
    const { ctx, settings } = fakeContext({ channels: [channel] });
    settings.setMany({ member_log_channel_id: 'log', verification_min_discord_days: '7' });
    await logMemberMovement(ctx, member('novo', 0, { createdAgoDays: 1 }), 'join');
    const embed = channel.sent[0].embeds[0].toJSON();
    expect(embed.title).toBe('Entrou no servidor');
    expect(JSON.stringify(embed.fields)).toContain('conta recente');
  });
});
