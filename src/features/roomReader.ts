import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags,
  type Attachment, type ButtonInteraction, type Message,
} from 'discord.js';
import { baseEmbed, ehStaff, type AppContext } from '../context.js';
import type { Db } from '../db.js';
import { formatReais } from '../integrations/localRares.js';
import { lerQuarto, type ItemCatalogo, type LeituraQuarto } from '../integrations/roomVision.js';
import { clip } from '../lib/format.js';
import { adicionarAoRascunho, painelAvaliacao } from './evaluationPanel.js';
import { precoPorCodigo } from './prices.js';
import { salvarPatrimonio } from './evaluation.js';
import { nameKey } from './habbletLinks.js';
import { dicasParaIa } from './inventoryIcons.js';

/**
 * Canal de avaliação por print: a Staff envia o print do inventário de um membro (com o nome dele), a IA diz que raros vê e o bot
 * soma os valores da tabela de preços. O resultado é uma estimativa; o botão abre o /avaliar
 * já preenchido para o membro conferir e só aí o total vai para o /patrimonio.
 */

const TIPOS = { 'image/png': 'image/png', 'image/jpeg': 'image/jpeg', 'image/jpg': 'image/jpeg', 'image/webp': 'image/webp', 'image/gif': 'image/gif' } as const;
const MAX_BYTES = 5 * 1024 * 1024; // limite de uma imagem na API
const MAX_LADO = 4000;
const INTERVALO_MS = 60_000;
export const MAX_POR_DIA = 1;
const MAX_SIMULTANEAS = 2;
const DIA = 24 * 60 * 60_000;

const ocupados = new Set<string>();
const ultimo = new Map<string, number>();
let emCurso = 0;

export interface LinhaQuarto { codigo: string; item: string; item_key: string; quantidade: number; lote1: number; unitario: number; subtotal: number; confianca: string }
export interface ResultadoQuarto { linhas: LinhaQuarto[]; naoIdentificados: string[]; total: number; aviso?: string }

/** Lista enviada à IA: os raros da tabela de preços que têm código do jogo, sempre pela mesma ordem (cache). */
export function catalogoParaIa(db: Db): ItemCatalogo[] {
  return (db.prepare('SELECT codigo, item AS nome FROM precos WHERE removido = 0 AND codigo IS NOT NULL ORDER BY codigo').all() as unknown as ItemCatalogo[]);
}

/** Junta a leitura da IA com os preços atuais. Um código sem preço passa a "não identificado". */
export function calcularQuarto(db: Db, leitura: LeituraQuarto): ResultadoQuarto {
  const linhas: LinhaQuarto[] = [];
  const naoIdentificados = [...leitura.naoIdentificados];
  for (const i of leitura.itens) {
    const p = precoPorCodigo(db, i.codigo);
    if (!p) { naoIdentificados.push(i.onde || i.codigo); continue; }
    // Regra do Império: o lote 1 de um LTD vale o dobro.
    const lote1 = Math.min(i.lote1 ?? 0, i.quantidade);
    linhas.push({ codigo: i.codigo, item: p.item, item_key: p.item_key, quantidade: i.quantidade, lote1, unitario: p.valor, subtotal: Math.round(p.valor * (i.quantidade + lote1) * 100) / 100, confianca: i.confianca });
  }
  linhas.sort((a, b) => b.subtotal - a.subtotal);
  const total = Math.round(linhas.reduce((s, l) => s + l.subtotal, 0) * 100) / 100;
  return { linhas, naoIdentificados, total, aviso: leitura.aviso };
}

const MARCA = { alta: '', media: ' 🟡', baixa: ' ❓' } as Record<string, string>;

export function cartaoQuarto(ctx: Pick<AppContext, 'settings'>, r: ResultadoQuarto, leituraId: number, autor: string) {
  const linhas = r.linhas.map((l) => `${l.quantidade}× **${clip(l.item, 45)}** — ${formatReais(l.unitario)}${l.lote1 ? ` · ${l.lote1 === 1 ? 'lote 1' : `${l.lote1}× lote 1`} vale ×2` : ''}${l.quantidade > 1 || l.lote1 ? ` = ${formatReais(l.subtotal)}` : ''}${MARCA[l.confianca] ?? ''}`);
  const embed = baseEmbed(ctx)
    .setTitle(`💰 Valor estimado: ${formatReais(r.total)}`)
    .setDescription(clip([`Inventário de <@${autor}>`, '', ...(linhas.length ? linhas : ['Nenhum raro da tabela foi reconhecido neste print.'])].join('\n'), 4096));
  if (r.naoIdentificados.length) embed.addFields({ name: `❓ Não identificados (${r.naoIdentificados.length})`, value: clip(r.naoIdentificados.join(', '), 1024) });
  if (r.aviso) embed.addFields({ name: '⚠️ Aviso', value: clip(r.aviso, 1024) });
  embed.addFields({ name: 'Como ler', value: '🟡 dúvida entre variantes · ❓ palpite. Leitura automática por IA.' });
  if (r.linhas.length) embed.setFooter({ text: 'Valor salvo no /patrimonio do membro. Algo errado? O membro clica abaixo, corrige e calcula de novo.' });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`quarto:conferir:${leituraId}`).setLabel('Conferir e salvar no /avaliar').setEmoji('🧮').setStyle(ButtonStyle.Primary).setDisabled(r.linhas.length === 0),
  );
  return { embeds: [embed], components: [row], allowedMentions: { parse: [] as [] } };
}

/** A imagem pode vir anexada ou dentro de uma mensagem reencaminhada (snapshot). */
export function imagemDe(message: Pick<Message, 'attachments'> & { messageSnapshots?: Message['messageSnapshots'] }): Attachment | undefined {
  const anexos = [...message.attachments.values(), ...[...(message.messageSnapshots?.values() ?? [])].flatMap((s) => [...s.attachments.values()])];
  return anexos.find((a) => a.contentType && a.contentType.split(';')[0]!.trim() in TIPOS);
}

/**
 * O membro a avaliar vem escrito na mensagem: @menção, nome no Discord (utilizador, apelido) ou nick do Habblet.
 */
export async function membroDaMensagem(ctx: AppContext, message: Message<true>): Promise<{ id: string } | null> {
  const mencionado = [...message.mentions.users.values()].find((u) => !u.bot);
  if (mencionado) return { id: mencionado.id };
  const nome = message.content.replace(/<[@#][!&]?\d+>/g, '').trim();
  if (!nome || nome.length > 40) return null;
  const chave = nameKey(nome);
  const link = ctx.db.prepare('SELECT discord_id FROM habblet_links WHERE habblet_name_key = ?').get(chave) as { discord_id: string } | undefined;
  if (link) return { id: link.discord_id };
  const achados = await message.guild.members.fetch({ query: nome, limit: 10 }).catch(() => null);
  const exato = [...(achados?.values() ?? [])].find((m) => [m.user.username, m.user.globalName, m.displayName, m.nickname].some((n) => n && nameKey(n) === chave));
  return exato ? { id: exato.id } : null;
}

export async function handleRoomMessage(ctx: AppContext, message: Message<true>, agora = Date.now()): Promise<void> {
  const canal = ctx.settings.get('room_reader_channel_id');
  if (!canal || message.channelId !== canal || message.author.bot) return;
  const anexo = imagemDe(message);
  if (!anexo) return;
  const staff = message.author.id;
  const responder = (content: string) => message.reply({ content, allowedMentions: { parse: [] } });
  // Só a Staff (ou um administrador) envia prints para avaliação.
  if (!message.member || !ehStaff(ctx, message.member)) return void (await responder('Só a Staff pode enviar prints para avaliação. Peça a alguém da Staff para avaliar o seu inventário.'));
  if (!ctx.visao) return void (await responder('A avaliação por print ainda não está ativa (falta configurar a IA).'));
  const alvo = await membroDaMensagem(ctx, message);
  if (!alvo) return void (await responder('Escreva junto com a imagem o membro a avaliar: o @ dele, o nome no Discord ou o nick do Habblet.'));
  if (anexo.size > MAX_BYTES) return void (await responder('O print pode ter no máximo 5 MB. Envie um print menor (por exemplo, em JPG).'));
  if ((anexo.width ?? 0) > MAX_LADO || (anexo.height ?? 0) > MAX_LADO) return void (await responder(`O print pode ter no máximo ${MAX_LADO} pixels de lado.`));
  if (ocupados.has(alvo.id)) return void (await responder(`Ainda estou lendo um print de <@${alvo.id}>. Espere a resposta.`));
  const espera = (ultimo.get(staff) ?? 0) + INTERVALO_MS - agora;
  if (espera > 0) return void (await responder(`Espere ${Math.ceil(espera / 1000)} segundos antes de enviar outro print.`));
  const hoje = (ctx.db.prepare('SELECT COUNT(*) AS n FROM quarto_leituras WHERE user_id = ? AND criado_em > ?').get(alvo.id, agora - DIA) as { n: number }).n;
  if (hoje >= MAX_POR_DIA) return void (await responder(`<@${alvo.id}> já teve um print avaliado nas últimas 24 horas. O limite é ${MAX_POR_DIA} por membro por dia.`));
  if (emCurso >= MAX_SIMULTANEAS) return void (await responder('Estou lendo outros prints agora. Envie de novo daqui a um minuto.'));

  ocupados.add(alvo.id);
  emCurso++;
  ultimo.set(staff, agora);
  const aviso = await message.reply({ content: `🔎 Lendo o inventário de <@${alvo.id}>… isto pode levar até um minuto.`, allowedMentions: { parse: [] } });
  try {
    const res = await fetch(anexo.url);
    if (!res.ok) throw new Error(`download do print: HTTP ${res.status}`);
    const data = Buffer.from(await res.arrayBuffer());
    const mediaType = TIPOS[anexo.contentType!.split(';')[0]!.trim() as keyof typeof TIPOS];
    const catalogo = catalogoParaIa(ctx.db);
    // Primeiro, a comparação (grátis) com os ícones oficiais; vai como dica para a IA.
    const celulas = ctx.icones ? await ctx.icones(data).catch(() => []) : [];
    const dicas = dicasParaIa(celulas, new Map(catalogo.map((c) => [c.codigo, c.nome])));
    const leitura = await lerQuarto(ctx.visao, catalogo, { data, mediaType }, dicas);
    const r = calcularQuarto(ctx.db, leitura);
    const id = Number(ctx.db.prepare('INSERT INTO quarto_leituras (user_id, message_id, itens, total, criado_em) VALUES (?, ?, ?, ?, ?)')
      .run(alvo.id, message.id, JSON.stringify(r.linhas.map((l) => ({ k: l.item_key, q: l.quantidade + l.lote1 }))), r.total, agora).lastInsertRowid);
    // A Staff enviou o print: o valor estimado já fica no /patrimonio do membro avaliado.
    if (r.linhas.length) salvarPatrimonio(ctx.db, alvo.id, r.total, 'print', staff, agora);
    await aviso.edit({ content: '', ...cartaoQuarto(ctx, r, id, alvo.id) });
    await ctx.audit.log('Print avaliado por IA', 'info', [
      ['Membro', `\`${alvo.id}\``],
      ['Enviado por', `\`${staff}\``],
      ['Raros', `${r.linhas.reduce((s, l) => s + l.quantidade, 0)} (${r.linhas.length} tipos)`],
      ['Total estimado', formatReais(r.total)],
      ['Patrimônio', r.linhas.length ? 'Salvo' : 'Nada salvo (nenhum raro reconhecido)'],
    ]);
  } catch (err) {
    await ctx.audit.error('room-reader', 'Falha ao ler um print de inventário', err);
    await aviso.edit({ content: 'Não consegui ler este print agora. Tente de novo daqui a pouco.' }).catch(() => undefined);
  } finally {
    ocupados.delete(alvo.id);
    emCurso--;
  }
}

/**
 * Botão "Conferir e salvar no /avaliar": acrescenta os raros lidos à lista do painel do membro
 * (várias páginas do inventário somam-se). Cada leitura só entra uma vez.
 */
export async function handleRoomButton(ctx: AppContext, interaction: ButtonInteraction<'cached'>): Promise<void> {
  const id = Number(interaction.customId.split(':')[2]);
  const row = ctx.db.prepare('SELECT user_id, itens FROM quarto_leituras WHERE id = ?').get(id) as { user_id: string; itens: string } | undefined;
  if (!row) return void (await interaction.reply({ content: 'Esta leitura não existe mais.', flags: MessageFlags.Ephemeral }));
  if (row.user_id !== interaction.user.id) {
    return void (await interaction.reply({ content: 'Este botão é do membro avaliado: só ele pode conferir e salvar no próprio /patrimonio.', flags: MessageFlags.Ephemeral }));
  }
  const itens = JSON.parse(row.itens) as { k: string; q: number }[];
  const primeira = ctx.db.prepare('UPDATE quarto_leituras SET carregado = 1 WHERE id = ? AND carregado = 0').run(id).changes === 1;
  if (primeira) for (const i of itens) adicionarAoRascunho(ctx.db, interaction.user.id, i.k, i.q);
  const aviso = primeira
    ? '📥 Raros do print carregados. O valor já está no seu /patrimonio; se corrigir algo aqui e clicar em **✅ Calcular**, fica salvo o valor corrigido.'
    : 'ℹ️ Este print já estava na sua lista. Corrija o que for preciso e clique em **✅ Calcular**.';
  await interaction.reply({
    ...painelAvaliacao(ctx, interaction.user.id, { aviso }),
    flags: MessageFlags.Ephemeral,
  });
}

/** Só para os testes: limpa o estado em memória. */
export function _reiniciarEstado(): void {
  ocupados.clear();
  ultimo.clear();
  emCurso = 0;
}
