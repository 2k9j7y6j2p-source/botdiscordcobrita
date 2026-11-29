import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHECK_COOLDOWN_MS, CODE_TTL_MS, LOOKUPS_PER_MINUTE, MAX_CHECKS, MAX_STARTS_PER_HOUR,
  enforceLinkedNickname, expireChallenges, generateCode, handleAutoVerificationButton, handleAutoVerificationModal,
  handleAutoVerificationStart, mottoHasCode, takeLookup,
} from '../src/features/autoVerification.js';
import { conflictingOwner, getLink, nameKey, restoreLink, saveLink } from '../src/features/habbletLinks.js';
import { handleVerificationButton, handleVerificationMessage } from '../src/features/verification.js';
import { handleVerificationCommand } from '../src/features/verificationAdmin.js';
import { validateSettings } from '../src/http/server.js';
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

const DAY = 24 * 60 * 60_000;

function member(id: string, opts: { roles?: string[]; createdDaysAgo?: number; admin?: boolean; manageable?: boolean; nickname?: string | null } = {}) {
  const roles = new Set(opts.roles ?? []);
  const m: any = {
    id,
    user: { id, tag: `${id}#0`, createdTimestamp: Date.now() - (opts.createdDaysAgo ?? 365) * DAY },
    nickname: opts.nickname ?? null,
    get displayName() { return m.nickname ?? id; },
    manageable: opts.manageable ?? true,
    roles: {
      cache: { has: (r: string) => roles.has(r) },
      add: vi.fn(async (list: string[]) => { list.forEach((r) => roles.add(r)); }),
    },
    permissions: { has: () => opts.admin ?? false },
    setNickname: vi.fn(async (nick: string) => { m.nickname = nick; }),
    displayAvatarURL: () => 'https://a.b/avatar.png',
    toString: () => `<@${id}>`,
  };
  return m;
}

function setup(profiles: Record<string, { id?: string; name: string; motto?: string; createdAt?: string } | null> = {}) {
  const h = fakeContext({ channels: [fakeChannel('v')] });
  h.settings.setMany({ verification_channel_id: 'v', verified_role_ids: 'membro,verificado', staff_role_ids: 'staff', verification_min_discord_days: '7', verification_auto_enabled: '1' });
  const fetchProfile = vi.fn(async (nick: string) => profiles[nameKey(nick)] ?? null);
  (h.ctx as any).habblet = { profileEnabled: true, fetchProfile };
  return { ...h, fetchProfile, profiles };
}

function interaction(m: any, extra: Record<string, unknown> = {}) {
  const i: any = {
    member: m,
    user: { ...m.user, toString: () => `<@${m.id}>` },
    guild: { roles: { cache: new Map([['membro', { name: 'Membro' }], ['verificado', { name: 'Verificado' }]]) }, members: { fetch: vi.fn(async () => m) } },
    reply: vi.fn(async () => undefined),
    deferReply: vi.fn(async () => undefined),
    editReply: vi.fn(async () => undefined),
    deferUpdate: vi.fn(async () => undefined),
    update: vi.fn(async () => undefined),
    showModal: vi.fn(async () => undefined),
    ...extra,
  };
  return i;
}

const modal = (m: any, nick: string) => interaction(m, { customId: 'vauto:modal', fields: { getTextInputValue: () => nick } });
const button = (m: any, customId: string) => interaction(m, { customId });
const lastText = (i: any) => {
  const call = (i.editReply.mock.calls.at(-1) ?? i.reply.mock.calls.at(-1) ?? i.update.mock.calls.at(-1))?.[0];
  return typeof call === 'string' ? call : call?.content ?? '';
};
const challenge = (h: ReturnType<typeof setup>) => h.db.prepare('SELECT * FROM verification_challenges ORDER BY id DESC').get() as any;

/** Pede um código e devolve a linha criada. */
async function startChallenge(h: ReturnType<typeof setup>, m: any, nick = 'Rei') {
  await handleAutoVerificationModal(h.ctx, modal(m, nick));
  return challenge(h);
}

describe('código e missão', () => {
  it('gera códigos IH- com 6 caracteres sem ambiguidades', () => {
    const codes = new Set(Array.from({ length: 200 }, generateCode));
    expect(codes.size).toBe(200);
    for (const c of codes) expect(c).toMatch(/^IH-[A-HJ-NP-Z2-9]{6}$/);
  });

  it('só aceita o código inteiro na missão', () => {
    expect(mottoHasCode('Olá IH-ABC234!', 'IH-ABC234')).toBe(true);
    expect(mottoHasCode('ih-abc234', 'IH-ABC234')).toBe(true);
    expect(mottoHasCode('IH-ABC2345', 'IH-ABC234')).toBe(false);
    expect(mottoHasCode('XIH-ABC234', 'IH-ABC234')).toBe(false);
    expect(mottoHasCode('IH-ABC23', 'IH-ABC234')).toBe(false);
    expect(mottoHasCode(undefined, 'IH-ABC234')).toBe(false);
  });

  it('limita as consultas ao Habblet por minuto', () => {
    const { ctx } = setup();
    const now = 1_000_000;
    for (let i = 0; i < LOOKUPS_PER_MINUTE; i++) expect(takeLookup(ctx, now)).toBe(true);
    expect(takeLookup(ctx, now + 1000)).toBe(false);
    expect(takeLookup(ctx, now + 60_000)).toBe(true);
  });
});

describe('ligações ao Habblet', () => {
  it('uma conta do Habblet só pode ter um dono, pelo nome ou pelo ID', () => {
    const { db } = setup();
    expect(saveLink(db, 'a', { id: '10', name: 'Rei' }, 'auto', null).ok).toBe(true);
    expect(saveLink(db, 'b', { name: 'REI' }, 'manual', 's')).toEqual({ ok: false, ownerId: 'a' });
    expect(saveLink(db, 'b', { id: '10', name: 'OutroNome' }, 'auto', null)).toEqual({ ok: false, ownerId: 'a' });
    expect(conflictingOwner(db, 'a', { name: 'rei' })).toBeNull();
  });

  it('a mesma pessoa pode voltar a ligar-se e a alteração pode ser desfeita', () => {
    const { db } = setup();
    saveLink(db, 'a', { name: 'Rei' }, 'manual', 's');
    const saved = saveLink(db, 'a', { id: '10', name: 'Rei' }, 'auto', null);
    expect(saved.ok && saved.previous?.method).toBe('manual');
    restoreLink(db, 'a', saved.ok ? saved.previous : undefined);
    expect(getLink(db, 'a')).toMatchObject({ method: 'manual', habblet_id: null });
  });
});

describe('verificação automática: início', () => {
  it('abre o formulário para quem cumpre as regras', async () => {
    const h = setup();
    const i = button(member('u1'), 'vauto:start');
    await handleAutoVerificationStart(h.ctx, i);
    expect(i.showModal).toHaveBeenCalledOnce();
  });

  it('recusa quando está desligada ou sem consulta de perfis', async () => {
    const h = setup();
    h.settings.setMany({ verification_auto_enabled: '' });
    const i = button(member('u1'), 'vauto:start');
    await handleAutoVerificationStart(h.ctx, i);
    expect(i.showModal).not.toHaveBeenCalled();
    expect(lastText(i)).toContain('não está disponível');
  });

  it('recusa quem já está verificado', async () => {
    const h = setup();
    const i = button(member('u1', { roles: ['membro', 'verificado'] }), 'vauto:start');
    await handleAutoVerificationStart(h.ctx, i);
    expect(lastText(i)).toContain('Já estás verificado');
  });

  it('manda contas do Discord recentes para a staff e regista', async () => {
    const h = setup();
    const i = button(member('u1', { createdDaysAgo: 1 }), 'vauto:start');
    await handleAutoVerificationStart(h.ctx, i);
    expect(i.showModal).not.toHaveBeenCalled();
    expect(lastText(i)).toContain('muito recente');
    expect(h.audit.log).toHaveBeenCalledWith(expect.stringContaining('conta do Discord recente'), 'warning', expect.anything());
  });

  it('limita os pedidos por hora', async () => {
    const h = setup({ rei: { name: 'Rei' } });
    const m = member('u1');
    for (let n = 0; n < MAX_STARTS_PER_HOUR; n++) await startChallenge(h, m);
    const i = button(m, 'vauto:start');
    await handleAutoVerificationStart(h.ctx, i);
    expect(lastText(i)).toContain('demasiados pedidos');
  });
});

describe('verificação automática: pedido do código', () => {
  it('rejeita nicks com caracteres inválidos sem consultar o Habblet', async () => {
    const h = setup();
    const i = modal(member('u1'), 'Rei <@123>');
    await handleAutoVerificationModal(h.ctx, i);
    expect(h.fetchProfile).not.toHaveBeenCalled();
    expect(lastText(i)).toContain('caracteres');
  });

  it('não aceita uma conta parecida devolvida pela API', async () => {
    const h = setup();
    h.fetchProfile.mockResolvedValueOnce({ name: 'Rei2' } as never);
    const i = modal(member('u1'), 'Rei');
    await handleAutoVerificationModal(h.ctx, i);
    expect(lastText(i)).toContain('Não encontrei');
    expect(challenge(h)).toBeUndefined();
  });

  it('recusa e regista quando a conta já pertence a outra pessoa', async () => {
    const h = setup({ rei: { id: '10', name: 'Rei' } });
    saveLink(h.db, 'dono', { id: '10', name: 'Rei' }, 'auto', null);
    const i = modal(member('intruso'), 'rei');
    await handleAutoVerificationModal(h.ctx, i);
    expect(lastText(i)).toContain('já está ligada a outra pessoa');
    expect(challenge(h)).toBeUndefined();
    expect(h.audit.log).toHaveBeenCalledWith(expect.stringContaining('já ligada'), 'warning', expect.anything());
  });

  it('com idade mínima no Habblet, contas novas ou sem data vão para a staff', async () => {
    const h = setup({ novo: { name: 'Novo', createdAt: new Date().toISOString() }, semdata: { name: 'SemData' } });
    h.settings.setMany({ verification_min_habblet_days: '30' });
    for (const nick of ['Novo', 'SemData']) {
      const i = modal(member(`u-${nick}`), nick);
      await handleAutoVerificationModal(h.ctx, i);
      expect(lastText(i)).toContain('idade mínima');
    }
    expect(challenge(h)).toBeUndefined();
  });

  it('entrega um código privado com botões, e um pedido novo anula o anterior', async () => {
    const h = setup({ rei: { id: '10', name: 'Rei' } });
    const m = member('u1');
    const first = await startChallenge(h, m, 'rei');
    expect(first).toMatchObject({ user_id: 'u1', habblet_id: '10', habblet_name: 'Rei', status: 'pending' });
    expect(first.expires_at - first.created_at).toBe(CODE_TTL_MS);
    const second = await startChallenge(h, m, 'Rei');
    expect(second.code).not.toBe(first.code);
    const statuses = h.db.prepare('SELECT status FROM verification_challenges ORDER BY id').all();
    expect(statuses).toEqual([{ status: 'cancelled' }, { status: 'pending' }]);
  });
});

describe('verificação automática: confirmação', () => {
  let h: ReturnType<typeof setup>;
  let m: any;
  let row: any;
  beforeEach(async () => {
    h = setup({ rei: { id: '10', name: 'Rei', motto: 'sem código' } });
    m = member('u1');
    row = await startChallenge(h, m);
  });
  const setMotto = (motto: string) => { h.profiles.rei = { id: '10', name: 'Rei', motto }; };
  const check = async (who = m) => {
    const i = button(who, `vauto:check:${row.id}`);
    await handleAutoVerificationButton(h.ctx, i);
    return i;
  };
  const skipCooldown = () => h.db.prepare('UPDATE verification_challenges SET last_check_at = ?').run(Date.now() - CHECK_COOLDOWN_MS - 1);

  it('ninguém pode usar o código de outra pessoa', async () => {
    setMotto(`IH ${row.code}`);
    const i = await check(member('intruso'));
    expect(lastText(i)).toContain('não é teu');
    expect(challenge(h).status).toBe('pending');
    expect(getLink(h.db, 'intruso')).toBeUndefined();
  });

  it('sem o código na missão, mantém o pedido e conta a tentativa', async () => {
    const i = await check();
    expect(lastText(i)).toContain('Ainda não vejo o código');
    expect(challenge(h)).toMatchObject({ status: 'pending', attempts: 1 });
    expect(m.roles.add).not.toHaveBeenCalled();
  });

  it('obriga a esperar entre tentativas', async () => {
    await check();
    const i = await check();
    expect(lastText(i)).toMatch(/Espera \d+ s/);
    expect(challenge(h).attempts).toBe(1);
  });

  it('com o código na missão: dá os cargos, muda o apelido, liga a conta e regista', async () => {
    setMotto(`meu código ${row.code.toLowerCase()} :)`);
    const i = await check();
    expect(m.roles.add).toHaveBeenCalledWith(['membro', 'verificado'], expect.stringContaining(row.code));
    expect(m.setNickname).toHaveBeenCalledWith('Rei', expect.any(String));
    expect(getLink(h.db, 'u1')).toMatchObject({ habblet_name: 'Rei', habblet_id: '10', method: 'auto' });
    expect(challenge(h).status).toBe('done');
    expect(lastText(i)).toContain('Estás verificado');
    expect(h.audit.log).toHaveBeenCalledWith('Verificação automática concluída', 'success', expect.anything());
    // Um segundo clique no mesmo pedido não repete nada.
    const again = await check();
    expect(lastText(again)).toContain('já terminou');
    expect(m.roles.add).toHaveBeenCalledOnce();
  });

  it('dois cliques ao mesmo tempo só confirmam uma vez', async () => {
    setMotto(row.code);
    await Promise.all([check(), check()]);
    expect(m.roles.add).toHaveBeenCalledOnce();
  });

  it('o código expira', async () => {
    setMotto(row.code);
    h.db.prepare('UPDATE verification_challenges SET expires_at = ?').run(Date.now() - 1);
    const i = await check();
    expect(lastText(i)).toContain('expirou');
    expect(challenge(h).status).toBe('expired');
    expect(m.roles.add).not.toHaveBeenCalled();
  });

  it('há um limite de tentativas por código', async () => {
    h.db.prepare('UPDATE verification_challenges SET attempts = ?').run(MAX_CHECKS);
    setMotto(row.code);
    const i = await check();
    expect(lastText(i)).toContain('limite de tentativas');
    expect(m.roles.add).not.toHaveBeenCalled();
  });

  it('se o nick passou a ser de outra conta, o pedido é anulado', async () => {
    h.profiles.rei = { id: '99', name: 'Rei', motto: row.code };
    const i = await check();
    expect(lastText(i)).toContain('mudou');
    expect(challenge(h).status).toBe('cancelled');
    expect(m.roles.add).not.toHaveBeenCalled();
  });

  it('se outra pessoa ligou a conta entretanto, não verifica', async () => {
    saveLink(h.db, 'outro', { id: '10', name: 'Rei' }, 'manual', 's');
    setMotto(row.code);
    const i = await check();
    expect(lastText(i)).toContain('já está ligada');
    expect(m.roles.add).not.toHaveBeenCalled();
    expect(getLink(h.db, 'u1')).toBeUndefined();
  });

  it('se os cargos falharem, a ligação é desfeita e pode tentar de novo', async () => {
    setMotto(row.code);
    m.roles.add.mockRejectedValueOnce(new Error('Missing Permissions'));
    const i = await check();
    expect(getLink(h.db, 'u1')).toBeUndefined();
    expect(challenge(h).status).toBe('pending');
    expect(lastText(i)).toContain('staff já foi avisada');
    skipCooldown();
    await check();
    expect(getLink(h.db, 'u1')).toBeDefined();
  });

  it('a falha do Habblet não gasta o pedido', async () => {
    h.fetchProfile.mockRejectedValueOnce(new Error('503'));
    const i = await check();
    expect(lastText(i)).toContain('Não consegui consultar');
    expect(challenge(h).status).toBe('pending');
  });

  it('a limpeza marca códigos vencidos', () => {
    expireChallenges(h.ctx, Date.now() + CODE_TTL_MS + 1);
    expect(challenge(h).status).toBe('expired');
  });
});

describe('apelido bloqueado', () => {
  it('repõe o nick do Habblet quando um verificado muda o apelido', async () => {
    const h = setup();
    saveLink(h.db, 'u1', { name: 'Rei' }, 'auto', null);
    const m = member('u1', { roles: ['membro', 'verificado'], nickname: 'Moderador Oficial' });
    await enforceLinkedNickname(h.ctx, m);
    expect(m.setNickname).toHaveBeenCalledWith('Rei', expect.any(String));
    expect(h.audit.log).toHaveBeenCalledWith('Apelido reposto', 'info', expect.anything());
  });

  it('não mexe em quem não está ligado, nem com a opção desligada, nem em administradores', async () => {
    const h = setup();
    const solto = member('solto', { roles: ['membro', 'verificado'], nickname: 'X' });
    await enforceLinkedNickname(h.ctx, solto);
    saveLink(h.db, 'adm', { name: 'Adm' }, 'manual', 's');
    const adm = member('adm', { roles: ['membro', 'verificado'], nickname: 'Y', admin: true });
    await enforceLinkedNickname(h.ctx, adm);
    h.settings.setMany({ verification_lock_nickname: '' });
    saveLink(h.db, 'u1', { name: 'Rei' }, 'auto', null);
    const m = member('u1', { roles: ['membro', 'verificado'], nickname: 'Z' });
    await enforceLinkedNickname(h.ctx, m);
    for (const x of [solto, adm, m]) expect(x.setNickname).not.toHaveBeenCalled();
  });
});

describe('/verificacao (staff)', () => {
  const command = (m: any, sub: string, target: any, nick?: string) => interaction(m, {
    options: { getSubcommand: () => sub, getUser: () => target.user && { ...target.user, toString: () => `<@${target.id}>` }, getString: () => nick },
  });

  it('só a staff pode usar', async () => {
    const h = setup();
    const i = command(member('x'), 'info', member('u1'));
    await handleVerificationCommand(h.ctx, i);
    expect(lastText(i)).toContain('Só a staff');
    expect(i.deferReply).not.toHaveBeenCalled();
  });

  it('aprovar liga a conta, dá cargos e recusa nicks já ligados a outra pessoa', async () => {
    const h = setup();
    const staff = member('s', { roles: ['staff'] });
    const target = member('u1');
    const i = command(staff, 'aprovar', target, 'Rei');
    i.guild.members.fetch = vi.fn(async () => target);
    await handleVerificationCommand(h.ctx, i);
    expect(target.roles.add).toHaveBeenCalled();
    expect(getLink(h.db, 'u1')).toMatchObject({ habblet_name: 'Rei', method: 'manual', linked_by: 's' });

    const other = member('u2');
    const j = command(staff, 'aprovar', other, 'REI');
    j.guild.members.fetch = vi.fn(async () => other);
    await handleVerificationCommand(h.ctx, j);
    expect(lastText(j)).toContain('já está ligado');
    expect(other.roles.add).not.toHaveBeenCalled();
  });

  it('desvincular liberta a conta e regista', async () => {
    const h = setup();
    saveLink(h.db, 'u1', { name: 'Rei' }, 'auto', null);
    const i = command(member('s', { roles: ['staff'] }), 'desvincular', member('u1'));
    await handleVerificationCommand(h.ctx, i);
    expect(getLink(h.db, 'u1')).toBeUndefined();
    expect(h.audit.log).toHaveBeenCalledWith('Conta do Habblet desvinculada', 'warning', expect.anything());
  });
});

describe('verificação por print com contas ligadas', () => {
  it('a staff não consegue aprovar um nick que já pertence a outra pessoa', async () => {
    const h = setup();
    saveLink(h.db, 'dono', { name: 'Rei' }, 'auto', null);
    const target = member('u1');
    const msg: any = {
      id: 'src', content: 'Rei', channelId: 'v', member: target, author: { bot: false },
      attachments: { find: (fn: any) => [{ contentType: 'image/png', url: 'https://cdn.discordapp.com/x.png' }].find(fn) },
      reply: vi.fn(async () => ({ id: 'card' })),
    };
    await handleVerificationMessage(h.ctx, inTicket(h, msg));
    const id = (h.db.prepare('SELECT id FROM verifications').get() as { id: number }).id;
    const i = button(member('s', { roles: ['staff'] }), `verify:approve:${id}`);
    i.guild.members.fetch = vi.fn(async () => target);
    await handleVerificationButton(h.ctx, i);
    expect(lastText(i)).toContain('já está ligado');
    expect(target.roles.add).not.toHaveBeenCalled();
    expect(h.db.prepare('SELECT status FROM verifications').get()).toEqual({ status: 'pending' });
  });
});

describe('painel: novas opções', () => {
  const directory = { channels: [], roles: [] };
  const base = { embed_color: '#C9A227', verification_min_discord_days: '7', verification_min_habblet_days: '0' };
  it('valida números e interruptores', () => {
    const ok = validateSettings(new URLSearchParams({ ...base, verification_auto_enabled: '1' }), directory);
    expect(ok.errors).toEqual({});
    expect(ok.values.verification_auto_enabled).toBe('1');
    expect(ok.values.verification_lock_nickname).toBe('');
    const empty = validateSettings(new URLSearchParams({ ...base, verification_min_discord_days: '' }), directory);
    expect(empty.values.verification_min_discord_days).toBe('7');
    const bad = validateSettings(new URLSearchParams({ ...base, verification_min_discord_days: '-1' }), directory);
    expect(bad.errors.verification_min_discord_days).toBeDefined();
    const big = validateSettings(new URLSearchParams({ ...base, verification_min_habblet_days: '99999' }), directory);
    expect(big.errors.verification_min_habblet_days).toBeDefined();
  });
});
