import { describe, expect, it, vi } from 'vitest';
import { aplicarNicks, handleMeuNickCommand, textoNicks } from '../src/features/meuNick.js';
import { saveLink } from '../src/features/habbletLinks.js';
import { getLink } from '../src/features/habbletLinks.js';
import { fakeContext } from './helpers.js';

const ADMIN = 1n << 3n;

function member(id: string, opts: { admin?: boolean; manageable?: boolean } = {}) {
  return {
    id,
    nickname: null as string | null,
    user: { id, tag: `${id}#0`, bot: false },
    manageable: opts.manageable ?? true,
    permissions: { has: (p: bigint) => !!opts.admin && p === ADMIN },
    roles: { cache: new Map<string, unknown>(), add: vi.fn(async () => undefined) },
    setNickname: vi.fn(async function (this: any, n: string) { this.nickname = n; }),
  } as any;
}

function command(actor: any, options: { nick: string; membro?: any }, others: any[] = []) {
  const all = new Map([actor, ...others].map((m) => [m.id, m]));
  return {
    commandName: options.membro ? 'darnick' : 'meunick',
    member: actor,
    user: { ...actor.user, toString: () => `<@${actor.id}>` },
    guild: { ownerId: 'dono', roles: { cache: new Map([['r1', { name: 'Membro' }]]) }, members: { fetch: vi.fn(async (id: string) => { const m = all.get(id); if (!m) throw new Error('x'); return m; }) } },
    options: { getString: () => options.nick, getUser: () => options.membro?.user ?? null },
    reply: vi.fn(async () => undefined), deferReply: vi.fn(async () => undefined), editReply: vi.fn(async () => undefined),
  } as any;
}

const texto = (i: any) => { const c = (i.editReply.mock.calls.at(-1) ?? i.reply.mock.calls.at(-1))[0]; return typeof c === 'string' ? c : c.content; };

function ligado() {
  const f = fakeContext();
  f.settings.setMany({ meunick_enabled: '1', meunick_role_ids: 'r1' });
  return f;
}

describe('/meunick', () => {
  it('desligado no painel: não faz nada', async () => {
    const { ctx } = fakeContext();
    const eu = member('a');
    const i = command(eu, { nick: 'Cobra' });
    await handleMeuNickCommand(ctx, i);
    expect(texto(i)).toContain('não está ligado');
    expect(eu.setNickname).not.toHaveBeenCalled();
  });

  it('o membro novo troca o próprio apelido e ganha o cargo', async () => {
    const { ctx, db, audit } = ligado();
    const eu = member('a');
    const i = command(eu, { nick: 'Cobra' });
    await handleMeuNickCommand(ctx, i);
    expect(eu.setNickname).toHaveBeenCalledWith('Cobra', '/meunick');
    expect(eu.roles.add).toHaveBeenCalledWith(['r1'], '/meunick');
    expect(getLink(db, 'a')?.habblet_name).toBe('Cobra');
    expect(texto(i)).toContain('ganhou Membro');
    expect(audit.log).toHaveBeenCalled();
  });

  it('nick inválido ou de outra pessoa é recusado', async () => {
    const { ctx } = ligado();
    const i1 = command(member('a'), { nick: 'com espaço' });
    await handleMeuNickCommand(ctx, i1);
    expect(texto(i1)).toContain('Nick inválido');
    await handleMeuNickCommand(ctx, command(member('a'), { nick: 'Cobra' }));
    const outro = member('b');
    const i2 = command(outro, { nick: 'cobra' });
    await handleMeuNickCommand(ctx, i2);
    expect(texto(i2)).toContain('já é de outro membro');
    expect(outro.roles.add).not.toHaveBeenCalled();
  });

  it('quem não é staff não usa o /darnick', async () => {
    const { ctx } = ligado();
    const alvo = member('b');
    const i = command(member('a'), { nick: 'Amiga', membro: alvo }, [alvo]);
    await handleMeuNickCommand(ctx, i);
    expect(texto(i)).toContain('Só a staff');
    expect(alvo.setNickname).not.toHaveBeenCalled();
  });

  it('a staff dá o nick a outra pessoa com /darnick', async () => {
    const { ctx, db } = ligado();
    const alvo = member('b');
    const i = command(member('adm', { admin: true }), { nick: 'Amiga', membro: alvo }, [alvo]);
    await handleMeuNickCommand(ctx, i);
    expect(alvo.setNickname).toHaveBeenCalledWith('Amiga', '/darnick por adm#0');
    expect(alvo.roles.add).toHaveBeenCalledWith(['r1'], '/darnick por adm#0');
    expect(getLink(db, 'b')?.method).toBe('manual');
    // depois disso o próprio membro não troca sozinho para outro nick
    const i2 = command(alvo, { nick: 'Outra' });
    await handleMeuNickCommand(ctx, i2);
    expect(texto(i2)).toContain('confirmado pela staff');
  });

  it('/darnick funciona mesmo com o /meunick desligado', async () => {
    const { ctx } = fakeContext();
    const alvo = member('b');
    const i = command(member('adm', { admin: true }), { nick: 'Amiga', membro: alvo }, [alvo]);
    await handleMeuNickCommand(ctx, i);
    expect(alvo.setNickname).toHaveBeenCalledWith('Amiga', '/darnick por adm#0');
  });

  it('se o cargo falhar, desfaz o nick guardado', async () => {
    const { ctx, db } = ligado();
    const eu = member('a');
    eu.roles.add = vi.fn(async () => { throw new Error('Missing Permissions'); });
    const i = command(eu, { nick: 'Cobra' });
    await handleMeuNickCommand(ctx, i);
    expect(texto(i)).toContain('Não consegui dar o cargo');
    expect(getLink(db, 'a')).toBeUndefined();
  });

  it('o dono do servidor: avisa que o Discord não deixa mudar o apelido', async () => {
    const { ctx } = ligado();
    const dono = member('dono', { manageable: false });
    const i = command(dono, { nick: 'Cobra' });
    await handleMeuNickCommand(ctx, i);
    expect(dono.setNickname).not.toHaveBeenCalled();
    expect(texto(i)).toContain('dono do servidor');
  });

  it('aplicarNicks repõe apelido e cargo de quem já tem nick', async () => {
    const { ctx, db } = ligado();
    saveLink(db, 'a', { name: 'Cobra' }, 'declarado', 'a');
    saveLink(db, 'b', { name: 'Amiga' }, 'manual', 'adm');
    saveLink(db, 'c', { name: 'Sumiu' }, 'declarado', 'c');
    const a = member('a'); const b = member('b', { manageable: false });
    const guild = { members: { fetch: vi.fn(async (id: string) => { const m = ({ a, b } as any)[id]; if (!m) throw new Error('x'); return m; }) } } as any;
    const r = await aplicarNicks(ctx, guild);
    expect(r).toEqual({ total: 3, apelidos: 1, cargos: 2, semPermissao: 1, fora: 1 });
    expect(a.setNickname).toHaveBeenCalledWith('Cobra', '/meunick: repor o apelido');
    expect(b.setNickname).not.toHaveBeenCalled();
    expect(textoNicks(r)).toContain('acima do cargo do bot');
  });
});
