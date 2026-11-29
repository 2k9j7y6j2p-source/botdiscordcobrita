import { MessageFlags, escapeMarkdown, type ChatInputCommandInteraction } from 'discord.js';
import { baseEmbed, type AppContext } from '../context.js';
import { clip } from '../lib/format.js';

export async function handleProfile(ctx: AppContext, interaction: ChatInputCommandInteraction<'cached'>): Promise<void> {
  if (!ctx.habblet.profileEnabled) {
    await interaction.reply({ content: 'A consulta de perfis ainda não está disponível: falta a ligação à API do Habblet.', flags: MessageFlags.Ephemeral });
    return;
  }
  const nickname = interaction.options.getString('nickname', true).trim();
  await interaction.deferReply();
  try {
    const profile = await ctx.habblet.fetchProfile(nickname);
    if (!profile) {
      await interaction.editReply({ content: `Não encontrei o jogador "${escapeMarkdown(clip(nickname, 40))}".`, allowedMentions: { parse: [] } });
      return;
    }
    const embed = baseEmbed(ctx).setTitle(clip(profile.name, 256));
    if (profile.link) embed.setURL(profile.link);
    if (profile.avatarUrl) embed.setThumbnail(profile.avatarUrl);
    if (profile.motto) embed.setDescription(clip(escapeMarkdown(profile.motto), 4096));
    if (profile.createdAt) embed.addFields({ name: 'Conta criada', value: clip(profile.createdAt, 1024), inline: true });
    if (profile.online !== undefined) embed.addFields({ name: 'Estado', value: profile.online ? '🟢 Online' : '⚪ Offline', inline: true });
    await interaction.editReply({ embeds: [embed], allowedMentions: { parse: [] } });
  } catch (err) {
    await ctx.audit.error('habblet-profile', 'Falha ao consultar um perfil no Habblet', err);
    await interaction.editReply({ content: 'Não foi possível consultar o Habblet neste momento.' });
  }
}
