import { MessageFlags, escapeMarkdown, type ChatInputCommandInteraction, type Guild } from 'discord.js';
import { isStaff, type AppContext } from '../context.js';
import { errorMessage } from '../lib/format.js';
import { getLink, restoreLink, saveLink } from './habbletLinks.js';

type CachedCommand = ChatInputCommandInteraction<'cached'>;

const NICK = /^[\p{L}\p{N}\-=?!@:.,_]{2,32}$/u;

/**
 * /meunick nick — o membro escolhe o nick do Habblet: o bot troca o apelido e dá os cargos do painel.
 * /darnick membro nick — a staff (ou um administrador) faz o mesmo por outra pessoa.
 * Não mexe nos canais de voz privados do app: esses só se ligam pelo próprio jogo, para ninguém se passar por outro nick.
 */
export async function handleMeuNickCommand(ctx: AppContext, interaction: CachedCommand): Promise<void> {
  const responder = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  const darnick = interaction.commandName === 'darnick';
  if (!darnick && !ctx.settings.flag('meunick_enabled')) {
    await responder('O /meunick não está ligado neste servidor.');
    return;
  }
  const nick = interaction.options.getString('nick', true).trim();
  if (!NICK.test(nick)) {
    await responder('Nick inválido. Use de 2 a 32 caracteres, sem espaços, como no Habblet.');
    return;
  }
  const alvoUser = darnick ? interaction.options.getUser('membro', true) : null;
  const porStaff = darnick;
  if (porStaff && !isStaff(interaction.member, ctx.settings.staffRoles('verification_staff_role_ids'))) {
    await responder('Só a staff pode usar o /darnick. Para você mesmo, use `/meunick nick`.');
    return;
  }
  if (alvoUser?.bot) {
    await responder('Bots não têm nick do Habblet.');
    return;
  }
  const userId = alvoUser?.id ?? interaction.user.id;
  const atual = getLink(ctx.db, userId);
  if (!porStaff && atual && atual.method !== 'declarado' && atual.habblet_name.toLowerCase() !== nick.toLowerCase()) {
    await responder(`Seu nick já foi confirmado pela staff como **${escapeMarkdown(atual.habblet_name)}**. Para trocar, fale com a staff.`);
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const member = porStaff ? await interaction.guild.members.fetch(userId).catch(() => null) : interaction.member;
  if (!member) {
    await interaction.editReply('Essa pessoa não está no servidor.');
    return;
  }
  const saved = saveLink(ctx.db, userId, { name: nick }, porStaff ? 'manual' : 'declarado', interaction.user.id);
  if (!saved.ok) {
    await interaction.editReply({
      content: porStaff
        ? `O nick **${escapeMarkdown(nick)}** já está ligado a <@${saved.ownerId}>. Use \`/verificacao desvincular\` nessa pessoa primeiro.`
        : `O nick **${escapeMarkdown(nick)}** já é de outro membro. Se ele é seu, fale com a staff.`,
      allowedMentions: { parse: [] },
    });
    return;
  }
  const roles = ctx.settings.ids('meunick_role_ids').filter((r) => !member.roles.cache.has(r));
  if (roles.length > 0) {
    try {
      await member.roles.add(roles, porStaff ? `/darnick por ${interaction.user.tag}` : '/meunick');
    } catch (err) {
      restoreLink(ctx.db, userId, saved.previous);
      await interaction.editReply(`Não consegui dar o cargo: ${errorMessage(err)}. O cargo do bot precisa estar acima do cargo a dar, com "Gerenciar cargos".`);
      return;
    }
  }
  let nota = '';
  if (!member.manageable) {
    nota = interaction.guild.ownerId === userId
      ? '\nO Discord não deixa nenhum bot mudar o apelido do dono do servidor.'
      : '\nO apelido não mudou: o cargo do bot precisa estar acima do cargo dessa pessoa.';
  } else if (member.nickname !== nick) {
    await member.setNickname(nick, porStaff ? `/darnick por ${interaction.user.tag}` : '/meunick')
      .catch(() => { nota = '\nO apelido não pôde ser alterado (o bot precisa de "Gerenciar apelidos").'; });
  }
  const nomes = roles.map((r) => interaction.guild.roles.cache.get(r)?.name ?? r).join(' + ');
  await ctx.audit.log(porStaff ? 'Nick dado pela staff (/darnick)' : 'Nick definido pelo membro (/meunick)', 'info', [
    ['Membro', `<@${userId}> (\`${userId}\`)`],
    ['Nick', saved.previous ? `${saved.previous.habblet_name} → ${nick}` : nick],
    ...(porStaff ? [['Por', `${interaction.user} (${interaction.user.tag})`] as [string, string]] : []),
    ...(nomes ? [['Cargos dados', nomes] as [string, string]] : []),
  ]);
  const quem = porStaff ? `<@${userId}> agora é` : 'Agora você é';
  await interaction.editReply({ content: `✅ ${quem} **${escapeMarkdown(nick)}**${nomes ? ` e ganhou ${nomes}` : ''}.${nota}`, allowedMentions: { parse: [] } });
}

export interface ResultadoNicks { total: number; apelidos: number; cargos: number; semPermissao: number; fora: number }

/**
 * Repõe o apelido e os cargos do /meunick em todos os membros que já têm um nick guardado.
 * Corre quando o bot liga (com o /meunick ligado) e pelo /atualizar-nicks.
 */
export async function aplicarNicks(ctx: AppContext, guild: Guild): Promise<ResultadoNicks> {
  const r: ResultadoNicks = { total: 0, apelidos: 0, cargos: 0, semPermissao: 0, fora: 0 };
  const links = ctx.db.prepare('SELECT discord_id, habblet_name FROM habblet_links').all() as { discord_id: string; habblet_name: string }[];
  const roleIds = ctx.settings.ids('meunick_role_ids');
  for (const l of links) {
    r.total++;
    const member = await guild.members.fetch(l.discord_id).catch(() => null);
    if (!member) { r.fora++; continue; }
    const faltam = roleIds.filter((id) => !member.roles.cache.has(id));
    if (faltam.length > 0 && await member.roles.add(faltam, '/meunick: repor o cargo').then(() => true, () => false)) r.cargos++;
    if (member.nickname === l.habblet_name) continue;
    if (!member.manageable) { r.semPermissao++; continue; }
    if (await member.setNickname(l.habblet_name, '/meunick: repor o apelido').then(() => true, () => false)) r.apelidos++;
    else r.semPermissao++;
  }
  return r;
}

/** /atualizar-nicks — a staff põe o apelido e o cargo de toda a gente que já escolheu o nick. */
export async function handleAtualizarNicks(ctx: AppContext, interaction: CachedCommand): Promise<void> {
  if (!isStaff(interaction.member, ctx.settings.staffRoles('verification_staff_role_ids'))) {
    await interaction.reply({ content: 'Só a staff pode usar este comando.', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const r = await aplicarNicks(ctx, interaction.guild);
  await interaction.editReply(textoNicks(r));
}

export function textoNicks(r: ResultadoNicks): string {
  if (r.total === 0) return 'Ninguém escolheu o nick ainda (use /meunick ou /darnick).';
  const linhas = [`✅ ${r.total} ${r.total === 1 ? 'pessoa conferida' : 'pessoas conferidas'}: ${r.apelidos} ${r.apelidos === 1 ? 'apelido trocado' : 'apelidos trocados'}, ${r.cargos} com cargo novo.`];
  if (r.semPermissao) linhas.push(`⚠️ ${r.semPermissao} sem trocar o apelido: o cargo delas está acima do cargo do bot (ou é o dono do servidor).`);
  if (r.fora) linhas.push(`${r.fora} já não ${r.fora === 1 ? 'está' : 'estão'} no servidor.`);
  return linhas.join('\n');
}
