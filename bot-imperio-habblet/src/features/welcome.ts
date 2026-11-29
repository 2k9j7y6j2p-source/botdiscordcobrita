import type { GuildMember } from 'discord.js';
import { baseEmbed, getTextChannel, type AppContext } from '../context.js';
import { clip, discordDate, safeUrl } from '../lib/format.js';
import { renderTemplate } from '../settings.js';

export async function handleMemberJoin(ctx: AppContext, member: GuildMember): Promise<void> {
  const { settings } = ctx;
  const channel = await getTextChannel(ctx, settings.get('welcome_channel_id'));
  if (!channel) return;
  const verificationId = settings.get('verification_channel_id');
  const vars = {
    user: member.toString(),
    server: member.guild.name,
    memberCount: String(member.guild.memberCount),
    verificationChannel: verificationId ? `<#${verificationId}>` : 'o canal de Verificação',
  };
  const embed = baseEmbed(ctx)
    .setTitle(clip(renderTemplate(settings.get('welcome_title'), vars), 256))
    .setDescription(clip(renderTemplate(settings.get('welcome_message'), vars), 4096))
    .setThumbnail(member.displayAvatarURL({ size: 256 }))
    .addFields(
      { name: 'Utilizador', value: `${member} (${member.user.tag})` },
      { name: 'Data de entrada', value: discordDate(member.joinedTimestamp ?? Date.now()), inline: true },
      { name: 'Membros', value: member.guild.memberCount.toLocaleString('pt-PT'), inline: true },
    );
  const image = safeUrl(settings.get('welcome_image_url'));
  if (image) embed.setImage(image);
  await channel.send({ content: member.toString(), embeds: [embed], allowedMentions: { users: [member.id] } });
}
