import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType, MessageFlags, OverwriteType,
  PermissionFlagsBits, StringSelectMenuBuilder,
  type ButtonInteraction, type DMChannel, type GuildBasedChannel, type NonThreadGuildBasedChannel, type OverwriteResolvable,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { baseEmbed, getTextChannel, isStaff, type AppContext } from '../context.js';
import { clip, discordDate, errorMessage } from '../lib/format.js';
import { renderTemplate } from '../settings.js';
import { fetchAllMessages, inlineImages, renderTranscriptHtml } from './transcript.js';

export const TICKET_CATEGORIES = [
  { value: 'nick', label: 'Alteração de Nick', description: 'Solicitar a mudança de nickname' },
  { value: 'help', label: 'Ajuda e Dúvidas', description: 'Suporte geral sobre o servidor' },
  { value: 'role', label: 'Solicitação de Cargo', description: 'Vendedor, Colecionador, etc.' },
  { value: 'other', label: 'Outros', description: 'Qualquer outro assunto' },
] as const;

export interface TicketRow {
  id: number;
  user_id: string;
  category: string;
  channel_id: string | null;
  status: string;
  opened_at: number;
  closed_at: number | null;
  closed_by: string | null;
}

export function ticketNumber(id: number): string {
  return String(id).padStart(4, '0');
}

export function ticketChannelName(id: number, username: string, prefix = 'ticket'): string {
  const safe = username.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  return `${prefix}-${ticketNumber(id)}${safe ? `-${safe}` : ''}`;
}

/** Categoria interna dos tickets de verificação (não aparece no menu de tickets normais). */
export const VERIFY_CATEGORY = 'verify';

function categoryLabel(value: string): string {
  if (value === VERIFY_CATEGORY) return 'Verificação';
  return TICKET_CATEGORIES.find((c) => c.value === value)?.label ?? value;
}

function ticketStaff(ctx: AppContext): string[] {
  return ctx.settings.staffRoles('ticket_staff_role_ids');
}

/** Quem pode fechar um ticket: nos de verificação é a staff da verificação. */
function staffFor(ctx: AppContext, row: TicketRow | undefined): string[] {
  return row?.category === VERIFY_CATEGORY ? ctx.settings.staffRoles('verification_staff_role_ids') : ticketStaff(ctx);
}

const MEMBER_ALLOW = [
  PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks,
];

export function ticketOverwrites(guildId: string, botId: string, userId: string, staffRoles: readonly string[]): OverwriteResolvable[] {
  return [
    { id: guildId, type: OverwriteType.Role, deny: [PermissionFlagsBits.ViewChannel] },
    { id: botId, type: OverwriteType.Member, allow: [...MEMBER_ALLOW, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageMessages] },
    { id: userId, type: OverwriteType.Member, allow: MEMBER_ALLOW },
    ...staffRoles.map((id) => ({ id, type: OverwriteType.Role, allow: MEMBER_ALLOW })),
  ];
}

export async function handleTicketOpenButton(interaction: ButtonInteraction<'cached'>): Promise<void> {
  await interaction.reply({
    content: 'Escolhe o tipo de atendimento:',
    flags: MessageFlags.Ephemeral,
    components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder().setCustomId('ticket:category').setPlaceholder('Tipo de atendimento').addOptions(...TICKET_CATEGORIES),
    )],
  });
}

export async function handleTicketCategorySelect(ctx: AppContext, interaction: StringSelectMenuInteraction<'cached'>): Promise<void> {
  await interaction.update({ content: 'A criar o teu ticket…', components: [] });
  const category = interaction.values[0]!;
  const userId = interaction.user.id;

  const open = ctx.db.prepare(`SELECT * FROM tickets WHERE user_id = ? AND status IN ('open', 'closing')`).get(userId) as TicketRow | undefined;
  if (open) {
    await interaction.editReply({ content: open.channel_id ? `Já tens um ticket aberto: <#${open.channel_id}>` : 'O teu ticket está a ser criado.' });
    return;
  }

  let id: number;
  try {
    // O índice único impede dois tickets em simultâneo mesmo com cliques muito rápidos.
    id = Number(ctx.db.prepare('INSERT INTO tickets (user_id, category, opened_at) VALUES (?, ?, ?)').run(userId, category, Date.now()).lastInsertRowid);
  } catch {
    await interaction.editReply({ content: 'Já tens um ticket aberto.' });
    return;
  }

  const staffRoles = ticketStaff(ctx);
  try {
    const parentId = ctx.settings.get('tickets_category_id');
    const channel = await interaction.guild.channels.create({
      name: ticketChannelName(id, interaction.user.username),
      type: ChannelType.GuildText,
      parent: parentId || undefined,
      topic: `Ticket #${ticketNumber(id)} · ${categoryLabel(category)}`,
      permissionOverwrites: ticketOverwrites(interaction.guildId, ctx.client.user!.id, userId, staffRoles),
      reason: `Ticket aberto por ${interaction.user.tag}`,
    });
    ctx.db.prepare('UPDATE tickets SET channel_id = ? WHERE id = ?').run(channel.id, id);

    const message = renderTemplate(ctx.settings.get('ticket_opening_message'), { user: interaction.user.toString(), category: categoryLabel(category) });
    await channel.send({
      content: [interaction.user.toString(), ...staffRoles.map((r) => `<@&${r}>`)].join(' '),
      embeds: [baseEmbed(ctx).setTitle(`Ticket #${ticketNumber(id)} · ${categoryLabel(category)}`).setDescription(clip(message, 4096))],
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`ticket:close:${id}`).setLabel('Fechar ticket').setEmoji('🔒').setStyle(ButtonStyle.Danger),
      )],
      allowedMentions: { users: [userId], roles: staffRoles },
    });
    await ctx.audit.log('Ticket criado', 'info', [
      ['Ticket', `#${ticketNumber(id)} (${channel})`],
      ['Categoria', categoryLabel(category)],
      ['Aberto por', `${interaction.user} (${interaction.user.tag})`],
    ]);
    await interaction.editReply({ content: `O teu ticket foi criado: ${channel}` });
  } catch (err) {
    ctx.db.prepare('DELETE FROM tickets WHERE id = ?').run(id);
    await ctx.audit.error('ticket-create', 'Falha ao criar um ticket', err);
    await interaction.editReply({ content: 'Não foi possível criar o ticket. Tenta novamente mais tarde ou contacta a staff.' });
  }
}

export async function handleTicketButton(ctx: AppContext, interaction: ButtonInteraction<'cached'>): Promise<void> {
  const [, action, rawId] = interaction.customId.split(':');
  if (action === 'close-cancel') {
    await interaction.update({ content: 'Encerramento cancelado.', components: [] });
    return;
  }
  const id = Number(rawId);
  const row = ctx.db.prepare('SELECT * FROM tickets WHERE id = ?').get(id) as TicketRow | undefined;
  if (!isStaff(interaction.member, staffFor(ctx, row))) {
    await interaction.reply({ content: 'Só a staff pode fechar tickets.', flags: MessageFlags.Ephemeral });
    return;
  }
  if (action === 'close') {
    await interaction.reply({
      content: 'Fechar este ticket? O canal será eliminado depois de guardar o transcript.',
      flags: MessageFlags.Ephemeral,
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`ticket:close-confirm:${id}`).setLabel('Sim, fechar').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('ticket:close-cancel').setLabel('Cancelar').setStyle(ButtonStyle.Secondary),
      )],
    });
    return;
  }
  if (action === 'close-confirm') await closeTicket(ctx, interaction, id);
}

async function closeTicket(ctx: AppContext, interaction: ButtonInteraction<'cached'>, id: number): Promise<void> {
  await interaction.update({ content: 'A guardar o transcript…', components: [] });
  try {
    if (!(await archiveTicket(ctx, id, interaction.user))) await interaction.editReply({ content: 'Este ticket já está a ser fechado.' });
  } catch (err) {
    await interaction.editReply({ content: `O ticket continua aberto: ${errorMessage(err)}` }).catch(() => undefined);
  }
}

export interface TicketCloser { id: string; tag: string; toString(): string }

/**
 * Guarda o transcript e elimina o canal. Devolve false se o ticket já estava a ser fechado.
 * Se algo falhar, o ticket volta a ficar aberto, o erro vai para os logs e é relançado.
 */
export async function archiveTicket(ctx: AppContext, id: number, closer: TicketCloser): Promise<boolean> {
  const claimed = ctx.db.prepare(`UPDATE tickets SET status = 'closing' WHERE id = ? AND status = 'open'`).run(id).changes === 1;
  if (!claimed) return false;
  const row = ctx.db.prepare('SELECT * FROM tickets WHERE id = ?').get(id) as unknown as TicketRow;
  const interaction = { user: closer };
  try {
    const transcriptChannel = await getTextChannel(ctx, ctx.settings.get('transcripts_channel_id'));
    if (!transcriptChannel) throw new Error('o canal de transcripts não está configurado');
    const channel = await getTextChannel(ctx, row.channel_id ?? '');
    if (!channel) throw new Error('o canal do ticket já não existe');

    const closedAt = Date.now();
    const messages = await fetchAllMessages(channel);
    await inlineImages(messages);
    const opener = await ctx.client.users.fetch(row.user_id);
    const staff = [...new Set(messages.filter((m) => !m.authorIsBot && m.authorId !== row.user_id).map((m) => m.authorTag))];
    const html = renderTranscriptHtml({
      ticketNumber: ticketNumber(id),
      category: categoryLabel(row.category),
      openerTag: opener.tag,
      openerId: opener.id,
      openedAt: row.opened_at,
      closedAt,
      closedByTag: interaction.user.tag,
      staff,
      messages,
      timeZone: ctx.env.TIMEZONE,
    });

    const fileName = `ticket-${ticketNumber(id)}.html`;
    const dataDir = ctx.env.DATABASE_PATH === ':memory:' ? null : join(dirname(ctx.env.DATABASE_PATH), 'transcripts');
    if (dataDir) {
      mkdirSync(dataDir, { recursive: true });
      writeFileSync(join(dataDir, fileName), html);
    }

    const links = messages.flatMap((m) => m.attachments).length;
    const embed = baseEmbed(ctx).setTitle(`Transcript do ticket #${ticketNumber(id)}`).addFields(
      { name: 'Categoria', value: categoryLabel(row.category), inline: true },
      { name: 'Aberto por', value: `<@${row.user_id}> (${opener.tag})`, inline: true },
      { name: 'Fechado por', value: `${String(interaction.user)} (${interaction.user.tag})`, inline: true },
      { name: 'Aberto em', value: discordDate(row.opened_at), inline: true },
      { name: 'Fechado em', value: discordDate(closedAt), inline: true },
      { name: 'Mensagens / anexos', value: `${messages.length} / ${links}`, inline: true },
      { name: 'Staff que participou', value: clip(staff.join(', ') || '—', 1024) },
    );
    // Só se elimina o canal depois de o transcript estar publicado, para nunca se perder a conversa.
    await transcriptChannel.send({
      embeds: [embed],
      files: [new AttachmentBuilder(Buffer.from(html, 'utf8'), { name: fileName })],
      allowedMentions: { parse: [] },
    });

    ctx.db.prepare(`UPDATE tickets SET status = 'closed', closed_at = ?, closed_by = ? WHERE id = ?`).run(closedAt, interaction.user.id, id);
    await ctx.audit.log('Ticket encerrado', 'neutral', [
      ['Ticket', `#${ticketNumber(id)}`],
      ['Categoria', categoryLabel(row.category)],
      ['Aberto por', `<@${row.user_id}> (${opener.tag})`],
      ['Fechado por', `${String(interaction.user)} (${interaction.user.tag})`],
      ['Transcript', transcriptChannel.toString()],
    ]);
    await channel.delete(`Ticket fechado por ${interaction.user.tag}`);
    return true;
  } catch (err) {
    ctx.db.prepare(`UPDATE tickets SET status = 'open' WHERE id = ? AND status = 'closing'`).run(id);
    await ctx.audit.error(`ticket-close:${id}`, `Falha ao fechar o ticket #${ticketNumber(id)}`, err);
    throw err;
  }
}

/** Se alguém apagar o canal à mão, o utilizador não pode ficar impedido de abrir outro ticket. */
export async function handleChannelDeleted(ctx: AppContext, channel: DMChannel | NonThreadGuildBasedChannel | GuildBasedChannel): Promise<void> {
  const row = ctx.db.prepare(`SELECT * FROM tickets WHERE channel_id = ? AND status = 'open'`).get(channel.id) as TicketRow | undefined;
  if (!row) return;
  ctx.db.prepare(`UPDATE tickets SET status = 'closed', closed_at = ? WHERE id = ?`).run(Date.now(), row.id);
  await ctx.audit.log('Ticket eliminado manualmente, sem transcript', 'warning', [
    ['Ticket', `#${ticketNumber(row.id)}`],
    ['Aberto por', `<@${row.user_id}>`],
  ]);
}
