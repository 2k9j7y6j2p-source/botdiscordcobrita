import { randomInt } from 'node:crypto';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, PermissionFlagsBits, TextInputBuilder,
  TextInputStyle, escapeMarkdown,
  type ButtonInteraction, type GuildMember, type ModalSubmitInteraction,
} from 'discord.js';
import type { AppContext } from '../context.js';
import type { HabbletProfile } from '../integrations/habblet.js';
import { conflictingOwner, getLink, nameKey, restoreLink, saveLink } from './habbletLinks.js';
import { closeOpenVerificationRequests } from './verification.js';

type CachedButton = ButtonInteraction<'cached'>;
type CachedModal = ModalSubmitInteraction<'cached'>;

export interface ChallengeRow {
  id: number;
  user_id: string;
  habblet_id: string | null;
  habblet_name: string;
  code: string;
  status: 'pending' | 'checking' | 'done' | 'cancelled' | 'expired';
  attempts: number;
  last_check_at: number | null;
  expires_at: number;
  created_at: number;
}

const DAY_MS = 24 * 60 * 60_000;
/** Sem letras e números que se confundem (O/0, I/1), para o código ser fácil de copiar. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
export const CODE_TTL_MS = 15 * 60_000;
export const CHECK_COOLDOWN_MS = 15_000;
export const MAX_CHECKS = 8;
export const MAX_STARTS_PER_HOUR = 5;
/** Consultas ao Habblet por minuto, no total: uma entrada em massa não pode martelar a API. */
export const LOOKUPS_PER_MINUTE = 30;
/** Caracteres aceites num nick do Habblet. */
const NICK_PATTERN = /^[\p{L}\p{N}\-_=?!@:.,]{2,32}$/u;

export function generateCode(): string {
  let code = 'IH-';
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

/** O código tem de aparecer inteiro na missão, não como parte de outra palavra. */
export function mottoHasCode(motto: string | undefined, code: string): boolean {
  if (!motto) return false;
  const normalized = motto.normalize('NFKC').toUpperCase();
  return new RegExp(`(^|[^A-Z0-9])${code}([^A-Z0-9]|$)`).test(normalized);
}

const lookupWindows = new WeakMap<AppContext, { start: number; count: number }>();

/** Limite global de consultas ao Habblet por minuto. */
export function takeLookup(ctx: AppContext, now = Date.now()): boolean {
  let window = lookupWindows.get(ctx);
  if (!window || now - window.start >= 60_000) {
    window = { start: now, count: 0 };
    lookupWindows.set(ctx, window);
  }
  if (window.count >= LOOKUPS_PER_MINUTE) return false;
  window.count++;
  return true;
}

export function autoVerificationAvailable(ctx: AppContext): boolean {
  return ctx.settings.flag('verification_auto_enabled') && ctx.habblet.profileEnabled;
}

function isVerified(ctx: AppContext, member: GuildMember): boolean {
  const roles = ctx.settings.ids('verified_role_ids');
  return roles.length > 0 && roles.every((id) => member.roles.cache.has(id));
}

function discordAccountTooNew(ctx: AppContext, member: GuildMember, now: number): boolean {
  const days = ctx.settings.int('verification_min_discord_days');
  return days > 0 && now - member.user.createdTimestamp < days * DAY_MS;
}

function habbletAccountTooNew(ctx: AppContext, profile: HabbletProfile, now: number): boolean {
  const days = ctx.settings.int('verification_min_habblet_days');
  if (days <= 0) return false;
  const created = profile.createdAt ? Date.parse(profile.createdAt) : Number.NaN;
  // Sem data fiável não há como provar a idade: passa pela staff.
  return Number.isNaN(created) || now - created < days * DAY_MS;
}

function startsInLastHour(ctx: AppContext, userId: string, now: number): number {
  const row = ctx.db.prepare('SELECT count(*) AS c FROM verification_challenges WHERE user_id = ? AND created_at > ?')
    .get(userId, now - 60 * 60_000) as { c: number };
  return row.c;
}

function getChallenge(ctx: AppContext, id: number): ChallengeRow | undefined {
  return ctx.db.prepare('SELECT * FROM verification_challenges WHERE id = ?').get(id) as ChallengeRow | undefined;
}

function setStatus(ctx: AppContext, id: number, status: ChallengeRow['status'], from: ChallengeRow['status'][]): boolean {
  const placeholders = from.map(() => '?').join(', ');
  return ctx.db.prepare(`UPDATE verification_challenges SET status = ? WHERE id = ? AND status IN (${placeholders})`)
    .run(status, id, ...from).changes === 1;
}

const MANUAL_HINT = 'Podes usar a verificação por print neste canal: a staff vai analisar o teu pedido.';

/** Motivo para não deixar usar a verificação automática agora, ou null se pode avançar. */
function blockReason(ctx: AppContext, member: GuildMember, now: number): string | null {
  if (!autoVerificationAvailable(ctx)) return `A verificação automática não está disponível de momento. ${MANUAL_HINT}`;
  if (isVerified(ctx, member)) return 'Já estás verificado(a).';
  if (discordAccountTooNew(ctx, member, now)) {
    return `A tua conta do Discord é muito recente para a verificação automática. ${MANUAL_HINT}`;
  }
  if (startsInLastHour(ctx, member.id, now) >= MAX_STARTS_PER_HOUR) {
    return `Fizeste demasiados pedidos na última hora. Tenta mais tarde ou usa a verificação por print neste canal.`;
  }
  return null;
}

function challengeButtons(id: number): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`vauto:check:${id}`).setLabel('Já pus o código').setEmoji('✅').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`vauto:cancel:${id}`).setLabel('Cancelar').setStyle(ButtonStyle.Secondary),
  );
}

function challengeText(row: Pick<ChallengeRow, 'code' | 'habblet_name' | 'expires_at'>): string {
  return [
    `O teu código é **\`${row.code}\`** (conta do Habblet: **${escapeMarkdown(row.habblet_name)}**).`,
    '',
    '**1.** Entra no Habblet com essa conta e põe o código na tua **missão**.',
    '**2.** Guarda a missão e volta aqui.',
    '**3.** Clica em **Já pus o código**.',
    '',
    `Este código só funciona para ti e expira <t:${Math.floor(row.expires_at / 1000)}:R>.`,
  ].join('\n');
}

/** Botão "Iniciar verificação automática" do painel. */
export async function handleAutoVerificationStart(ctx: AppContext, interaction: CachedButton): Promise<void> {
  const reason = blockReason(ctx, interaction.member, Date.now());
  if (reason) {
    await interaction.reply({ content: reason, flags: MessageFlags.Ephemeral });
    if (reason.includes('muito recente')) {
      await ctx.audit.log('Verificação automática recusada: conta do Discord recente', 'warning', [
        ['Utilizador', `${interaction.member} (${interaction.user.tag})`],
        ['Conta criada', `<t:${Math.floor(interaction.user.createdTimestamp / 1000)}:R>`],
      ]);
    }
    return;
  }
  await interaction.showModal(new ModalBuilder()
    .setCustomId('vauto:modal')
    .setTitle('Verificação automática')
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId('nick').setLabel('O teu nick no Habblet').setStyle(TextInputStyle.Short)
        .setRequired(true).setMinLength(2).setMaxLength(32),
    )));
}

/** Formulário com o nick: confirma a conta e entrega um código só desta pessoa. */
export async function handleAutoVerificationModal(ctx: AppContext, interaction: CachedModal): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const now = Date.now();
  // O formulário pode ser enviado muito depois de aberto: as regras voltam a ser verificadas.
  const reason = blockReason(ctx, interaction.member, now);
  if (reason) {
    await interaction.editReply(reason);
    return;
  }
  const nick = interaction.fields.getTextInputValue('nick').trim();
  if (!NICK_PATTERN.test(nick)) {
    await interaction.editReply('Esse nick tem caracteres que o Habblet não aceita. Escreve-o exatamente como aparece no jogo.');
    return;
  }
  if (!takeLookup(ctx, now)) {
    await interaction.editReply('Há muitos pedidos de verificação neste momento. Tenta de novo daqui a um minuto.');
    return;
  }

  let profile: HabbletProfile | null;
  try {
    profile = await ctx.habblet.fetchProfile(nick);
  } catch (err) {
    await ctx.audit.error('vauto-lookup', 'Falha ao consultar o Habblet na verificação automática', err);
    await interaction.editReply(`Não consegui consultar o Habblet agora. Tenta daqui a pouco. ${MANUAL_HINT}`);
    return;
  }
  // A API tem de devolver exatamente esta conta, não uma parecida.
  if (!profile || nameKey(profile.name) !== nameKey(nick)) {
    await interaction.editReply(`Não encontrei a conta **${escapeMarkdown(nick)}** no Habblet. Confirma o nick e tenta outra vez.`);
    return;
  }

  const owner = conflictingOwner(ctx.db, interaction.user.id, { id: profile.id, name: profile.name });
  if (owner) {
    await interaction.editReply('Esta conta do Habblet já está ligada a outra pessoa neste servidor. Se a conta é tua, abre um ticket para a staff analisar.');
    await ctx.audit.log('Tentativa de verificação com uma conta já ligada', 'warning', [
      ['Quem tentou', `${interaction.member} (${interaction.user.tag})`],
      ['Conta do Habblet', profile.name],
      ['Ligada a', `<@${owner}>`],
    ]);
    return;
  }
  if (habbletAccountTooNew(ctx, profile, now)) {
    await interaction.editReply(`Não consegui confirmar que a conta **${escapeMarkdown(profile.name)}** tem a idade mínima exigida. ${MANUAL_HINT}`);
    await ctx.audit.log('Verificação automática recusada: conta do Habblet recente', 'warning', [
      ['Utilizador', `${interaction.member} (${interaction.user.tag})`],
      ['Conta do Habblet', profile.name],
      ['Criada em', profile.createdAt ?? 'desconhecido'],
    ]);
    return;
  }

  const code = generateCode();
  const expiresAt = now + CODE_TTL_MS;
  let id: number;
  ctx.db.exec('BEGIN IMMEDIATE');
  try {
    // Um pedido novo substitui o anterior: só o código mais recente vale.
    ctx.db.prepare(`UPDATE verification_challenges SET status = 'cancelled' WHERE user_id = ? AND status IN ('pending', 'checking')`)
      .run(interaction.user.id);
    id = Number(ctx.db.prepare(`
      INSERT INTO verification_challenges (user_id, habblet_id, habblet_name, code, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)
    `).run(interaction.user.id, profile.id ?? null, profile.name, code, expiresAt, now).lastInsertRowid);
    ctx.db.exec('COMMIT');
  } catch (err) {
    ctx.db.exec('ROLLBACK');
    throw err;
  }
  await interaction.editReply({
    content: challengeText({ code, habblet_name: profile.name, expires_at: expiresAt }),
    components: [challengeButtons(id)],
  });
}

/** Botões "Já pus o código" e "Cancelar". */
export async function handleAutoVerificationButton(ctx: AppContext, interaction: CachedButton): Promise<void> {
  const [, action, rawId] = interaction.customId.split(':');
  const row = getChallenge(ctx, Number(rawId));
  if (!row || row.user_id !== interaction.user.id) {
    await interaction.reply({ content: 'Este pedido de verificação não é teu.', flags: MessageFlags.Ephemeral });
    return;
  }
  if (action === 'cancel') {
    setStatus(ctx, row.id, 'cancelled', ['pending']);
    await interaction.update({ content: 'Verificação cancelada. Podes começar de novo quando quiseres.', components: [] });
    return;
  }
  if (action === 'check') await checkChallenge(ctx, interaction, row);
}

async function checkChallenge(ctx: AppContext, interaction: CachedButton, row: ChallengeRow): Promise<void> {
  const now = Date.now();
  if (row.status !== 'pending' && row.status !== 'checking') {
    await interaction.update({ content: 'Este pedido já terminou. Se precisares, começa uma nova verificação.', components: [] });
    return;
  }
  if (now > row.expires_at || row.attempts >= MAX_CHECKS) {
    setStatus(ctx, row.id, 'expired', ['pending']);
    const why = now > row.expires_at ? 'O código expirou.' : 'Atingiste o limite de tentativas para este código.';
    await interaction.update({ content: `${why} Clica outra vez em **Iniciar verificação automática** para receber um novo.`, components: [] });
    return;
  }
  if (row.last_check_at && now - row.last_check_at < CHECK_COOLDOWN_MS) {
    const wait = Math.ceil((CHECK_COOLDOWN_MS - (now - row.last_check_at)) / 1000);
    await interaction.reply({ content: `Espera ${wait} s antes de tentar outra vez.`, flags: MessageFlags.Ephemeral });
    return;
  }
  // Só um clique de cada vez avança, mesmo com cliques repetidos.
  const claimed = ctx.db.prepare(`
    UPDATE verification_challenges SET status = 'checking', attempts = attempts + 1, last_check_at = ? WHERE id = ? AND status = 'pending'
  `).run(now, row.id).changes === 1;
  if (!claimed) {
    await interaction.reply({ content: 'Já estou a confirmar o teu código. Aguarda um momento.', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferUpdate();

  const retry = async (message: string) => {
    setStatus(ctx, row.id, 'pending', ['checking']);
    const left = MAX_CHECKS - (row.attempts + 1);
    await interaction.editReply({
      content: `${challengeText(row)}\n\n⚠️ ${message}${left > 0 ? ` (restam ${left} tentativas)` : ''}`,
      components: left > 0 ? [challengeButtons(row.id)] : [],
    });
  };
  const stop = async (message: string) => {
    setStatus(ctx, row.id, 'cancelled', ['checking']);
    await interaction.editReply({ content: message, components: [] });
  };

  if (!takeLookup(ctx, now)) return retry('Há muitos pedidos neste momento. Tenta de novo daqui a um minuto.');
  let profile: HabbletProfile | null;
  try {
    profile = await ctx.habblet.fetchProfile(row.habblet_name);
  } catch (err) {
    await ctx.audit.error('vauto-lookup', 'Falha ao consultar o Habblet na verificação automática', err);
    return retry('Não consegui consultar o Habblet agora. Tenta daqui a pouco.');
  }
  if (!profile) return retry(`Não encontrei a conta **${escapeMarkdown(row.habblet_name)}** no Habblet.`);
  // A conta tem de ser a mesma do início do pedido, mesmo que o nick tenha sido trocado entretanto.
  const sameAccount = row.habblet_id && profile.id ? profile.id === row.habblet_id : nameKey(profile.name) === nameKey(row.habblet_name);
  if (!sameAccount) return stop('A conta do Habblet mudou desde o início do pedido. Começa uma nova verificação.');
  if (!mottoHasCode(profile.motto, row.code)) {
    return retry('Ainda não vejo o código na tua missão. Confirma que guardaste a missão no jogo; pode demorar até um minuto a aparecer.');
  }

  const roles = ctx.settings.ids('verified_role_ids');
  if (roles.length === 0) {
    await ctx.audit.error('vauto-roles', 'Verificação automática sem cargos configurados', new Error('verified_role_ids vazio'));
    return retry('A verificação ainda não está configurada pela staff. Tenta mais tarde.');
  }
  const member = interaction.member;
  const saved = saveLink(ctx.db, member.id, { id: profile.id ?? row.habblet_id, name: profile.name }, 'auto', null, now);
  if (!saved.ok) {
    await ctx.audit.log('Tentativa de verificação com uma conta já ligada', 'warning', [
      ['Quem tentou', `${member} (${member.user.tag})`],
      ['Conta do Habblet', profile.name],
      ['Ligada a', `<@${saved.ownerId}>`],
    ]);
    return stop('Esta conta do Habblet já está ligada a outra pessoa neste servidor. Se a conta é tua, abre um ticket.');
  }
  try {
    await member.roles.add(roles, `Verificação automática: código ${row.code} confirmado na missão de ${profile.name}`);
  } catch (err) {
    restoreLink(ctx.db, member.id, saved.previous);
    await ctx.audit.error(`vauto-roles:${member.id}`, 'Falha ao dar os cargos na verificação automática', err);
    return retry('Não consegui atribuir-te os cargos. A staff já foi avisada; tenta mais tarde.');
  }
  setStatus(ctx, row.id, 'done', ['checking']);

  let nickNote = '';
  if (member.manageable && !member.permissions.has(PermissionFlagsBits.Administrator)) {
    try {
      await member.setNickname(profile.name, 'Verificação automática: nickname igual ao do Habblet');
    } catch (err) {
      nickNote = ' (o apelido não foi alterado)';
      await ctx.audit.error(`vauto-nick:${member.id}`, 'Falha ao alterar o apelido na verificação automática', err);
    }
  } else {
    nickNote = ' (o apelido não foi alterado por falta de permissão)';
  }
  await closeOpenVerificationRequests(ctx, member.id, 'Verificado automaticamente');

  const roleNames = roles.map((r) => interaction.guild.roles.cache.get(r)?.name ?? r).join(' + ');
  await ctx.audit.log('Verificação automática concluída', 'success', [
    ['Utilizador', `${member} (${member.user.tag})`],
    ['Conta do Habblet', profile.id ? `${profile.name} (ID ${profile.id})` : profile.name],
    ['Código confirmado', `${row.code} (tentativa ${row.attempts + 1})`],
    ['Cargos atribuídos', roleNames + nickNote],
  ]);
  await interaction.editReply({
    content: `✅ Estás verificado(a) como **${escapeMarkdown(profile.name)}**! Já podes tirar o código da tua missão.`,
    components: [],
  });
}

/** Se um membro verificado mudar o apelido, repõe o nick do Habblet (impede fingir ser outra pessoa). */
export async function enforceLinkedNickname(ctx: AppContext, member: GuildMember): Promise<void> {
  if (!ctx.settings.flag('verification_lock_nickname')) return;
  const link = getLink(ctx.db, member.id);
  if (!link || !isVerified(ctx, member)) return;
  // Um nick só declarado pelo próprio membro (/nick definir) não foi confirmado e não trava o apelido.
  if (link.method === 'declarado') return;
  if (member.permissions.has(PermissionFlagsBits.Administrator) || !member.manageable) return;
  if (member.displayName === link.habblet_name) return;
  const previous = member.displayName;
  try {
    await member.setNickname(link.habblet_name, `Apelido bloqueado: verificado como ${link.habblet_name} no Habblet`);
  } catch (err) {
    await ctx.audit.error(`nick-lock:${member.id}`, 'Falha ao repor o apelido de um membro verificado', err);
    return;
  }
  await ctx.audit.log('Apelido reposto', 'info', [
    ['Utilizador', `${member} (${member.user.tag})`],
    ['Tentou usar', previous],
    ['Reposto para', link.habblet_name],
  ]);
}

/** Limpeza diária dos códigos que já não servem. */
export function expireChallenges(ctx: Pick<AppContext, 'db'>, now = Date.now()): void {
  ctx.db.prepare(`UPDATE verification_challenges SET status = 'expired' WHERE status = 'pending' AND expires_at < ?`).run(now);
  ctx.db.prepare('DELETE FROM verification_challenges WHERE created_at < ?').run(now - 30 * DAY_MS);
}

