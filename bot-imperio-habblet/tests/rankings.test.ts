import { describe, expect, it, vi } from 'vitest';
import type { Ranking, SiteApi } from '../src/integrations/site.js';
import {
  MAX_POINTS_PER_GIVER_PER_DAY, currentSeason, handleGivePoints, handleResetButton, handleResetRanking,
  renderSiteRanking, renderTeamRanking, safeName, selectedSiteRankings, syncSiteRankings, teamTotals,
} from '../src/features/rankings.js';
import { fakeChannel, fakeContext } from './helpers.js';

const ranking = (items: [string, string][], extra: Partial<Ranking> = {}): Ranking => ({
  title: undefined, url: undefined, updated_at: undefined,
  items: items.map(([name, value_label], i) => ({ position: i + 1, name, value_label })),
  ...extra,
});

describe('rankings do site', () => {
  it('só aceita rankings que existem, sem repetidos', () => {
    expect(selectedSiteRankings('recordes, Tempo-Online,recordes,lixo,')).toEqual(['recordes', 'tempo-online']);
  });

  it('nomes de jogadores não quebram nem formatam o painel', () => {
    expect(safeName('**Rei**\n@everyone')).toBe('\\*\\*Rei\\*\\* @everyone');
    expect(safeName('x'.repeat(50))).toHaveLength(32);
  });

  it('mostra exatamente os nomes e valores do site, pela posição, sem mencionar ninguém', () => {
    const { ctx } = fakeContext();
    const data = ranking([['caua', '25 recordes'], ['NYC', '23 recordes']], { url: 'https://imperiohabblet.com/ranking/recordes' });
    data.items.reverse();
    const payload = renderSiteRanking(ctx, 'recordes', data);
    const embed = (payload.embeds![0] as any).toJSON();
    expect(embed.title).toBe('Ranking de Recordes — Império Habblet');
    expect(embed.description.split('\n')).toEqual(['🥇 **caua** — 25 recordes', '🥈 **NYC** — 23 recordes']);
    expect(embed.url).toBe('https://imperiohabblet.com/ranking/recordes');
    expect(payload.allowedMentions).toEqual({ parse: [] });
  });

  it('publica um painel por ranking e retira os que saem da lista', async () => {
    const channel = fakeChannel('rk');
    const site = { getRanking: vi.fn(async () => ranking([['Martinha', '717h 49m online']])) } as unknown as SiteApi;
    const h = fakeContext({ site, channels: [channel] });
    h.settings.setMany({ ranking_channel_id: 'rk', site_rankings: 'recordes,tempo-online' });
    await syncSiteRankings(h.ctx);
    expect(channel.send).toHaveBeenCalledTimes(2);
    expect(site.getRanking).toHaveBeenCalledWith('tempo-online', 10);

    h.settings.setMany({ site_rankings: 'recordes' });
    await syncSiteRankings(h.ctx);
    expect(channel.messages.delete).toHaveBeenCalledOnce();
  });

  it('se o site falhar, o painel anterior não é apagado', async () => {
    const channel = fakeChannel('rk');
    const site = { getRanking: vi.fn(async () => { throw new Error('503'); }) } as unknown as SiteApi;
    const h = fakeContext({ site, channels: [channel] });
    h.settings.setMany({ ranking_channel_id: 'rk' });
    await expect(syncSiteRankings(h.ctx)).rejects.toThrow('503');
    expect(channel.messages.delete).not.toHaveBeenCalled();
    expect(channel.messages.edit).not.toHaveBeenCalled();
  });
});

function setupTeam() {
  const channel = fakeChannel('eq');
  const h = fakeContext({ channels: [channel] });
  h.settings.setMany({ team_ranking_channel_id: 'eq', team_role_ids: 'equipe', staff_role_ids: 'staff' });
  const members = new Map<string, any>();
  const guildObj = (h.ctx.client.guilds as any).cache.get('1');
  guildObj.members = { cache: members, fetch: vi.fn(async (id: string) => { const m = members.get(id); if (!m) throw new Error('Unknown Member'); return m; }) };
  const add = (id: string, roles: string[], opts: { admin?: boolean; bot?: boolean } = {}) => {
    const m = { id, displayName: `Nome-${id}`, user: { id, tag: `${id}#0`, bot: opts.bot ?? false }, roles: { cache: new Map(roles.map((r) => [r, {}])) }, permissions: { has: () => opts.admin ?? false }, toString: () => `<@${id}>` };
    members.set(id, m);
    return m;
  };
  return { ...h, channel, members, add, guildObj };
}

function giveCommand(t: ReturnType<typeof setupTeam>, actor: any, target: any, amount: number | null, reason = 'Atendeu um ticket') {
  return {
    member: actor, user: { ...actor.user, toString: () => `<@${actor.id}>` }, guild: t.guildObj,
    options: { getUser: () => target.user, getInteger: () => amount, getString: () => reason },
    reply: vi.fn(async () => undefined), deferReply: vi.fn(async () => undefined), editReply: vi.fn(async () => undefined),
    update: vi.fn(async () => undefined),
  } as any;
}
const text = (i: any) => { const c = (i.editReply.mock.calls.at(-1) ?? i.reply.mock.calls.at(-1) ?? i.update.mock.calls.at(-1))?.[0]; return typeof c === 'string' ? c : c?.content; };

describe('ranking da equipe', () => {
  it('dá pontos, regista o motivo e atualiza o painel', async () => {
    const t = setupTeam();
    const staff = t.add('s', ['staff']);
    const ana = t.add('ana', ['equipe']);
    await handleGivePoints(t.ctx, giveCommand(t, staff, ana, 2));
    expect(teamTotals(t.ctx)).toEqual([{ user_id: 'ana', user_name: 'Nome-ana', total: 2 }]);
    expect(t.audit.log).toHaveBeenCalledWith('Pontos dados à equipe', 'success', expect.arrayContaining([['Motivo', 'Atendeu um ticket']]));
    const embed = t.channel.sent[0].embeds[0].toJSON();
    expect(embed.description).toBe('🥇 **Nome-ana** — 2 missões cumpridas');
  });

  it('ninguém dá pontos a si próprio, nem a quem não é da equipe, nem a bots', async () => {
    const t = setupTeam();
    const staff = t.add('s', ['staff', 'equipe']);
    const de = t.add('fora', []);
    const bot = t.add('b', ['equipe'], { bot: true });
    for (const target of [staff, de, bot]) {
      const i = giveCommand(t, staff, target, 1);
      await handleGivePoints(t.ctx, i);
      expect(text(i)).toMatch(/ti próprio|Só membros da equipe|Bots/);
    }
    expect(teamTotals(t.ctx)).toEqual([]);
  });

  it('só quem tem permissão pode dar pontos', async () => {
    const t = setupTeam();
    const i = giveCommand(t, t.add('x', ['equipe']), t.add('ana', ['equipe']), 1);
    await handleGivePoints(t.ctx, i);
    expect(text(i)).toContain('Não tens permissão');
  });

  it('limita os pontos por dia e não deixa ficar abaixo de zero', async () => {
    const t = setupTeam();
    const staff = t.add('s', ['staff']);
    const ana = t.add('ana', ['equipe']);
    await handleGivePoints(t.ctx, giveCommand(t, staff, ana, 10));
    await handleGivePoints(t.ctx, giveCommand(t, staff, ana, 10));
    const over = giveCommand(t, staff, ana, 1);
    await handleGivePoints(t.ctx, over);
    expect(text(over)).toContain(`limite é ${MAX_POINTS_PER_GIVER_PER_DAY}`);

    const t2 = setupTeam();
    const s2 = t2.add('s', ['staff']);
    const bia = t2.add('bia', ['equipe']);
    await handleGivePoints(t2.ctx, giveCommand(t2, s2, bia, 1));
    const neg = giveCommand(t2, s2, bia, -3);
    await handleGivePoints(t2.ctx, neg);
    expect(text(neg)).toContain('só tem 1 pontos');
    expect(teamTotals(t2.ctx)[0]!.total).toBe(1);
  });

  it('quem saiu aparece pelo último nome, nunca como um ID', async () => {
    const t = setupTeam();
    const staff = t.add('s', ['staff']);
    const ana = t.add('ana', ['equipe']);
    await handleGivePoints(t.ctx, giveCommand(t, staff, ana, 1));
    t.members.delete('ana');
    const embed = ((await renderTeamRanking(t.ctx)).embeds![0] as any).toJSON();
    expect(embed.description).toBe('🥇 **Nome-ana (saiu do servidor)** — 1 missão cumprida');
  });

  it('reiniciar pede permissão e confirmação, guarda o histórico e não salta temporadas com dois cliques', async () => {
    const t = setupTeam();
    const staff = t.add('s', ['staff']);
    await handleGivePoints(t.ctx, giveCommand(t, staff, t.add('ana', ['equipe']), 3));

    const denied = giveCommand(t, staff, staff, null);
    await handleResetRanking(t.ctx, denied);
    expect(text(denied)).toContain('Não tens permissão');

    const admin = t.add('adm', [], { admin: true });
    const ask = giveCommand(t, admin, admin, null);
    await handleResetRanking(t.ctx, ask);
    expect(ask.reply.mock.calls[0][0].components).toHaveLength(1);

    const click = () => ({ ...giveCommand(t, admin, admin, null), customId: 'teamreset:confirm:1' });
    const first = click();
    const second = click();
    await handleResetButton(t.ctx, first as any);
    await handleResetButton(t.ctx, second as any);
    expect(currentSeason(t.ctx)).toBe(2);
    expect(text(second)).toContain('já tinha sido reiniciado');
    expect(teamTotals(t.ctx)).toEqual([]);
    expect(teamTotals(t.ctx, 1)[0]!.total).toBe(3);
    expect(t.audit.log).toHaveBeenCalledWith('Ranking da equipe reiniciado', 'warning', expect.anything());
  });
});
