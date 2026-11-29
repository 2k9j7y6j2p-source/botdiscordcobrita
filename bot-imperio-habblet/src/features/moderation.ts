import {
  MessageFlags, PermissionFlagsBits,
  type ChatInputCommandInteraction, type GuildMember, type PartialGuildMember,
} from 'discord.js';
import { baseEmbed, COLORS, getTextChannel, type AppContext } from '../context.js';
import { clip, discordCode, discordDate, errorMessage } from '../lib/format.js';

type CachedCommand = ChatInputCommandInteraction<'cached'>;

const UNKNOWN_MEMBER = 10007;
const DAY_MS = 24 * 60 * 60_000;

/** Durações aceites no /mutar, em minutos (o Discord não permite mais de 28 dias). */
export const MUTE_DURATIONS: Record<string, number> = {
  '10m': 10, '1h': 60, '6h': 360, '1d': 1440, '3d': 4320, '7d': 10080, '28d': 40320,
};

/**
 * Porque é que `actor` não pode punir `target`, ou null se pode.
 * Ninguém pune o dono, a si próprio, o bot, ou alguém com cargo igual ou acima do seu.
 */
export function hierarchyProblem(actor: GuildMember, target: GuildMember, botId: string): string | null {
  const guild = target.guild;
  if (target.id === actor.id) return 'Não podes aplicar isto a ti próprio(a).';
  if (target.id === botId) return 'Não podes aplicar isto ao bot.';
  if (target.id === guild.ownerId) return 'Ninguém pode aplicar isto ao dono do servidor.';
  // Não depende só da ordem dos cargos: se um cargo de staff ficar por engano acima de um cargo
  // com Administrador, quem não é administrador continua sem poder punir um administrador.
  const actorIsAdmin = actor.id === guild.ownerId || actor.permissions.has(PermissionFlagsBits.Administrator);
  if (!actorIsAdmin && target.permissions.has(PermissionFlagsBits.Administrator)) {
    return 'Só um administrador pode aplicar isto a outro administrador.';
  }
  if (actor.id !== guild.ownerId && actor.roles.highest.comparePositionTo(target.roles.highest) <= 0) {
    return 'Só podes aplicar isto a membros com cargo abaixo do teu.';
  }
  return null;
}

async function resolveTarget(interaction: CachedCommand): Promise<GuildMember | null> {
  const user = interaction.options.getUser('membro', true);
  try {
    return await interaction.guild.members.fetch(user.id);
  } catch (err) {
    if (discordCode(err) === UNKNOWN_MEMBER) return null;
    throw err;
  }
}

/** /kickar membro motivo */
export async function handleKickCommand(ctx: AppContext, interaction: CachedCommand): Promise<void> {
  // A permissão nativa do Discord é a referência: o bot volta a confirmá-la em vez de confiar só no menu.
  if (!interaction.member.permissions.has(PermissionFlagsBits.KickMembers)) {
    await interaction.reply({ content: 'Precisas da permissão **Expulsar membros** para usar este comando.', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const reason = clip(interaction.options.getString('motivo', true).trim(), 400);
  const target = await resolveTarget(interaction);
  if (!target) {
    await interaction.editReply('Essa pessoa não está no servidor.');
    return;
  }
  const problem = hierarchyProblem(interaction.member, target, ctx.client.user!.id);
  if (problem) {
    await interaction.editReply(problem);
    return;
  }
  if (!target.kickable) {
    await interaction.editReply('O bot não pode expulsar este membro. Confirma se o cargo do bot está acima do dele.');
    return;
  }
  const tag = target.user.tag;
  // A mensagem privada tem de ir antes: depois da expulsão já não há servidor em comum.
  await target.send({ content: clip(`Foste expulso(a) do servidor ${interaction.guild.name}. Motivo: ${reason}`, 2000), allowedMentions: { parse: [] } }).catch(() => undefined);
  try {
    await target.kick(`${interaction.user.tag}: ${reason}`);
  } catch (err) {
    await interaction.editReply(`Não foi possível expulsar: ${errorMessage(err)}`);
    return;
  }
  await ctx.audit.log('Membro expulso', 'danger', [
    ['Utilizador', `<@${target.id}> (${tag})`],
    ['Expulso por', `${interaction.user} (${interaction.user.tag})`],
    ['Motivo', reason],
  ]);
  await interaction.editReply(`${tag} foi expulso(a).`);
}

/** /mutar membro duracao motivo — "remover" tira o castigo antes do tempo. */
export async function handleMuteCommand(ctx: AppContext, interaction: CachedCommand): Promise<void> {
  if (!interaction.member.permissions.has(PermissionFlagsBits.ModerateMembers)) {
    await interaction.reply({ content: 'Precisas da permissão **Castigar membros** para usar este comando.', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const duration = interaction.options.getString('duracao', true);
  const reason = clip(interaction.options.getString('motivo', true).trim(), 400);
  const target = await resolveTarget(interaction);
  if (!target) {
    await interaction.editReply('Essa pessoa não está no servidor.');
    return;
  }
  const problem = hierarchyProblem(interaction.member, target, ctx.client.user!.id);
  if (problem) {
    await interaction.editReply(problem);
    return;
  }
  if (!target.moderatable) {
    await interaction.editReply('O bot não pode castigar este membro (administradores e cargos acima do bot não podem ser castigados).');
    return;
  }
  const minutes = duration === 'remover' ? 0 : MUTE_DURATIONS[duration];
  if (minutes === undefined) {
    await interaction.editReply('Duração inválida.');
    return;
  }
  try {
    await target.timeout(minutes ? minutes * 60_000 : null, `${interaction.user.tag}: ${reason}`);
  } catch (err) {
    await interaction.editReply(`Não foi possível aplicar: ${errorMessage(err)}`);
    return;
  }
  const until = minutes ? discordDate(Date.now() + minutes * 60_000) : null;
  await ctx.audit.log(minutes ? 'Membro castigado' : 'Castigo removido', minutes ? 'warning' : 'info', [
    ['Utilizador', `${target} (${target.user.tag})`],
    ['Por', `${interaction.user} (${interaction.user.tag})`],
    ...(until ? [['Até', until] as [string, string]] : []),
    ['Motivo', reason],
  ]);
  await interaction.editReply(minutes ? `${target.user.tag} ficou de castigo até ${until}.` : `O castigo de ${target.user.tag} foi removido.`);
}

/** Registo de entradas e saídas, com aviso para contas criadas há pouco tempo. */
export async function logMemberMovement(ctx: AppContext, member: GuildMember | PartialGuildMember, kind: 'join' | 'leave'): Promise<void> {
  const channel = await getTextChannel(ctx, ctx.settings.get('member_log_channel_id'));
  if (!channel) return;
  const created = member.user.createdTimestamp;
  const ageDays = Math.floor((Date.now() - created) / DAY_MS);
  const minDays = ctx.settings.int('verification_min_discord_days');
  const fields = [
    { name: 'Utilizador', value: `<@${member.id}> (${member.user.tag})` },
    { name: 'ID', value: member.id, inline: true },
    { name: 'Conta criada', value: `${discordDate(created)}${minDays > 0 && ageDays < minDays ? ' ⚠️ conta recente' : ''}`, inline: true },
  ];
  if (kind === 'leave') {
    const roles = member.partial ? [] : [...member.roles.cache.values()].filter((r) => r.id !== member.guild.id).map((r) => r.name);
    if (member.joinedTimestamp) fields.push({ name: 'Tinha entrado', value: discordDate(member.joinedTimestamp), inline: true });
    if (roles.length) fields.push({ name: 'Cargos', value: clip(roles.join(', '), 1000), inline: false });
  }
  const embed = baseEmbed(ctx)
    .setColor(kind === 'join' ? COLORS.success : COLORS.neutral)
    .setTitle(kind === 'join' ? 'Entrou no servidor' : 'Saiu do servidor')
    .setThumbnail(member.user.displayAvatarURL({ size: 128 }))
    .addFields(fields);
  await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
}
