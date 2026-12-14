import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, MessageFlags, OverwriteType,
  ModalBuilder, PermissionFlagsBits, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
  type ButtonInteraction, type GuildMember, type ModalSubmitInteraction, type DMChannel, type GuildBasedChannel, type NonThreadGuildBasedChannel, type OverwriteResolvable,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { baseEmbed, getTextChannel, isStaff, type AppContext } from '../context.js';
import { clip, discordDate, errorMessage } from '../lib/format.js';
import { renderTemplate } from '../settings.js';
import { fetchAllMessages, inlineImages, renderTranscriptHtml } from './transcript.js';

export const TICKET_CATEGORIES = [
  { value: 'nick', label: 'Alteração de Nick', description: 'Solicitar a mudança de nickname', emoji: '📝' },
  { value: 'help', label: 'Ajuda e Dúvidas', description: 'Suporte geral sobre o servidor', emoji: '❓' },
  { value: 'role', label: 'Solicitação de Cargo', description: 'Vendedor, Colecionador, etc.', emoji: '🏷️' },
  { value: 'mediator', label: 'Mediador de Compra/Venda', description: 'Troca segura de raros com um mediador da staff', emoji: '🤝' },
  { value: 'services', label: 'Serviços', description: 'Pedir construção ou wired', emoji: '🛠️' },
  { value: 'other', label: 'Outros', description: 'Qualquer outro assunto', emoji: '💬' },
] as const;

/** "Serviços" no menu abre um segundo menu com o serviço pedido; o ticket fica com o serviço escolhido. */
export const SERVICES_CATEGORY = 'services';
export const SERVICE_OPTIONS = [
  { value: 'build', label: 'Pedir Construção', description: 'Construção de um quarto no Habblet', emoji: '🏗️' },
  { value: 'wired', label: 'Pedir Wired', description: 'Programação de wired num quarto', emoji: '⚙️' },
] as const;

/** Tickets de mediação: compra e venda de raros com um mediador no meio. */
export const MEDIATOR_CATEGORY = 'mediator';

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

/**
 * Nome do jogador para o nome do canal: o nick do Habblet ligado à conta (verificação ou /nick definir);
 * sem ele, o apelido no servidor (que a verificação acerta para o nick do jogo) e só no fim o usuário do Discord.
 */
export function gameName(ctx: Pick<AppContext, 'db'>, user: { id: string; username: string }, member?: { nickname?: string | null } | null): string {
  const link = ctx.db.prepare('SELECT habblet_name FROM habblet_links WHERE discord_id = ?').get(user.id) as { habblet_name: string } | undefined;
  return link?.habblet_name || member?.nickname || user.username;
}

/** Categoria interna dos tickets de verificação (não aparece no menu de tickets normais). */
export const VERIFY_CATEGORY = 'verify';

function categoryLabel(value: string): string {
  if (value === VERIFY_CATEGORY) return 'Verificação';
  return [...TICKET_CATEGORIES, ...SERVICE_OPTIONS].find((c) => c.value === value)?.label ?? value;
}

function ticketStaff(ctx: AppContext): string[] {
  return ctx.settings.staffRoles('ticket_staff_role_ids');
}

/** Quem atende a mediação: os mediadores e, se não houver, a staff dos tickets. */
function mediatorStaff(ctx: AppContext): string[] {
  const mediators = ctx.settings.ids('mediator_role_ids');
  return mediators.length > 0 ? mediators : ticketStaff(ctx);
}

/** Quem pode fechar um ticket: nos de verificação é a staff da verificação; na mediação, mediadores e staff. */
function staffFor(ctx: AppContext, row: TicketRow | undefined): string[] {
  if (row?.category === VERIFY_CATEGORY) return ctx.settings.staffRoles('verification_staff_role_ids');
  if (row?.category === MEDIATOR_CATEGORY) return [...new Set([...mediatorStaff(ctx), ...ticketStaff(ctx)])];
  return ticketStaff(ctx);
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
  const category = interaction.values[0]!;
  // Mediação: antes de abrir, pede os dados da troca (o formulário tem de ser a primeira resposta).
  if (category === MEDIATOR_CATEGORY) {
    await interaction.showModal(mediatorModal());
    return;
  }
  if (category === SERVICES_CATEGORY) {
    await interaction.update({
      content: 'Que serviço queres pedir?',
      components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId('ticket:service').setPlaceholder('Escolhe o serviço').addOptions(...SERVICE_OPTIONS),
      )],
    });
    return;
  }
  await interaction.update({ content: 'A criar o teu ticket…', components: [] });
  await openTicket(ctx, interaction, category);
}

/** Segundo passo de "Serviços": abre o ticket de Construção ou de Wired. */
export async function handleTicketServiceSelect(ctx: AppContext, interaction: StringSelectMenuInteraction<'cached'>): Promise<void> {
  const service = interaction.values[0]!;
  if (!SERVICE_OPTIONS.some((s) => s.value === service)) return;
  await interaction.update({ content: 'A criar o teu ticket…', components: [] });
  await openTicket(ctx, interaction, service);
}

function mediatorModal(): ModalBuilder {
  const field = (id: string, label: string, placeholder: string, required: boolean, max: number) =>
    new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder()
      .setCustomId(id).setLabel(label).setPlaceholder(placeholder).setRequired(required).setMaxLength(max).setStyle(TextInputStyle.Short));
  return new ModalBuilder().setCustomId('ticket:mediator').setTitle('Mediador de Compra/Venda').addComponents(
    field('raro', 'Raro(s) da negociação', 'Ex.: Trono do Dragão Dourado', true, 200),
    field('outra', 'Com quem vai negociar?', 'Nick do Discord ou do Habblet da outra pessoa', true, 100),
    field('valor', 'Valor combinado (opcional)', 'Ex.: 150c ou troca por outro raro', false, 100),
  );
}

/** Procura a outra parte da negociação no servidor, pelo @, ID ou nome. */
async function findMember(interaction: ModalSubmitInteraction<'cached'>, text: string): Promise<GuildMember | null> {
  const id = /\d{17,20}/.exec(text)?.[0];
  if (id) return interaction.guild.members.fetch(id).catch(() => null);
  const query = text.replace(/^@/, '').trim();
  if (query.length < 2) return null;
  const found = await interaction.guild.members.search({ query, limit: 10 }).catch(() => null);
  const wanted = query.toLowerCase();
  return found?.find((m) => [m.user.username, m.displayName, m.nickname ?? ''].some((n) => n.toLowerCase() === wanted)) ?? null;
}

export async function handleMediatorModal(ctx: AppContext, interaction: ModalSubmitInteraction<'cached'>): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const raro = interaction.fields.getTextInputValue('raro').trim();
  const outra = interaction.fields.getTextInputValue('outra').trim();
  const valor = interaction.fields.getTextInputValue('valor').trim();
  const other = await findMember(interaction, outra);
  const partner = other && other.id !== interaction.user.id && !other.user.bot ? other : null;
  await openTicket(ctx, interaction, MEDIATOR_CATEGORY, {
    partner,
    fields: [
      ['Raro(s)', raro],
      ['Outra parte', partner ? `${partner} (${partner.user.tag})` : `${outra} — o mediador adiciona ao ticket`],
      ['Valor combinado', valor || 'A combinar'],
    ],
  });
}

interface TicketExtras {
  /** Outra pessoa que entra no ticket (a outra parte da negociação). */
  partner?: GuildMember | null;
  fields?: [string, string][];
}

async function openTicket(
  ctx: AppContext,
  interaction: StringSelectMenuInteraction<'cached'> | ModalSubmitInteraction<'cached'>,
  category: string,
  extras: TicketExtras = {},
): Promise<void> {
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

  const mediation = category === MEDIATOR_CATEGORY;
  const staffRoles = mediation ? mediatorStaff(ctx) : ticketStaff(ctx);
  const partner = extras.partner ?? null;
  try {
    const parentId = ctx.settings.get('tickets_category_id');
    const overwrites = ticketOverwrites(interaction.guildId, ctx.client.user!.id, userId, staffRoles);
    if (partner) overwrites.push({ id: partner.id, type: OverwriteType.Member, allow: MEMBER_ALLOW });
    const channel = await interaction.guild.channels.create({
      name: ticketChannelName(id, gameName(ctx, interaction.user, interaction.member), mediation ? 'mediacao' : 'ticket'),
      type: ChannelType.GuildText,
      parent: parentId || undefined,
      topic: `Ticket #${ticketNumber(id)} · ${categoryLabel(category)}`,
      permissionOverwrites: overwrites,
      reason: `Ticket aberto por ${interaction.user.tag}`,
    });
    ctx.db.prepare('UPDATE tickets SET channel_id = ? WHERE id = ?').run(channel.id, id);

    const template = ctx.settings.get(mediation ? 'ticket_mediator_message' : 'ticket_opening_message');
    const message = renderTemplate(template, { user: interaction.user.toString(), category: categoryLabel(category) });
    const embed = baseEmbed(ctx).setTitle(`Ticket #${ticketNumber(id)} · ${categoryLabel(category)}`).setDescription(clip(message, 4096));
    for (const [name, value] of extras.fields ?? []) embed.addFields({ name, value: clip(value, 1024), inline: true });
    const mentions = [interaction.user.id, ...(partner ? [partner.id] : [])];
    await channel.send({
      content: [...mentions.map((u) => `<@${u}>`), ...staffRoles.map((r) => `<@&${r}>`)].join(' '),
      embeds: [embed],
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`ticket:close:${id}`).setLabel('Fechar ticket').setEmoji('🔒').setStyle(ButtonStyle.Danger),
      )],
      allowedMentions: { users: mentions, roles: staffRoles },
    });
    await ctx.audit.log('Ticket criado', 'info', [
      ['Ticket', `#${ticketNumber(id)} (${channel})`],
      ['Categoria', categoryLabel(category)],
      ['Aberto por', `${interaction.user} (${interaction.user.tag})`],
      ...(extras.fields ?? []),
    ]);
    await interaction.editReply({ content: `O teu ticket foi criado: ${channel}${mediation && !partner ? '\nNão encontrei a outra pessoa no servidor; o mediador vai adicioná-la ao ticket.' : ''}` });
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
      // O HTML da conversa não vai para o canal (quem vê o log podia abri-lo): fica guardado no bot e
      // abre-se só no painel de administração, que pede a palavra-passe.
      { name: 'Conversa completa', value: dataDir ? `Guardada no bot. Abra no painel em **Transcripts** → \`${fileName}\`.` : 'Não guardada (base de dados em memória).' },
    );
    // Só se elimina o canal depois de o transcript estar registado, para nunca se perder a conversa.
    await transcriptChannel.send({ embeds: [embed], allowedMentions: { parse: [] } });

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
