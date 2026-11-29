import { MessageFlags, escapeMarkdown, type ChatInputCommandInteraction } from 'discord.js';
import { isStaff, type AppContext } from '../context.js';
import { discordCode, errorMessage } from '../lib/format.js';
import { getLink, removeLink, restoreLink, saveLink } from './habbletLinks.js';
import { closeOpenVerificationRequests } from './verification.js';

type CachedCommand = ChatInputCommandInteraction<'cached'>;

const UNKNOWN_MEMBER = 10007;
const NICK_PATTERN = /^[\p{L}\p{N}\-_=?!@:.,]{2,32}$/u;

/** /verificacao info | aprovar | desvincular — só para a staff da verificação. */
export async function handleVerificationCommand(ctx: AppContext, interaction: CachedCommand): Promise<void> {
  // A permissão por omissão esconde o comando, mas a verificação no próprio bot é a que conta.
  if (!isStaff(interaction.member, ctx.settings.staffRoles('verification_staff_role_ids'))) {
    await interaction.reply({ content: 'Só a staff responsável pela verificação pode usar este comando.', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const user = interaction.options.getUser('membro', true);
  switch (interaction.options.getSubcommand()) {
    case 'info': {
      const link = getLink(ctx.db, user.id);
      await interaction.editReply({
        content: link
          ? `${user} está ligado(a) à conta **${escapeMarkdown(link.habblet_name)}**${link.habblet_id ? ` (ID ${link.habblet_id})` : ''}, `
            + `${link.method === 'auto' ? 'por verificação automática' : link.method === 'declarado' ? 'declarado pelo próprio membro (/nick definir), sem confirmação' : `aprovado(a) por <@${link.linked_by}>`} em <t:${Math.floor(link.linked_at / 1000)}:f>.`
          : `${user} não tem nenhuma conta do Habblet ligada.`,
        allowedMentions: { parse: [] },
      });
      return;
    }
    case 'desvincular': {
      const link = getLink(ctx.db, user.id);
      if (!link || !removeLink(ctx.db, user.id)) {
        await interaction.editReply({ content: `${user} não tem nenhuma conta do Habblet ligada.`, allowedMentions: { parse: [] } });
        return;
      }
      await ctx.audit.log('Conta do Habblet desvinculada', 'warning', [
        ['Utilizador', `${user} (${user.tag})`],
        ['Conta do Habblet', link.habblet_name],
        ['Desvinculada por', `${interaction.user} (${interaction.user.tag})`],
      ]);
      await interaction.editReply({
        content: `A conta **${escapeMarkdown(link.habblet_name)}** foi desvinculada de ${user}. Os cargos não foram alterados.`,
        allowedMentions: { parse: [] },
      });
      return;
    }
    case 'aprovar':
      return approveManually(ctx, interaction, user.id);
  }
}

async function approveManually(ctx: AppContext, interaction: CachedCommand, userId: string): Promise<void> {
  const nick = interaction.options.getString('nick', true).trim();
  if (!NICK_PATTERN.test(nick)) {
    await interaction.editReply('Esse nick tem caracteres que o Habblet não aceita.');
    return;
  }
  const roles = ctx.settings.ids('verified_role_ids');
  if (roles.length === 0) {
    await interaction.editReply('Ainda não há cargos de verificação configurados no painel.');
    return;
  }
  let member;
  try {
    member = await interaction.guild.members.fetch(userId);
  } catch (err) {
    await interaction.editReply(discordCode(err) === UNKNOWN_MEMBER ? 'Essa pessoa não está no servidor.' : `Não foi possível encontrar o membro: ${errorMessage(err)}`);
    return;
  }
  const saved = saveLink(ctx.db, userId, { name: nick }, 'manual', interaction.user.id);
  if (!saved.ok) {
    await interaction.editReply({
      content: `O nick **${escapeMarkdown(nick)}** já está ligado a <@${saved.ownerId}>. Se for um engano, usa \`/verificacao desvincular\` nessa pessoa primeiro.`,
      allowedMentions: { parse: [] },
    });
    return;
  }
  try {
    await member.roles.add(roles, `Verificação aprovada manualmente por ${interaction.user.tag}`);
  } catch (err) {
    restoreLink(ctx.db, userId, saved.previous);
    await interaction.editReply(`Não foi possível dar os cargos: ${errorMessage(err)}. Confirma se o cargo do bot está acima dos cargos a atribuir.`);
    return;
  }
  let nickNote = '';
  if (member.manageable) {
    await member.setNickname(nick, `Verificação aprovada por ${interaction.user.tag}`).catch(() => { nickNote = ' O apelido não pôde ser alterado.'; });
  } else {
    nickNote = ' O apelido não foi alterado (hierarquia de cargos).';
  }
  await closeOpenVerificationRequests(ctx, userId, `Aprovado por ${interaction.user}`);
  const roleNames = roles.map((r) => interaction.guild.roles.cache.get(r)?.name ?? r).join(' + ');
  await ctx.audit.log('Verificação aprovada manualmente', 'success', [
    ['Utilizador', `${member} (${member.user.tag})`],
    ['Conta do Habblet', nick],
    ['Aprovado por', `${interaction.user} (${interaction.user.tag})`],
    ['Cargos atribuídos', roleNames],
  ]);
  await interaction.editReply({ content: `${member} foi verificado(a) como **${escapeMarkdown(nick)}**.${nickNote}`, allowedMentions: { parse: [] } });
}
