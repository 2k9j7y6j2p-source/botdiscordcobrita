import {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle,
  type AutocompleteInteraction, type ButtonInteraction, type ChatInputCommandInteraction, type GuildMember, type ModalSubmitInteraction,
} from 'discord.js';
import { COLORS, baseEmbed, ehStaff, getTextChannel, type AppContext } from '../context.js';
import type { Db } from '../db.js';
import { formatReais, parsePrice } from '../integrations/localRares.js';
import { clip } from '../lib/format.js';
import { limparTexto, sparkline, textoVariacao, variacao } from '../lib/text.js';
import { listarPrecos } from './prices.js';
import { fuzzySearch } from '../lib/fuzzy.js';
import { faltaConfig, quem } from './reputation.js';

export const MAX_ITENS_AVALIAR = 60;

export interface Avaliacao {
  reconhecidos: { item: string; quantidade: number; unitario: number; subtotal: number }[];
  naoEncontrados: string[];
  total: number;
  /** Mais de 30% dos itens da lista ficaram de fora. */
  sugerirManual: boolean;
}

export function salvarPatrimonio(db: Db, userId: string, total: number, origem: 'auto' | 'manual' | 'print', por: string | null, now = Date.now()): void {
  db.prepare('INSERT INTO patrimonio (user_id, total, origem, avaliado_por, data) VALUES (?, ?, ?, ?, ?)').run(userId, total, origem, por, now);
}

async function erro(interaction: ChatInputCommandInteraction<'cached'> | ButtonInteraction<'cached'> | ModalSubmitInteraction<'cached'>, content: string): Promise<void> {
  const payload = { content, flags: MessageFlags.Ephemeral as const, allowedMentions: { parse: [] } };
  if (interaction.deferred || interaction.replied) await interaction.followUp(payload);
  else await interaction.reply(payload);
}

// ---------------------------------------------------------------- /avaliar

/** Lista de raros com o preço enquanto se escreve o nome no /avaliar; o valor escolhido é o nome exato. */
export async function handleEvaluateAutocomplete(ctx: AppContext, interaction: AutocompleteInteraction<'cached'>): Promise<void> {
  const alvo = String(interaction.options.getFocused()).trim();
  const lista = listarPrecos(ctx.db);
  const achados = alvo
    ? fuzzySearch(alvo, lista.map((p) => ({ id: p.item_key, name: p.item, aliases: p.codigo ? [p.codigo] : [], valor: p.valor })), 25).map((m) => m.item)
    : lista.slice(0, 25).map((p) => ({ name: p.item, valor: p.valor }));
  await interaction.respond(achados.map((i) => ({ name: clip(`${i.name} — ${formatReais(i.valor)}`, 100), value: clip(i.name, 100) })));
}

/** Cartão público com o resultado. Guarda o total no patrimônio quando algum item foi reconhecido. */
export function publicarResultado(ctx: AppContext, member: GuildMember, r: Avaliacao) {
  const linhas = r.reconhecidos.map((i) => `${i.quantidade}× **${clip(i.item, 50)}** — ${formatReais(i.unitario)}${i.quantidade > 1 ? ` = ${formatReais(i.subtotal)}` : ''}`);
  const embed = baseEmbed(ctx)
    .setTitle(`💰 Total: ${formatReais(r.total)}`)
    .setAuthor({ name: `Avaliação de ${member.displayName}`, iconURL: member.user.displayAvatarURL() })
    .setDescription(clip(linhas.length ? linhas.join('\n') : 'Nenhum item da lista está na tabela de preços.', 4096));
  if (r.naoEncontrados.length) {
    embed.addFields({ name: `❓ Não encontrados (${r.naoEncontrados.length})`, value: clip(r.naoEncontrados.join(', '), 1024) });
  }
  if (r.sugerirManual) {
    embed.addFields({ name: '💡 Sugestão', value: 'Muitos itens ficaram de fora. Para uma avaliação completa feita pela staff, use **/avaliar_manual** com um print do seu inventário.' });
  }
  if (r.reconhecidos.length) {
    salvarPatrimonio(ctx.db, member.id, r.total, 'auto', null);
    embed.setFooter({ text: 'Valores da tabela de preços do Império Habblet. Salvo no seu /patrimonio.' });
  }
  return { embeds: [embed], allowedMentions: { parse: [] as [] } };
}

// ---------------------------------------------------------------- /avaliar_manual

export async function handleManualEvaluationCommand(ctx: AppContext, interaction: ChatInputCommandInteraction<'cached'>): Promise<void> {
  const falta = faltaConfig(ctx, 'canal_avaliacoes', 'canal_logs');
  if (falta) return erro(interaction, falta);
  const imagem = interaction.options.getAttachment('imagem');
  if (imagem && !imagem.contentType?.startsWith('image/')) return erro(interaction, 'O anexo precisa ser uma imagem (print do inventário).');
  if (imagem && imagem.size > 8 * 1024 * 1024) return erro(interaction, 'A imagem pode ter no máximo 8 MB.');
  ctx.db.prepare(`
    INSERT INTO avaliacao_intents (user_id, image_url, image_name, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET image_url = excluded.image_url, image_name = excluded.image_name, created_at = excluded.created_at
  `).run(interaction.user.id, imagem?.url ?? null, imagem?.name ?? null, Date.now());
  await interaction.showModal(new ModalBuilder()
    .setCustomId('avaliacao:pedido')
    .setTitle('Avaliação manual do inventário')
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId('observacoes').setLabel('O que você quer avaliar?').setStyle(TextInputStyle.Paragraph)
        .setPlaceholder('Ex.: meu quarto inteiro, os raros do print, itens que não estão na tabela...').setRequired(true).setMaxLength(1000),
    )));
}

function cartaoPedido(ctx: Pick<AppContext, 'settings'>, id: number, userId: string, observacoes: string, imagem: string | null) {
  const embed = baseEmbed(ctx)
    .setTitle(`📦 Pedido de avaliação #${id}`)
    .setDescription(`**Autor:** <@${userId}>\n\n${observacoes}`);
  if (imagem) embed.setImage(`attachment://${imagem}`);
  const botao = new ButtonBuilder().setCustomId(`avaliacao:avaliar:${id}`).setLabel('Avaliar').setEmoji('🧮').setStyle(ButtonStyle.Primary);
  return { embed, row: new ActionRowBuilder<ButtonBuilder>().addComponents(botao) };
}

export async function handleManualEvaluationModal(ctx: AppContext, interaction: ModalSubmitInteraction<'cached'>): Promise<void> {
  const falta = faltaConfig(ctx, 'canal_avaliacoes', 'canal_logs');
  if (falta) return erro(interaction, falta);
  const channel = await getTextChannel(ctx, ctx.settings.get('evaluation_channel_id'));
  if (!channel) return erro(interaction, 'O `canal_avaliacoes` configurado no /setup não existe mais. Avise a staff.');
  const observacoes = limparTexto(interaction.fields.getTextInputValue('observacoes'), 1000);
  if (!observacoes) return erro(interaction, 'Escreva o que você quer avaliar.');
  const intent = ctx.db.prepare('SELECT image_url, image_name FROM avaliacao_intents WHERE user_id = ?').get(interaction.user.id) as
    { image_url: string | null; image_name: string | null } | undefined;
  ctx.db.prepare('DELETE FROM avaliacao_intents WHERE user_id = ?').run(interaction.user.id);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const id = Number(ctx.db.prepare('INSERT INTO avaliacoes_manuais (user_id, observacoes, criado_em) VALUES (?, ?, ?)')
    .run(interaction.user.id, observacoes, Date.now()).lastInsertRowid);
  // O link do anexo do comando expira; a imagem vai copiada para a mensagem do pedido.
  const ext = intent?.image_name?.match(/\.(png|jpe?g|gif|webp)$/i)?.[0] ?? '.png';
  const nomeImagem = intent?.image_url ? `inventario-${id}${ext.toLowerCase()}` : null;
  const { embed, row } = cartaoPedido(ctx, id, interaction.user.id, observacoes, nomeImagem);
  try {
    const msg = await channel.send({
      embeds: [embed], components: [row], allowedMentions: { parse: [] },
      files: nomeImagem ? [new AttachmentBuilder(intent!.image_url!, { name: nomeImagem })] : [],
    });
    ctx.db.prepare('UPDATE avaliacoes_manuais SET channel_id = ?, message_id = ? WHERE id = ?').run(channel.id, msg.id, id);
  } catch (err) {
    ctx.db.prepare(`UPDATE avaliacoes_manuais SET status = 'erro' WHERE id = ?`).run(id);
    await ctx.audit.error('avaliacao-manual', 'Falha ao publicar um pedido de avaliação', err);
    await interaction.editReply({ content: 'Não consegui enviar o pedido para a staff. Tente de novo daqui a pouco.' });
    return;
  }
  await ctx.audit.log(`Pedido de avaliação #${id}`, 'info', [['Membro', quem(ctx.db, interaction.user.id)], ['Com imagem', nomeImagem ? 'Sim' : 'Não']]);
  await interaction.editReply({ content: `✅ Pedido #${id} enviado. A staff vai avaliar e você recebe o resultado por mensagem privada.` });
}

/** Botão [Avaliar]: o custom_id é fixo, por isso continua a funcionar depois de o bot reiniciar. */
export async function handleEvaluationButton(ctx: AppContext, interaction: ButtonInteraction<'cached'>): Promise<void> {
  if (!ehStaff(ctx, interaction.member)) return erro(interaction, 'Só a staff pode avaliar pedidos.');
  const id = Number(interaction.customId.split(':')[2]);
  const row = ctx.db.prepare('SELECT status FROM avaliacoes_manuais WHERE id = ?').get(id) as { status: string } | undefined;
  if (!row) return erro(interaction, 'Este pedido não existe mais.');
  if (row.status !== 'pendente') return erro(interaction, 'Este pedido já foi avaliado.');
  await interaction.showModal(new ModalBuilder()
    .setCustomId(`avaliacao:resultado:${id}`)
    .setTitle(`Avaliar pedido #${id}`)
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId('total').setLabel('Total (em Reais)').setStyle(TextInputStyle.Short).setPlaceholder('Ex.: 1.250 ou 37,5').setRequired(true).setMaxLength(20),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId('observacao').setLabel('Observação para o membro').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(500),
      ),
    ));
}

export async function handleEvaluationResultModal(ctx: AppContext, interaction: ModalSubmitInteraction<'cached'>): Promise<void> {
  if (!ehStaff(ctx, interaction.member)) return erro(interaction, 'Só a staff pode avaliar pedidos.');
  const id = Number(interaction.customId.split(':')[2]);
  const total = parsePrice(interaction.fields.getTextInputValue('total'));
  if (total === null || total <= 0 || total > 1_000_000_000) return erro(interaction, 'Total inválido. Use um número positivo, por exemplo `1.250` ou `37,5`.');
  const observacao = limparTexto(interaction.fields.getTextInputValue('observacao') ?? '', 500);
  // Só uma pessoa da staff ganha a avaliação, mesmo com dois cliques ao mesmo tempo.
  const claim = ctx.db.prepare(`UPDATE avaliacoes_manuais SET status = 'avaliando' WHERE id = ? AND status = 'pendente'`).run(id);
  if (claim.changes !== 1) return erro(interaction, 'Este pedido já foi avaliado.');
  const pedido = ctx.db.prepare('SELECT * FROM avaliacoes_manuais WHERE id = ?').get(id) as { user_id: string; observacoes: string };
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const now = Date.now();
  ctx.db.exec('BEGIN IMMEDIATE');
  try {
    salvarPatrimonio(ctx.db, pedido.user_id, total, 'manual', interaction.user.id, now);
    ctx.db.prepare(`UPDATE avaliacoes_manuais SET status = 'avaliado', total = ?, observacao_staff = ?, avaliado_por = ?, avaliado_em = ? WHERE id = ?`)
      .run(total, observacao || null, interaction.user.id, now, id);
    ctx.db.exec('COMMIT');
  } catch (err) {
    ctx.db.exec('ROLLBACK');
    ctx.db.prepare(`UPDATE avaliacoes_manuais SET status = 'pendente' WHERE id = ?`).run(id);
    throw err;
  }
  const dm = await ctx.client.users.fetch(pedido.user_id)
    .then((u) => u.send({
      embeds: [baseEmbed(ctx).setTitle(`💰 Seu inventário foi avaliado: ${formatReais(total)}`)
        .setDescription(`Pedido #${id}${observacao ? `\n\n**Observação da staff:** ${observacao}` : ''}\n\nVeja a evolução em **/patrimonio**.`)],
    }))
    .then(() => true, () => false);
  await ctx.audit.log(`Avaliação manual #${id}`, 'success', [
    ['Membro', quem(ctx.db, pedido.user_id)],
    ['Total', formatReais(total)],
    ['Avaliado por', quem(ctx.db, interaction.user.id)],
    ['Mensagem privada', dm ? 'Enviada' : 'Não entregue (privadas fechadas)'],
  ]);
  try {
    if (interaction.message) {
      const original = interaction.message.embeds[0];
      const embed = baseEmbed(ctx).setColor(COLORS.success)
        .setTitle(`✅ Pedido de avaliação #${id} — ${formatReais(total)}`)
        .setDescription(original?.description ?? `**Autor:** <@${pedido.user_id}>`)
        .addFields({ name: 'Avaliado por', value: `<@${interaction.user.id}>`, inline: true });
      if (observacao) embed.addFields({ name: 'Observação', value: observacao });
      if (original?.image?.url) embed.setImage(original.image.url);
      await interaction.message.edit({ embeds: [embed], components: [], allowedMentions: { parse: [] } });
    }
  } catch (err) {
    await ctx.audit.error('avaliacao-card', 'Falha ao atualizar o cartão da avaliação', err);
  }
  await interaction.editReply({ content: `✅ Avaliação #${id} salva: ${formatReais(total)}.${dm ? ' O membro recebeu o resultado por mensagem privada.' : ' Não consegui enviar mensagem privada ao membro (privadas fechadas).'}` });
}

// ---------------------------------------------------------------- /patrimonio

export async function handleWealthCommand(ctx: AppContext, interaction: ChatInputCommandInteraction<'cached'>): Promise<void> {
  const user = interaction.options.getUser('membro') ?? interaction.user;
  const rows = (ctx.db.prepare('SELECT total, origem, data FROM patrimonio WHERE user_id = ? ORDER BY data DESC, id DESC LIMIT 10')
    .all(user.id) as { total: number; origem: string; data: number }[]).reverse();
  const proprio = user.id === interaction.user.id;
  if (rows.length === 0) {
    return erro(interaction, proprio ? 'Você ainda não tem avaliações. Use **/avaliar** com a lista dos seus itens.' : `<@${user.id}> ainda não tem avaliações.`);
  }
  const ultima = rows.at(-1)!;
  const anterior = rows.at(-2);
  const embed = baseEmbed(ctx)
    .setTitle(`💼 Patrimônio de ${interaction.guild.members.cache.get(user.id)?.displayName ?? user.username}`)
    .addFields(
      { name: 'Última avaliação', value: `\`${formatReais(ultima.total)}\` em <t:${Math.floor(ultima.data / 1000)}:d> (${ultima.origem === 'manual' ? 'pela staff' : ultima.origem === 'print' ? 'por print do inventário' : 'automática'})`, inline: false },
      { name: 'Contra a anterior', value: anterior ? textoVariacao(variacao(anterior.total, ultima.total)) : 'Primeira avaliação', inline: true },
      { name: `Últimas ${rows.length}`, value: `\`${sparkline(rows.map((r) => r.total))}\``, inline: true },
    );
  await interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
}
