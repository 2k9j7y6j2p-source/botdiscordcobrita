import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, MessageFlags, ModalBuilder, TextInputBuilder,
  TextInputStyle, escapeMarkdown,
  type ButtonInteraction, type GuildMember, type Message, type ModalSubmitInteraction, type PartialGuildMember,
} from 'discord.js';
import { COLORS, baseEmbed, getTextChannel, isStaff, type AppContext } from '../context.js';
import { clip, discordCode, errorMessage } from '../lib/format.js';
import { conflictingOwner, saveLink } from './habbletLinks.js';
import { VERIFY_CATEGORY, archiveTicket, ticketChannelName, ticketNumber, ticketOverwrites, type TicketRow } from './tickets.js';

type CachedButton = ButtonInteraction<'cached'>;
type CachedModal = ModalSubmitInteraction<'cached'>;

export interface VerificationRow {
  id: number;
  user_id: string;
  nickname: string;
  channel_id: string;
  source_message_id: string;
  card_message_id: string | null;
  status: string;
}

const NICK_MAX = 32;
/** Quanto tempo o nick escrito no botão fica à espera do print. */
export const INTENT_TTL_MS = 30 * 60_000;
/** Proteção contra entradas em massa: nunca há mais do que isto de tickets de verificação abertos. */
export const MAX_OPEN_VERIFY_TICKETS = 50;
/** Um ticket de verificação sem print fecha sozinho ao fim deste tempo. */
export const VERIFY_TICKET_TTL_MS = 24 * 60 * 60_000;
const NICK_PATTERN = /^[\p{L}\p{N}\-_=?!@:.,]{2,32}$/u;
const UNKNOWN_MEMBER = 10007;

/** Tira do texto as menções e prefixos como "Nick:" para sobrar o nickname. */
export function extractNickname(content: string): string | null {
  const firstLine = content
    .replace(/<@[!&]?\d+>/g, ' ')
    .replace(/@(everyone|here)/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return null;
  const nick = firstLine.replace(/^(?:(?:o\s+)?(?:meu\s+)?(?:nick(?:name)?|nome)(?:\s+[ée])?)\s*[:\-–=]?\s+/i, '').replace(/^(?:nick(?:name)?)\s*[:\-–=]\s*/i, '').trim();
  return nick ? nick.slice(0, NICK_MAX) : null;
}

function verificationStaff(ctx: AppContext): string[] {
  return ctx.settings.staffRoles('verification_staff_role_ids');
}

function getRow(ctx: AppContext, id: number): VerificationRow | undefined {
  return ctx.db.prepare('SELECT * FROM verifications WHERE id = ?').get(id) as VerificationRow | undefined;
}

/** Só um clique ganha, mesmo que dois membros da staff carreguem ao mesmo tempo. */
function claim(ctx: AppContext, id: number): boolean {
  return ctx.db.prepare(`UPDATE verifications SET status = 'processing' WHERE id = ? AND status = 'pending'`).run(id).changes === 1;
}

function release(ctx: AppContext, id: number): void {
  ctx.db.prepare(`UPDATE verifications SET status = 'pending' WHERE id = ? AND status = 'processing'`).run(id);
}

function finish(ctx: AppContext, id: number, status: string, decidedBy: string | null): void {
  ctx.db.prepare('UPDATE verifications SET status = ?, decided_by = ?, decided_at = ? WHERE id = ?').run(status, decidedBy, Date.now(), id);
}

function cardButtons(id: number): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`verify:approve:${id}`).setLabel('Aprovar').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`verify:reject:${id}`).setLabel('Rejeitar').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`verify:nick:${id}`).setLabel('Alterar nick').setStyle(ButtonStyle.Secondary),
  );
}

async function updateCard(ctx: AppContext, row: VerificationRow, status: string, color: number | null, open: boolean): Promise<void> {
  if (!row.card_message_id) return;
  try {
    const channel = await getTextChannel(ctx, row.channel_id);
    if (!channel) return;
    const message = await channel.messages.fetch(row.card_message_id);
    const embed = EmbedBuilder.from(message.embeds[0]!).setFields(
      { name: 'Utilizador', value: `<@${row.user_id}>`, inline: true },
      { name: 'Nickname indicado', value: escapeMarkdown(row.nickname), inline: true },
      { name: 'Estado', value: status },
    );
    if (color !== null) embed.setColor(color);
    await message.edit({ embeds: [embed], components: open ? [cardButtons(row.id)] : [], allowedMentions: { parse: [] } });
  } catch (err) {
    await ctx.audit.error(`verify-card:${row.id}`, 'Não foi possível atualizar o cartão de verificação', err);
  }
}

async function notice(message: Message, text: string): Promise<void> {
  const sent = await message.reply({ content: text, allowedMentions: { repliedUser: true, parse: [] } });
  setTimeout(() => void sent.delete().catch(() => undefined), 20_000).unref();
}

function isVerifiedMember(ctx: AppContext, member: GuildMember): boolean {
  const roles = ctx.settings.ids('verified_role_ids');
  return roles.length > 0 && roles.every((id) => member.roles.cache.has(id));
}

/** Nick escrito no botão "Iniciar verificação", se ainda estiver dentro do prazo. */
function getIntent(ctx: AppContext, userId: string, now = Date.now()): string | null {
  const row = ctx.db.prepare('SELECT nickname, created_at FROM verification_intents WHERE user_id = ?').get(userId) as { nickname: string; created_at: number } | undefined;
  return row && now - row.created_at <= INTENT_TTL_MS ? row.nickname : null;
}

/** Botão "Iniciar verificação": pede o nick numa janela. */
export async function handleVerificationStart(ctx: AppContext, interaction: CachedButton): Promise<void> {
  if (isVerifiedMember(ctx, interaction.member)) {
    await interaction.reply({ content: 'Já estás verificado(a).', flags: MessageFlags.Ephemeral });
    return;
  }
  const ticket = openVerifyTicket(ctx, interaction.user.id);
  if (ticket?.channel_id) {
    await interaction.reply({ content: `Já tens um ticket de verificação aberto: <#${ticket.channel_id}>`, flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.showModal(new ModalBuilder()
    .setCustomId('verify:start-modal')
    .setTitle('Verificação')
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId('nick').setLabel('O teu nick no Habblet').setStyle(TextInputStyle.Short)
        .setRequired(true).setMinLength(2).setMaxLength(NICK_MAX),
    )));
}

function openVerifyTicket(ctx: AppContext, userId: string): TicketRow | undefined {
  return ctx.db.prepare(`SELECT * FROM tickets WHERE user_id = ? AND category = ? AND status IN ('open', 'closing')`).get(userId, VERIFY_CATEGORY) as TicketRow | undefined;
}

/** Formulário do nick: abre um canal privado só entre a pessoa e a staff da verificação. */
export async function handleVerificationStartModal(ctx: AppContext, interaction: CachedModal): Promise<void> {
  const nick = interaction.fields.getTextInputValue('nick').trim();
  if (!NICK_PATTERN.test(nick)) {
    await interaction.reply({ content: 'Esse nick tem caracteres que o Habblet não aceita. Escreve-o exatamente como aparece no jogo.', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const userId = interaction.user.id;
  const existing = openVerifyTicket(ctx, userId);
  if (existing?.channel_id) {
    await interaction.editReply(`Já tens um ticket de verificação aberto: <#${existing.channel_id}>`);
    return;
  }
  const openCount = (ctx.db.prepare(`SELECT count(*) AS c FROM tickets WHERE category = ? AND status IN ('open', 'closing')`).get(VERIFY_CATEGORY) as { c: number }).c;
  if (openCount >= MAX_OPEN_VERIFY_TICKETS) {
    await ctx.audit.log('Limite de tickets de verificação atingido', 'warning', [['Abertos', String(openCount)], ['Pedido de', `${interaction.user} (${interaction.user.tag})`]]);
    await interaction.editReply('Há muitos pedidos de verificação neste momento. Tenta de novo daqui a alguns minutos.');
    return;
  }

  let id: number;
  try {
    // O índice único da tabela impede dois tickets abertos para a mesma pessoa, mesmo com cliques seguidos.
    id = Number(ctx.db.prepare('INSERT INTO tickets (user_id, category, opened_at) VALUES (?, ?, ?)').run(userId, VERIFY_CATEGORY, Date.now()).lastInsertRowid);
  } catch {
    await interaction.editReply('Já tens um ticket aberto. Fecha-o com a staff antes de abrir a verificação.');
    return;
  }
  ctx.db.prepare(`
    INSERT INTO verification_intents (user_id, nickname, created_at) VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET nickname = excluded.nickname, created_at = excluded.created_at
  `).run(userId, nick, Date.now());

  const staffRoles = verificationStaff(ctx);
  try {
    const parent = ctx.settings.get('verification_category_id') || ctx.settings.get('tickets_category_id');
    const channel = await interaction.guild.channels.create({
      name: ticketChannelName(id, interaction.user.username, 'verificacao'),
      type: ChannelType.GuildText,
      parent: parent || undefined,
      topic: `Verificação #${ticketNumber(id)} · nick indicado: ${nick}`,
      permissionOverwrites: ticketOverwrites(interaction.guildId, ctx.client.user!.id, userId, staffRoles),
      reason: `Verificação pedida por ${interaction.user.tag}`,
    });
    ctx.db.prepare('UPDATE tickets SET channel_id = ? WHERE id = ?').run(channel.id, id);
    const embed = baseEmbed(ctx)
      .setTitle(`Verificação #${ticketNumber(id)}`)
      .setDescription(clip(ctx.settings.get('verification_ticket_message').replaceAll('{nick}', escapeMarkdown(nick)), 4096));
    const example = ctx.settings.get('verification_example_image_url');
    if (example) embed.setImage(example);
    await channel.send({
      content: [`<@${userId}>`, ...staffRoles.map((r) => `<@&${r}>`)].join(' '),
      embeds: [embed],
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`ticket:close:${id}`).setLabel('Fechar ticket').setEmoji('🔒').setStyle(ButtonStyle.Secondary),
      )],
      allowedMentions: { users: [userId], roles: staffRoles },
    });
    await ctx.audit.log('Ticket de verificação aberto', 'info', [
      ['Utilizador', `${interaction.user} (${interaction.user.tag})`],
      ['Nick indicado', nick],
      ['Canal', channel.toString()],
    ]);
    await interaction.editReply(`O teu ticket de verificação foi criado: ${channel}. Envia lá o print da tua tela inteira.`);
  } catch (err) {
    ctx.db.prepare('DELETE FROM tickets WHERE id = ?').run(id);
    await ctx.audit.error('verify-ticket', 'Falha ao criar um ticket de verificação', err);
    await interaction.editReply('Não foi possível abrir o teu ticket de verificação. Tenta novamente daqui a pouco.');
  }
}

/** Fecha (com transcript) o ticket de verificação da pessoa, se houver. Nunca falha para quem chama. */
export async function closeVerifyTicket(ctx: AppContext, userId: string, closer: { id: string; tag: string; toString(): string }): Promise<void> {
  const row = openVerifyTicket(ctx, userId);
  if (!row || row.status !== 'open') return;
  await archiveTicket(ctx, row.id, closer).catch(() => undefined);
}

/** Tickets de verificação esquecidos (sem pedido à espera da staff) fecham sozinhos. */
export async function expireVerifyTickets(ctx: AppContext, now = Date.now()): Promise<void> {
  const rows = ctx.db.prepare(`
    SELECT t.* FROM tickets t WHERE t.category = ? AND t.status = 'open' AND t.opened_at < ?
      AND NOT EXISTS (SELECT 1 FROM verifications v WHERE v.user_id = t.user_id AND v.status IN ('pending', 'processing'))
  `).all(VERIFY_CATEGORY, now - VERIFY_TICKET_TTL_MS) as unknown as TicketRow[];
  const bot = ctx.client.user!;
  for (const row of rows) await archiveTicket(ctx, row.id, { id: bot.id, tag: `${bot.tag ?? 'bot'} (expirou)`, toString: () => `<@${bot.id}>` }).catch(() => undefined);
}

/** Mensagens no canal de Verificação: um print e um nickname abrem um pedido para a staff. */
export async function handleVerificationMessage(ctx: AppContext, message: Message<true>): Promise<void> {
  const member = message.member;
  if (!member || message.author.bot) return;
  if (isStaff(member, verificationStaff(ctx))) return;
  const ticket = ctx.db.prepare(`SELECT * FROM tickets WHERE channel_id = ? AND category = ? AND status = 'open'`).get(message.channelId, VERIFY_CATEGORY) as TicketRow | undefined;
  if (!ticket) {
    // No canal público já não se aceitam prints: a verificação é só pelo ticket privado.
    if (message.channelId === ctx.settings.get('verification_channel_id') && !isVerifiedMember(ctx, member)) {
      await notice(message, 'A verificação agora é feita num ticket privado com a staff. Clica em **Iniciar verificação** na mensagem fixada deste canal.');
    }
    return;
  }
  if (ticket.user_id !== member.id) return;
  if (isVerifiedMember(ctx, member)) return;

  const image = message.attachments.find((a) => a.contentType?.startsWith('image/'));
  const intent = getIntent(ctx, member.id);
  const nickname = extractNickname(message.content) ?? intent;
  if (!image || !nickname) {
    const missing = !image && !nickname ? 'o print e o nickname' : !image ? 'o print' : 'o nickname';
    await notice(message, `Falta ${missing}. Envia aqui um print da tua tela inteira, com o teu perfil do Habblet aberto.`);
    return;
  }

  const open = ctx.db.prepare(`SELECT * FROM verifications WHERE user_id = ? AND status IN ('pending', 'processing')`).get(member.id) as VerificationRow | undefined;
  if (open?.status === 'processing') return;
  if (open) {
    // Um novo envio substitui o anterior para a staff só decidir sobre o mais recente.
    finish(ctx, open.id, 'superseded', null);
    await updateCard(ctx, open, 'Substituído por um envio mais recente', COLORS.neutral, false);
  }

  const inserted = ctx.db.prepare(
    'INSERT INTO verifications (user_id, nickname, channel_id, source_message_id, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(member.id, nickname, message.channelId, message.id, Date.now());
  const id = Number(inserted.lastInsertRowid);
  ctx.db.prepare('DELETE FROM verification_intents WHERE user_id = ?').run(member.id);

  const staffRoles = verificationStaff(ctx);
  const embed = baseEmbed(ctx)
    .setTitle('Pedido de verificação')
    .setImage(image.url)
    .setThumbnail(member.displayAvatarURL({ size: 128 }))
    .addFields(
      { name: 'Utilizador', value: member.toString(), inline: true },
      { name: 'Nickname indicado', value: escapeMarkdown(nickname), inline: true },
      { name: 'Estado', value: 'A aguardar decisão da staff' },
    );
  try {
    const card = await message.reply({
      content: staffRoles.map((r) => `<@&${r}>`).join(' ') || undefined,
      embeds: [embed],
      components: [cardButtons(id)],
      allowedMentions: { roles: staffRoles, repliedUser: false },
    });
    ctx.db.prepare('UPDATE verifications SET card_message_id = ? WHERE id = ?').run(card.id, id);
  } catch (err) {
    ctx.db.prepare('DELETE FROM verifications WHERE id = ?').run(id);
    await ctx.audit.error('verify-post', 'Não foi possível publicar um pedido de verificação', err);
  }
}

async function ensureStaff(ctx: AppContext, interaction: CachedButton | CachedModal): Promise<boolean> {
  if (isStaff(interaction.member, verificationStaff(ctx))) return true;
  await interaction.reply({ content: 'Só a staff responsável pode usar esta opção.', flags: MessageFlags.Ephemeral });
  return false;
}

const DECIDED = 'Este pedido já foi tratado ou está a ser tratado por outro membro da staff.';

async function approve(ctx: AppContext, interaction: CachedButton, id: number): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const roles = ctx.settings.ids('verified_role_ids');
  if (roles.length === 0) {
    await interaction.editReply('Ainda não há cargos de verificação configurados no painel.');
    return;
  }
  const pending = getRow(ctx, id);
  const owner = pending ? conflictingOwner(ctx.db, pending.user_id, { name: pending.nickname }) : null;
  if (owner) {
    await interaction.editReply(`O nick **${escapeMarkdown(pending!.nickname)}** já está ligado a <@${owner}>. Confirma com \`/verificacao info\` e, se for um engano, usa \`/verificacao desvincular\` primeiro.`);
    return;
  }
  if (!claim(ctx, id)) {
    await interaction.editReply(DECIDED);
    return;
  }
  const row = getRow(ctx, id)!;
  try {
    const member = await interaction.guild.members.fetch(row.user_id);
    await member.roles.add(roles, `Verificação aprovada por ${interaction.user.tag}`);
    finish(ctx, id, 'approved', interaction.user.id);
    const linked = saveLink(ctx.db, row.user_id, { name: row.nickname }, 'manual', interaction.user.id);
    if (!linked.ok) {
      await ctx.audit.log('Aprovado sem ligação ao Habblet', 'warning', [
        ['Utilizador', `${member} (${member.user.tag})`],
        ['Nickname indicado', row.nickname],
        ['Motivo', `O nick já está ligado a <@${linked.ownerId}>`],
      ]);
    }
    await updateCard(ctx, row, `Aprovado por ${interaction.user}`, COLORS.success, false);
    const roleNames = roles.map((r) => interaction.guild.roles.cache.get(r)?.name ?? r).join(' + ');
    await ctx.audit.log('Verificação aprovada', 'success', [
      ['Utilizador', `${member} (${member.user.tag})`],
      ['Nickname indicado', row.nickname],
      ['Aprovado por', `${interaction.user} (${interaction.user.tag})`],
      ['Cargos atribuídos', roleNames],
    ]);
    await interaction.editReply(`${member} foi aprovado. Cargos atribuídos: ${roleNames}. O ticket vai ser fechado e guardado.`);
    await closeVerifyTicket(ctx, row.user_id, interaction.user);
  } catch (err) {
    if (discordCode(err) === UNKNOWN_MEMBER) {
      finish(ctx, id, 'left', null);
      await updateCard(ctx, row, 'O utilizador já saiu do servidor', COLORS.neutral, false);
      await interaction.editReply('Este utilizador já saiu do servidor.');
      return;
    }
    release(ctx, id);
    await ctx.audit.error(`verify-approve:${id}`, 'Falha ao aprovar uma verificação', err);
    await interaction.editReply(`Não foi possível aprovar: ${errorMessage(err)}. Confirma se o cargo do bot está acima dos cargos a atribuir.`);
  }
}

async function askRejectConfirmation(ctx: AppContext, interaction: CachedButton, id: number): Promise<void> {
  const row = getRow(ctx, id);
  if (row?.status !== 'pending') {
    await interaction.reply({ content: DECIDED, flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.reply({
    content: `Rejeitar e **expulsar** <@${row.user_id}> do servidor?`,
    flags: MessageFlags.Ephemeral,
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`verify:reject-confirm:${id}`).setLabel('Sim, rejeitar e expulsar').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('verify:reject-cancel').setLabel('Cancelar').setStyle(ButtonStyle.Secondary),
    )],
    allowedMentions: { parse: [] },
  });
}

async function reject(ctx: AppContext, interaction: CachedButton, id: number): Promise<void> {
  await interaction.update({ content: 'A processar a rejeição…', components: [] });
  if (!claim(ctx, id)) {
    await interaction.editReply({ content: DECIDED });
    return;
  }
  const row = getRow(ctx, id)!;
  try {
    const member = await interaction.guild.members.fetch(row.user_id);
    if (!member.kickable) {
      release(ctx, id);
      await interaction.editReply({ content: 'O bot não pode expulsar este utilizador. Confirma a hierarquia de cargos e a permissão de expulsar.' });
      return;
    }
    const dm = ctx.settings.get('verification_reject_dm');
    // Tem de ser antes da expulsão, porque depois deixa de haver servidor em comum.
    if (dm) await member.send({ content: clip(dm, 2000), allowedMentions: { parse: [] } }).catch(() => undefined);
    const tag = member.user.tag;
    await member.kick(`Verificação rejeitada por ${interaction.user.tag}`);
    finish(ctx, id, 'rejected', interaction.user.id);
    await updateCard(ctx, row, `Rejeitado por ${interaction.user}. Utilizador expulso.`, COLORS.danger, false);
    await ctx.audit.log('Verificação rejeitada e utilizador expulso', 'danger', [
      ['Utilizador', `<@${row.user_id}> (${tag})`],
      ['Nickname indicado', row.nickname],
      ['Rejeitado por', `${interaction.user} (${interaction.user.tag})`],
    ]);
    await interaction.editReply({ content: `${tag} foi rejeitado e expulso. O ticket vai ser fechado e guardado.` });
    await closeVerifyTicket(ctx, row.user_id, interaction.user);
  } catch (err) {
    if (discordCode(err) === UNKNOWN_MEMBER) {
      finish(ctx, id, 'left', null);
      await updateCard(ctx, row, 'O utilizador já saiu do servidor', COLORS.neutral, false);
      await interaction.editReply({ content: 'Este utilizador já saiu do servidor.' });
      return;
    }
    release(ctx, id);
    await ctx.audit.error(`verify-reject:${id}`, 'Falha ao rejeitar uma verificação', err);
    await interaction.editReply({ content: `Não foi possível rejeitar: ${errorMessage(err)}` });
  }
}

async function showNickModal(ctx: AppContext, interaction: CachedButton, id: number): Promise<void> {
  const row = getRow(ctx, id);
  if (row?.status !== 'pending') {
    await interaction.reply({ content: DECIDED, flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.showModal(new ModalBuilder()
    .setCustomId(`verify:nick-modal:${id}`)
    .setTitle('Alterar nickname no Discord')
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId('nickname').setLabel('Nickname').setStyle(TextInputStyle.Short)
        .setRequired(true).setMinLength(1).setMaxLength(NICK_MAX).setValue(row.nickname.slice(0, NICK_MAX)),
    )));
}

export async function handleVerificationModal(ctx: AppContext, interaction: CachedModal): Promise<void> {
  if (!(await ensureStaff(ctx, interaction))) return;
  const id = Number(interaction.customId.split(':')[2]);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const row = getRow(ctx, id);
  if (row?.status !== 'pending') {
    await interaction.editReply(DECIDED);
    return;
  }
  const nickname = interaction.fields.getTextInputValue('nickname').trim();
  try {
    const member = await interaction.guild.members.fetch(row.user_id);
    if (!member.manageable) {
      await interaction.editReply('O bot não pode alterar o nickname deste utilizador. Confirma a hierarquia de cargos.');
      return;
    }
    const previous = member.displayName;
    await member.setNickname(nickname, `Alterado por ${interaction.user.tag} na verificação`);
    ctx.db.prepare('UPDATE verifications SET nickname = ? WHERE id = ?').run(nickname, id);
    await updateCard(ctx, { ...row, nickname }, 'A aguardar decisão da staff', null, true);
    await ctx.audit.log('Nickname alterado', 'info', [
      ['Utilizador', `${member} (${member.user.tag})`],
      ['Alteração', `${previous} → ${nickname}`],
      ['Alterado por', `${interaction.user} (${interaction.user.tag})`],
    ]);
    await interaction.editReply(`Nickname alterado para **${escapeMarkdown(nickname)}**.`);
  } catch (err) {
    await ctx.audit.error(`verify-nick:${id}`, 'Falha ao alterar um nickname', err);
    await interaction.editReply(`Não foi possível alterar o nickname: ${errorMessage(err)}`);
  }
}

export async function handleVerificationButton(ctx: AppContext, interaction: CachedButton): Promise<void> {
  if (!(await ensureStaff(ctx, interaction))) return;
  const [, action, rawId] = interaction.customId.split(':');
  const id = Number(rawId);
  switch (action) {
    case 'approve': return approve(ctx, interaction, id);
    case 'reject': return askRejectConfirmation(ctx, interaction, id);
    case 'reject-confirm': return reject(ctx, interaction, id);
    case 'reject-cancel':
      await interaction.update({ content: 'Rejeição cancelada.', components: [] });
      return;
    case 'nick': return showNickModal(ctx, interaction, id);
  }
}

/** Fecha os pedidos por print que ficaram abertos (por exemplo, depois da verificação automática). */
export async function closeOpenVerificationRequests(ctx: AppContext, userId: string, text: string): Promise<void> {
  const rows = ctx.db.prepare(`SELECT * FROM verifications WHERE user_id = ? AND status = 'pending'`).all(userId) as unknown as VerificationRow[];
  for (const row of rows) {
    finish(ctx, row.id, 'auto', null);
    await updateCard(ctx, row, text, COLORS.success, false);
  }
}

/** Quem sai por iniciativa própria deixa de ter um pedido pendente. */
export async function handleVerificationMemberLeft(ctx: AppContext, member: GuildMember | PartialGuildMember): Promise<void> {
  const row = ctx.db.prepare(`SELECT * FROM verifications WHERE user_id = ? AND status = 'pending'`).get(member.id) as VerificationRow | undefined;
  if (row) {
    finish(ctx, row.id, 'left', null);
    await updateCard(ctx, row, 'O utilizador saiu do servidor', COLORS.neutral, false);
  }
  const bot = ctx.client.user!;
  await closeVerifyTicket(ctx, member.id, { id: bot.id, tag: `${bot.tag ?? 'bot'} (o membro saiu)`, toString: () => `<@${bot.id}>` });
}
