import {
  ActionRowBuilder, AttachmentBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits, Role, TextInputBuilder,
  TextInputStyle, User, GuildMember, type APIInteractionDataResolvedGuildMember, type APIRole,
  type Attachment, type ChatInputCommandInteraction, type GuildTextBasedChannel, type MessageCreateOptions,
  type ModalSubmitInteraction,
} from 'discord.js';
import { baseEmbed, ehStaff, isStaff, type AppContext } from '../context.js';
import { clip, errorMessage } from '../lib/format.js';

interface PendingAnnouncement {
  channelId: string;
  attachment: Attachment | null;
  mention: { type: 'user' | 'role' | 'everyone'; id: string } | null;
  createdAt: number;
}

const PENDING_TTL_MS = 30 * 60_000;
const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const pending = new Map<string, PendingAnnouncement>();

function announcementRoles(ctx: AppContext): string[] {
  return ctx.settings.staffRoles('announcement_role_ids');
}

function resolveMention(
  value: User | GuildMember | Role | APIRole | APIInteractionDataResolvedGuildMember | null,
  guildId: string,
): PendingAnnouncement['mention'] {
  if (!value) return null;
  if (value instanceof User || value instanceof GuildMember) return { type: 'user', id: value.id };
  if ('permissions' in value && 'id' in value) {
    return value.id === guildId ? { type: 'everyone', id: guildId } : { type: 'role', id: value.id };
  }
  return null;
}

export async function handleAnnouncementCommand(ctx: AppContext, interaction: ChatInputCommandInteraction<'cached'>): Promise<void> {
  const reply = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  if (!isStaff(interaction.member, announcementRoles(ctx))) {
    await reply('Não tens permissão para criar anúncios.');
    return;
  }
  const channel = interaction.options.getChannel('canal', true);
  if (!channel.isTextBased()) {
    await reply('Escolhe um canal de texto.');
    return;
  }
  // Categorias e canais reservados (por exemplo PORTARIA e 📋┇regras) só recebem anúncios da Staff (geral) e de administradores.
  const liberado = ehStaff(ctx, interaction.member);
  const parentId = 'parentId' in channel ? channel.parentId : null;
  if (!liberado && parentId && ctx.settings.ids('announcement_blocked_category_ids').includes(parentId)) {
    await reply('Não é possível publicar anúncios nesta categoria. Escolhe outro canal.');
    return;
  }
  if (!liberado && ctx.settings.ids('announcement_blocked_channel_ids').includes(channel.id)) {
    await reply(`Não é possível publicar anúncios em ${channel}. Escolhe outro canal.`);
    return;
  }
  if (!channel.permissionsFor(interaction.member).has(PermissionFlagsBits.ViewChannel)) {
    await reply('Não tens acesso a esse canal.');
    return;
  }
  const me = interaction.guild.members.me;
  if (!me || !channel.permissionsFor(me).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles])) {
    await reply(`O bot não tem permissão para publicar em ${channel}.`);
    return;
  }
  const attachment = interaction.options.getAttachment('anexo');
  if (attachment && attachment.size > MAX_ATTACHMENT_BYTES) {
    await reply('O anexo não pode ter mais de 8 MB.');
    return;
  }
  const mention = resolveMention(interaction.options.getMentionable('mencionar'), interaction.guildId);
  if (mention?.type === 'everyone' && !interaction.member.permissions.has(PermissionFlagsBits.MentionEveryone)) {
    await reply('Não tens permissão para mencionar @everyone.');
    return;
  }

  const now = Date.now();
  for (const [key, entry] of pending) if (now - entry.createdAt > PENDING_TTL_MS) pending.delete(key);
  pending.set(interaction.id, { channelId: channel.id, attachment, mention, createdAt: now });

  const input = (id: string, label: string, style: TextInputStyle, required: boolean, max: number) =>
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required).setMaxLength(max),
    );
  await interaction.showModal(new ModalBuilder()
    .setCustomId(`announce:${interaction.id}`)
    .setTitle('Criar anúncio')
    .addComponents(
      input('title', 'Título do anúncio', TextInputStyle.Short, true, 256),
      input('body', 'Mensagem principal', TextInputStyle.Paragraph, true, 4000),
      input('quantity', 'Quantidade (quando aplicável)', TextInputStyle.Short, false, 100),
      input('extra', 'Outras informações', TextInputStyle.Paragraph, false, 1024),
    ));
}

function mentionOptions(mention: PendingAnnouncement['mention']): Pick<MessageCreateOptions, 'content' | 'allowedMentions'> {
  switch (mention?.type) {
    case 'user': return { content: `<@${mention.id}>`, allowedMentions: { users: [mention.id] } };
    case 'role': return { content: `<@&${mention.id}>`, allowedMentions: { roles: [mention.id] } };
    case 'everyone': return { content: '@everyone', allowedMentions: { parse: ['everyone'] } };
    default: return { allowedMentions: { parse: [] } };
  }
}

export async function handleAnnouncementModal(ctx: AppContext, interaction: ModalSubmitInteraction<'cached'>): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (!isStaff(interaction.member, announcementRoles(ctx))) {
    await interaction.editReply('Não tens permissão para criar anúncios.');
    return;
  }
  const key = interaction.customId.split(':')[1]!;
  const draft = pending.get(key);
  if (!draft) {
    await interaction.editReply('Este formulário expirou. Volta a executar /anuncio.');
    return;
  }

  const title = interaction.fields.getTextInputValue('title');
  const quantity = interaction.fields.getTextInputValue('quantity').trim();
  const extra = interaction.fields.getTextInputValue('extra').trim();
  const embed = baseEmbed(ctx).setTitle(title).setDescription(interaction.fields.getTextInputValue('body'));
  const footer = ctx.settings.get('announcement_footer');
  if (footer) embed.setFooter({ text: clip(footer, 2048) });
  if (quantity) embed.addFields({ name: 'Quantidade', value: quantity, inline: true });
  if (extra) embed.addFields({ name: 'Informações', value: extra });

  try {
    const channel = await interaction.guild.channels.fetch(draft.channelId) as GuildTextBasedChannel | null;
    if (!channel) throw new Error('o canal já não existe');
    const files: AttachmentBuilder[] = [];
    if (draft.attachment) {
      // Os links dos anexos do comando expiram, por isso o ficheiro é reenviado com o anúncio.
      const response = await fetch(draft.attachment.url, { signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error(`não foi possível obter o anexo (${response.status})`);
      const name = draft.attachment.name.replace(/[^\w.-]/g, '_');
      files.push(new AttachmentBuilder(Buffer.from(await response.arrayBuffer()), { name }));
      if (draft.attachment.contentType?.startsWith('image/')) embed.setImage(`attachment://${name}`);
    }
    const message = await channel.send({ ...mentionOptions(draft.mention), embeds: [embed], files });
    pending.delete(key);
    await ctx.audit.log('Anúncio publicado', 'info', [
      ['Título', title],
      ['Criado por', `${interaction.user} (${interaction.user.tag})`],
      ['Canal', channel.toString()],
      ['Mensagem', message.url],
    ]);
    await interaction.editReply(`Anúncio publicado em ${channel}: ${message.url}`);
  } catch (err) {
    await ctx.audit.error(`announce:${key}`, 'Falha ao publicar um anúncio', err);
    await interaction.editReply(`Não foi possível publicar: ${errorMessage(err)}`);
  }
}

/** Anúncio geral criado no painel web, publicado em vários canais de uma vez. */
export interface PanelAnnouncement {
  channelIds: string[];
  title: string;
  body: string;
  quantity: string;
  extra: string;
  imageUrl: string;
  /** '' sem menção, 'everyone', 'here' ou o ID de um cargo. */
  mention: string;
}

export interface PanelAnnouncementResult {
  channelId: string;
  ok: boolean;
  url?: string;
  error?: string;
}

function panelMention(mention: string): Pick<MessageCreateOptions, 'content' | 'allowedMentions'> {
  if (mention === 'everyone') return { content: '@everyone', allowedMentions: { parse: ['everyone'] } };
  if (mention === 'here') return { content: '@here', allowedMentions: { parse: ['everyone'] } };
  if (/^\d+$/.test(mention)) return { content: `<@&${mention}>`, allowedMentions: { roles: [mention] } };
  return { allowedMentions: { parse: [] } };
}

export async function publishPanelAnnouncement(ctx: AppContext, input: PanelAnnouncement): Promise<PanelAnnouncementResult[]> {
  const embed = baseEmbed(ctx).setTitle(clip(input.title, 256)).setDescription(clip(input.body, 4096));
  const footer = ctx.settings.get('announcement_footer');
  if (footer) embed.setFooter({ text: clip(footer, 2048) });
  if (input.quantity) embed.addFields({ name: 'Quantidade', value: clip(input.quantity, 1024), inline: true });
  if (input.extra) embed.addFields({ name: 'Informações', value: clip(input.extra, 1024) });
  if (input.imageUrl) embed.setImage(input.imageUrl);
  const results: PanelAnnouncementResult[] = [];
  for (const channelId of input.channelIds) {
    try {
      const channel = await ctx.client.channels.fetch(channelId);
      if (!channel || !channel.isTextBased() || channel.isDMBased() || !('send' in channel)) throw new Error('canal inválido');
      const me = channel.guild.members.me;
      if (me && !channel.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
        throw new Error('o bot não tem permissão para publicar aqui');
      }
      const message = await channel.send({ ...panelMention(input.mention), embeds: [embed] });
      results.push({ channelId, ok: true, url: message.url });
    } catch (err) {
      results.push({ channelId, ok: false, error: errorMessage(err) });
    }
  }
  const ok = results.filter((r) => r.ok);
  await ctx.audit.log('Anúncio geral publicado pelo painel', ok.length === results.length ? 'info' : 'warning', [
    ['Título', clip(input.title, 1024)],
    ['Publicado em', clip(ok.map((r) => `<#${r.channelId}>`).join(' ') || '—', 1024)],
    ...(ok.length < results.length ? [['Falhou em', clip(results.filter((r) => !r.ok).map((r) => `<#${r.channelId}> (${r.error})`).join('\n'), 1024)] as [string, string]] : []),
    ['Menção', input.mention ? (/^\d+$/.test(input.mention) ? `<@&${input.mention}>` : `@${input.mention}`) : 'nenhuma'],
    ['Feito por', 'Painel de administração'],
  ]);
  return results;
}
