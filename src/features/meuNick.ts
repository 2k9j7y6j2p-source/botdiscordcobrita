import { MessageFlags, escapeMarkdown, type ChatInputCommandInteraction } from 'discord.js';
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
