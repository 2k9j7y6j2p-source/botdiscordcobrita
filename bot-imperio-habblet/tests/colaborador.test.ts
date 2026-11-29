/**
 * Simulação do cargo "Colaborador de Conteúdo" do servidor Império Habblet, com os cargos,
 * as permissões e a ordem de cargos lidos no servidor a 28/11/2026:
 *   - cargos: Staff, ・CONTEÚDO・, Colaborador de Conteúdo, Membros, Verificado, Construtores;
 *   - permissões: Gerir servidor, Gerir cargos, Gerir canais, Gerir webhooks, Expulsar, Castigar,
 *     Gerir apelidos, Gerir mensagens, Mencionar @everyone, Ver registo de auditoria (sem Administrador);
 *   - o cargo "Staff" está ACIMA de "CEO", que tem Administrador.
 */
import { PermissionFlagsBits } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { handleAnnouncementCommand } from '../src/features/announcements.js';
import { handleKickCommand, handleMuteCommand } from '../src/features/moderation.js';
import { handleGivePoints, handleResetRanking } from '../src/features/rankings.js';
import { handleVerificationCommand } from '../src/features/verificationAdmin.js';
import { fakeChannel, fakeContext } from './helpers.js';

const P = PermissionFlagsBits;
const guild = { id: 'g', name: 'Império Habblet', ownerId: 'dono' };
const POSITIONS: Record<string, number> = { staff: 55, administracao: 54, ceo: 53, supervisao: 51, conteudo: 40, colaborador: 38, membros: 20, verificado: 19, construtores: 5 };

function member(id: string, roles: string[], perms: bigint[]) {
  const set = new Set(perms);
  const highest = Math.max(0, ...roles.map((r) => POSITIONS[r] ?? 1));
  return {
    id, guild, displayName: id,
    user: { id, tag: `${id}#0`, bot: false, createdTimestamp: Date.now() - 400 * 86_400_000 },
    roles: { cache: new Map(roles.map((r) => [r, {}])), highest: { position: highest, comparePositionTo: (o: { position: number }) => highest - o.position }, add: vi.fn(async () => undefined) },
    permissions: { has: (p: bigint) => set.has(p) || set.has(P.Administrator) },
    kickable: true, moderatable: !set.has(P.Administrator), manageable: true,
    kick: vi.fn(async () => undefined), timeout: vi.fn(async () => undefined), send: vi.fn(async () => undefined),
    setNickname: vi.fn(async () => undefined), displayAvatarURL: () => 'https://a.b/a.png',
    toString: () => `<@${id}>`,
  } as any;
}

const colaborador = member('cobra', ['staff', 'conteudo', 'colaborador', 'membros', 'verificado', 'construtores'], [
  P.ManageGuild, P.ManageRoles, P.ManageChannels, P.ManageWebhooks, P.KickMembers, P.ModerateMembers,
  P.ManageNicknames, P.ManageMessages, P.MentionEveryone, P.ViewAuditLog, P.UseApplicationCommands,
]);
const membroComum = member('membro', ['membros', 'verificado'], [P.UseApplicationCommands]);
const ceo = member('ceo', ['ceo'], [P.Administrator]);
const outroStaff = member('staff2', ['staff', 'conteudo'], [P.KickMembers, P.ModerateMembers]);

function setup() {
  const h = fakeContext({ channels: [fakeChannel('eq')] });
  // Configuração provável no painel: o cargo Staff como staff geral e como equipe.
  h.settings.setMany({ staff_role_ids: 'staff', verified_role_ids: 'membros,verificado', team_role_ids: 'staff', team_ranking_channel_id: 'eq' });
  const guildObj = (h.ctx.client.guilds as any).cache.get('1');
  const members = new Map([colaborador, membroComum, ceo, outroStaff].map((m) => [m.id, m]));
  guildObj.members = { cache: members, fetch: vi.fn(async (id: string) => members.get(id)), me: {} };
  return { ...h, guildObj };
}

function command(h: ReturnType<typeof setup>, actor: any, opts: { target?: any; strings?: Record<string, string>; int?: number | null; sub?: string; channel?: any; mention?: any } = {}) {
  return {
    member: actor, user: { ...actor.user, toString: () => `<@${actor.id}>` }, guildId: 'g',
    guild: { ...guild, ...h.guildObj },
    options: {
      getUser: () => opts.target?.user ?? null,
      getString: (n: string) => opts.strings?.[n] ?? null,
      getInteger: () => opts.int ?? null,
      getSubcommand: () => opts.sub,
      getChannel: () => opts.channel,
      getAttachment: () => null,
      getMentionable: () => opts.mention ?? null,
    },
    reply: vi.fn(async () => undefined), deferReply: vi.fn(async () => undefined), editReply: vi.fn(async () => undefined),
    showModal: vi.fn(async () => undefined), update: vi.fn(async () => undefined),
  } as any;
}
const answer = (i: any) => { const c = (i.editReply.mock.calls.at(-1) ?? i.reply.mock.calls.at(-1))?.[0]; return typeof c === 'string' ? c : c?.content ?? ''; };
const textChannel = { id: 'c', isTextBased: () => true, permissionsFor: () => ({ has: () => true }), toString: () => '<#c>' };

describe('Colaborador de Conteúdo no bot novo', () => {
  it('/anuncio: pode publicar, incluindo com @everyone (tem Mencionar @everyone)', async () => {
    const h = setup();
    const i = command(h, colaborador, { channel: textChannel, mention: { id: 'g', permissions: {} } });
    await handleAnnouncementCommand(h.ctx, i);
    expect(i.showModal).toHaveBeenCalledOnce();
  });

  it('/anuncio: um membro comum não pode', async () => {
    const h = setup();
    const i = command(h, membroComum, { channel: textChannel });
    await handleAnnouncementCommand(h.ctx, i);
    expect(answer(i)).toContain('Não tens permissão');
  });

  it('/verificacao: pode consultar e aprovar membros', async () => {
    const h = setup();
    const i = command(h, colaborador, { sub: 'info', target: membroComum });
    await handleVerificationCommand(h.ctx, i);
    expect(answer(i)).toContain('não tem nenhuma conta do Habblet ligada');
  });

  it('/kickar e /mutar: pode punir um membro comum', async () => {
    const h = setup();
    await handleKickCommand(h.ctx, command(h, colaborador, { target: membroComum, strings: { motivo: 'spam' } }));
    expect(membroComum.kick).toHaveBeenCalled();
    await handleMuteCommand(h.ctx, command(h, colaborador, { target: membroComum, strings: { duracao: '1h', motivo: 'flood' } }));
    expect(membroComum.timeout).toHaveBeenCalled();
  });

  it('/kickar e /mutar: NÃO pode punir o CEO, mesmo com o Staff acima do CEO na lista de cargos', async () => {
    const h = setup();
    expect(colaborador.roles.highest.comparePositionTo(ceo.roles.highest)).toBeGreaterThan(0);
    const kick = command(h, colaborador, { target: ceo, strings: { motivo: 'teste' } });
    await handleKickCommand(h.ctx, kick);
    expect(answer(kick)).toContain('Só um administrador');
    const mute = command(h, colaborador, { target: ceo, strings: { duracao: '1h', motivo: 'teste' } });
    await handleMuteCommand(h.ctx, mute);
    expect(answer(mute)).toContain('Só um administrador');
    expect(ceo.kick).not.toHaveBeenCalled();
    expect(ceo.timeout).not.toHaveBeenCalled();
  });

  it('/kickar: NÃO pode punir outro membro do Staff (mesmo nível)', async () => {
    const h = setup();
    const i = command(h, colaborador, { target: outroStaff, strings: { motivo: 'teste' } });
    await handleKickCommand(h.ctx, i);
    expect(answer(i)).toContain('abaixo do teu');
  });

  it('/dar-ponto: pode dar pontos a outro membro da equipe, mas não a si próprio', async () => {
    const h = setup();
    const ok = command(h, colaborador, { target: outroStaff, strings: { motivo: 'Atendeu um ticket' }, int: 1 });
    await handleGivePoints(h.ctx, ok);
    expect(answer(ok)).toContain('Dados 1 ponto');
    const self = command(h, colaborador, { target: colaborador, strings: { motivo: 'eu' }, int: 1 });
    await handleGivePoints(h.ctx, self);
    expect(answer(self)).toContain('ti próprio');
  });

  it('/resetar-ranking: aparece (tem Gerir servidor), mas o bot recusa porque não é administrador', async () => {
    const h = setup();
    const i = command(h, colaborador);
    await handleResetRanking(h.ctx, i);
    expect(answer(i)).toContain('Não tens permissão');
  });
});
