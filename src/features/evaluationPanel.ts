import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
  type ButtonInteraction, type ChatInputCommandInteraction, type ModalSubmitInteraction, type StringSelectMenuInteraction,
} from 'discord.js';
import { baseEmbed, type AppContext } from '../context.js';
import type { Db } from '../db.js';
import { formatReais } from '../integrations/localRares.js';
import { fuzzySearch, normalize } from '../lib/fuzzy.js';
import { clip } from '../lib/format.js';
import { limparTexto } from '../lib/text.js';
import { MAX_ITENS_AVALIAR, publicarResultado, type Avaliacao } from './evaluation.js';
import { encontrarPreco, listarPrecos, type Preco } from './prices.js';

/**
 * Painel da avaliação: /avaliar ou 🔍 procura um item da tabela de preços → clica nele → escolhe a quantidade
 * → repete para mais itens → ✅ calcula e publica. A lista fica guardada (avaliar_rascunho) até ser calculada.
 */

type PrecoComId = Preco & { rid: number };
interface ItemRascunho { item_key: string; quantidade: number; item: string | null; valor: number | null }

const MAX_QTD = 9999;

function rascunho(db: Db, userId: string): ItemRascunho[] {
  return db.prepare(`
    SELECT r.item_key, r.quantidade, p.item, p.valor FROM avaliar_rascunho r
    LEFT JOIN precos p ON p.item_key = r.item_key AND p.removido = 0
    WHERE r.user_id = ? ORDER BY r.adicionado_em
  `).all(userId) as unknown as ItemRascunho[];
}

function precoPorId(db: Db, rid: number): PrecoComId | undefined {
  return db.prepare('SELECT rowid AS rid, * FROM precos WHERE rowid = ? AND removido = 0').get(rid) as PrecoComId | undefined;
}

/** Soma ao que já estava na lista. Devolve false se a lista já tem o máximo de itens diferentes. */
export function adicionarAoRascunho(db: Db, userId: string, itemKey: string, quantidade: number, now = Date.now()): boolean {
  const existe = db.prepare('SELECT 1 FROM avaliar_rascunho WHERE user_id = ? AND item_key = ?').get(userId, itemKey);
  const total = (db.prepare('SELECT COUNT(*) AS n FROM avaliar_rascunho WHERE user_id = ?').get(userId) as { n: number }).n;
  if (!existe && total >= MAX_ITENS_AVALIAR) return false;
  db.prepare(`
    INSERT INTO avaliar_rascunho (user_id, item_key, quantidade, adicionado_em) VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, item_key) DO UPDATE SET quantidade = MIN(quantidade + excluded.quantidade, ${MAX_QTD})
  `).run(userId, itemKey, quantidade, now);
  return true;
}

/** Resultado a partir da lista do painel (os mesmos campos do /avaliar com texto). */
export function avaliarRascunho(db: Db, userId: string): Avaliacao {
  const itens = rascunho(db, userId);
  const reconhecidos = itens.filter((i) => i.item !== null && i.valor !== null).map((i) => ({
    item: i.item!, quantidade: i.quantidade, unitario: i.valor!, subtotal: Math.round(i.valor! * i.quantidade * 100) / 100,
  }));
  // Um item retirado da tabela depois de ter sido escolhido fica como não encontrado.
  const naoEncontrados = itens.filter((i) => i.item === null).map((i) => i.item_key);
  const total = Math.round(reconhecidos.reduce((s, r) => s + r.subtotal, 0) * 100) / 100;
  return { reconhecidos, naoEncontrados, total, sugerirManual: itens.length > 0 && naoEncontrados.length / itens.length > 0.3 };
}

/** Letras da lista de raros. O Discord só aceita 25 opções por menu, por isso as letras raras vão juntas. */
const GRUPOS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'KWXYZ', '#'];
const POR_PAGINA = 25;

export function grupoDe(nome: string): string {
  const c = normalize(nome).charAt(0).toUpperCase();
  if (!/^[A-Z]$/.test(c)) return '#';
  return 'KWXYZ'.includes(c) ? 'KWXYZ' : c;
}

function rotuloGrupo(g: string): string {
  return g === '#' ? 'Números e símbolos' : g === 'KWXYZ' ? 'Letras K, W, X, Y, Z' : `Letra ${g}`;
}

function rarosPorGrupo(db: Db): Map<string, PrecoComId[]> {
  const todos = db.prepare('SELECT rowid AS rid, * FROM precos WHERE removido = 0 ORDER BY item COLLATE NOCASE').all() as unknown as PrecoComId[];
  const grupos = new Map<string, PrecoComId[]>(GRUPOS.map((g) => [g, []]));
  for (const p of todos) grupos.get(grupoDe(p.item))!.push(p);
  return grupos;
}

interface Navegar { grupo: string; pagina: number }

interface Estado {
  aviso?: string;
  /** Lista de raros aberta numa letra e página. */
  navegar?: Navegar;
  /** Resultados da última procura, para clicar num. */
  resultados?: PrecoComId[];
  /** Item escolhido, à espera da quantidade. */
  escolhido?: PrecoComId;
}

export function painelAvaliacao(ctx: Pick<AppContext, 'db' | 'settings'>, userId: string, estado: Estado = {}) {
  const itens = rascunho(ctx.db, userId);
  const validos = itens.filter((i) => i.valor !== null);
  const total = Math.round(validos.reduce((s, i) => s + i.valor! * i.quantidade, 0) * 100) / 100;
  const linhas = itens.map((i) => i.item === null
    ? `~~${i.quantidade}× ${clip(i.item_key, 50)}~~ (saiu da tabela)`
    : `${i.quantidade}× **${clip(i.item, 50)}** — ${formatReais(Math.round(i.valor! * i.quantidade * 100) / 100)}`);
  const grupos = estado.navegar ? rarosPorGrupo(ctx.db) : null;
  const nav = estado.navegar && grupos ? (() => {
    const lista = grupos.get(estado.navegar!.grupo) ?? [];
    const paginas = Math.max(1, Math.ceil(lista.length / POR_PAGINA));
    const pagina = Math.min(Math.max(0, estado.navegar!.pagina), paginas - 1);
    return { grupo: estado.navegar!.grupo, pagina, paginas, itens: lista.slice(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA) };
  })() : null;
  const passos = estado.escolhido
    ? `**Quantos ${clip(estado.escolhido.item, 60)} você tem?** Clique no botão abaixo e digite a quantidade.`
    : nav
      ? `**Clique no raro** na lista abaixo (${rotuloGrupo(nav.grupo).toLowerCase()}, página ${nav.pagina + 1} de ${nav.paginas}). Troque a letra no primeiro menu, ou use **🔍 Procurar pelo nome**.`
      : estado.resultados
      ? '**Clique no item** no menu abaixo.'
      : itens.length
        ? 'Para o próximo raro use **/avaliar** de novo (ou **➕ Adicionar outro raro**). Quando terminar, clique em **✅ Calcular**.'
        : 'Use **/avaliar** e escolha o raro na lista, ou clique em **➕ Adicionar outro raro**.';
  const embed = baseEmbed(ctx)
    .setTitle('🧮 Monte sua avaliação')
    .setDescription(clip([estado.aviso, passos, '', ...(linhas.length ? linhas : ['_Nenhum item ainda._'])].filter((l) => l !== undefined).join('\n'), 4096));
  if (itens.length) embed.addFields({ name: 'Total parcial', value: `\`${formatReais(total)}\` · ${itens.length}/${MAX_ITENS_AVALIAR} itens`, inline: false });

  const rows: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] = [];
  rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`avaliar:buscar:${userId}`).setLabel('Adicionar outro raro').setEmoji('➕').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`avaliar:calcular:${userId}`).setLabel('Calcular').setEmoji('✅').setStyle(ButtonStyle.Success).setDisabled(validos.length === 0),
    new ButtonBuilder().setCustomId(`avaliar:limpar:${userId}`).setLabel('Limpar').setEmoji('🗑️').setStyle(ButtonStyle.Secondary).setDisabled(itens.length === 0),
  ));
  if (estado.escolhido) {
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`avaliar:qtdbtn:${userId}:${estado.escolhido.rid}`)
        .setLabel(clip(`Digitar quantidade de ${estado.escolhido.item}`, 80)).setEmoji('✏️').setStyle(ButtonStyle.Primary),
    ));
  } else if (nav && grupos) {
    rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder().setCustomId(`avaliar:letra:${userId}`).setPlaceholder('🔤 Escolha a letra')
        .addOptions(GRUPOS.filter((g) => grupos.get(g)!.length).map((g) => ({
          label: rotuloGrupo(g), value: g, description: `${grupos.get(g)!.length} raros`, default: g === nav.grupo,
        }))),
    ));
    if (nav.itens.length) {
      rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId(`avaliar:escolher:${userId}:${nav.grupo}:${nav.pagina}`).setPlaceholder('💎 Clique no raro')
          .addOptions(nav.itens.map((p) => ({ label: clip(p.item, 100), value: String(p.rid), description: formatReais(p.valor) }))),
      ));
    }
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`avaliar:pag:${userId}:${nav.grupo}:${nav.pagina - 1}`).setLabel('◀ Anterior').setStyle(ButtonStyle.Secondary).setDisabled(nav.pagina === 0),
      new ButtonBuilder().setCustomId(`avaliar:pag:${userId}:${nav.grupo}:${nav.pagina + 1}`).setLabel('Próxima ▶').setStyle(ButtonStyle.Secondary).setDisabled(nav.pagina >= nav.paginas - 1),
      new ButtonBuilder().setCustomId(`avaliar:procurar:${userId}`).setLabel('Procurar pelo nome').setEmoji('🔍').setStyle(ButtonStyle.Secondary),
    ));
  } else if (estado.resultados?.length) {
    rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder().setCustomId(`avaliar:escolher:${userId}`).setPlaceholder('💡 Clique no item')
        .addOptions(estado.resultados.slice(0, 25).map((p) => ({ label: clip(p.item, 100), value: String(p.rid), description: formatReais(p.valor) }))),
    ));
  }
  if (itens.length) {
    rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder().setCustomId(`avaliar:remover:${userId}`).setPlaceholder('Remover um item da lista')
        .addOptions(itens.slice(-25).map((i) => ({ label: clip(`${i.quantidade}× ${i.item ?? i.item_key}`, 100), value: clip(i.item_key, 100) }))),
    ));
  }
  return { embeds: [embed], components: rows, allowedMentions: { parse: [] as [] } };
}

/** Caixa para digitar a quantidade de um raro (já vem com 1). */
export function modalQuantidade(userId: string, p: { rid: number; item: string }, voltar?: Navegar): ModalBuilder {
  const volta = voltar ? `:${voltar.grupo}:${voltar.pagina}` : '';
  return new ModalBuilder().setCustomId(`avaliar:qtdmodal:${userId}:${p.rid}${volta}`).setTitle(clip(`Quantidade: ${p.item}`, 45)).addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId('quantidade').setLabel(`Quantos ${clip(p.item, 30)} você tem?`).setStyle(TextInputStyle.Short)
        .setValue('1').setPlaceholder(`1 a ${MAX_QTD}`).setRequired(true).setMaxLength(4),
    ),
  );
}

function dono(interaction: { customId: string; user: { id: string } }): boolean {
  return interaction.customId.split(':')[2] === interaction.user.id;
}

const DE_OUTRO = 'Este painel é de outra pessoa. Use /avaliar para montar a sua.';

export async function handlePanelButton(ctx: AppContext, interaction: ButtonInteraction<'cached'>): Promise<void> {
  if (!dono(interaction)) {
    await interaction.reply({ content: DE_OUTRO, flags: MessageFlags.Ephemeral });
    return;
  }
  const acao = interaction.customId.split(':')[1];
  const uid = interaction.user.id;
  if (acao === 'buscar') {
    // Abre a lista de raros (letra A); a procura pelo nome fica num botão ao lado.
    await interaction.update(painelAvaliacao(ctx, uid, { navegar: { grupo: 'A', pagina: 0 } }));
    return;
  }
  if (acao === 'pag') {
    const [, , , grupo, pagina] = interaction.customId.split(':');
    await interaction.update(painelAvaliacao(ctx, uid, { navegar: { grupo: grupo!, pagina: Number(pagina) || 0 } }));
    return;
  }
  if (acao === 'procurar') {
    await interaction.showModal(new ModalBuilder().setCustomId(`avaliar:busca:${uid}`).setTitle('Procurar item').addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId('nome').setLabel('Nome do item (ou parte dele)').setStyle(TextInputStyle.Short)
          .setPlaceholder('Ex.: trono, serpente, ventilador').setRequired(true).setMaxLength(80),
      ),
    ));
    return;
  }
  if (acao === 'qtdbtn') {
    const p = precoPorId(ctx.db, Number(interaction.customId.split(':')[3]));
    if (!p) {
      await interaction.update(painelAvaliacao(ctx, uid, { aviso: '⚠️ Esse item saiu da tabela. Procure outro.' }));
      return;
    }
    await interaction.showModal(modalQuantidade(uid, p));
    return;
  }
  if (acao === 'limpar') {
    ctx.db.prepare('DELETE FROM avaliar_rascunho WHERE user_id = ?').run(uid);
    await interaction.update(painelAvaliacao(ctx, uid, { aviso: '🗑️ Lista limpa.' }));
    return;
  }
  if (acao === 'calcular') {
    const r = avaliarRascunho(ctx.db, uid);
    if (r.reconhecidos.length === 0) {
      await interaction.update(painelAvaliacao(ctx, uid, { aviso: '⚠️ Adicione pelo menos um item antes de calcular.' }));
      return;
    }
    // O resultado vai para o canal; o painel (só seu) fica fechado.
    await interaction.update({ embeds: [baseEmbed(ctx).setTitle('✅ Avaliação publicada no canal').setDescription('Use /avaliar para montar outra.')], components: [] });
    await interaction.followUp(publicarResultado(ctx, interaction.member, r));
    ctx.db.prepare('DELETE FROM avaliar_rascunho WHERE user_id = ?').run(uid);
  }
}

export async function handlePanelSelect(ctx: AppContext, interaction: StringSelectMenuInteraction<'cached'>): Promise<void> {
  if (!dono(interaction)) {
    await interaction.reply({ content: DE_OUTRO, flags: MessageFlags.Ephemeral });
    return;
  }
  const [, acao, uid, extra, pagina] = interaction.customId.split(':');
  const valor = interaction.values[0]!;
  if (acao === 'letra') {
    await interaction.update(painelAvaliacao(ctx, uid!, { navegar: { grupo: valor, pagina: 0 } }));
    return;
  }
  if (acao === 'escolher') {
    const p = precoPorId(ctx.db, Number(valor));
    const voltar = extra ? { grupo: extra, pagina: Number(pagina) || 0 } : undefined;
    if (!p) {
      await interaction.update(painelAvaliacao(ctx, uid!, { aviso: '⚠️ Esse item saiu da tabela. Procure outro.', navegar: voltar }));
      return;
    }
    await interaction.showModal(modalQuantidade(uid!, p, voltar));
    return;
  }
  if (acao === 'qtd') {
    const p = precoPorId(ctx.db, Number(extra));
    if (!p) {
      await interaction.update(painelAvaliacao(ctx, uid!, { aviso: '⚠️ Esse item saiu da tabela. Procure outro.' }));
      return;
    }
    if (valor === 'outra') {
      await interaction.showModal(modalQuantidade(uid!, p));
      return;
    }
    await adicionar(ctx, interaction, p, Number(valor));
    return;
  }
  if (acao === 'remover') {
    ctx.db.prepare('DELETE FROM avaliar_rascunho WHERE user_id = ? AND item_key = ?').run(uid!, valor);
    await interaction.update(painelAvaliacao(ctx, uid!, { aviso: '➖ Item removido.' }));
  }
}

/** Mostra o painel: no lugar do painel antigo, ou numa resposta nova (só sua) quando a caixa veio do /avaliar. */
async function mostrar(ctx: AppContext, interaction: StringSelectMenuInteraction<'cached'> | ModalSubmitInteraction<'cached'>, estado: Estado) {
  const uid = interaction.user.id;
  if (interaction.isModalSubmit() && !interaction.isFromMessage()) {
    await interaction.reply({ ...painelAvaliacao(ctx, uid, estado), flags: MessageFlags.Ephemeral });
  } else if (interaction.isModalSubmit()) {
    await interaction.deferUpdate();
    await interaction.editReply(painelAvaliacao(ctx, uid, estado));
  } else {
    await interaction.update(painelAvaliacao(ctx, uid, estado));
  }
}

async function adicionar(ctx: AppContext, interaction: StringSelectMenuInteraction<'cached'> | ModalSubmitInteraction<'cached'>, p: PrecoComId, quantidade: number, navegar?: Navegar) {
  const ok = adicionarAoRascunho(ctx.db, interaction.user.id, p.item_key, quantidade);
  const aviso = ok ? `✅ Adicionado: ${quantidade}× **${clip(p.item, 60)}**` : `⚠️ A lista já tem ${MAX_ITENS_AVALIAR} itens diferentes. Calcule ou remova algum.`;
  await mostrar(ctx, interaction, { aviso, navegar });
}

export async function handlePanelModal(ctx: AppContext, interaction: ModalSubmitInteraction<'cached'>): Promise<void> {
  if (!dono(interaction)) {
    await interaction.reply({ content: DE_OUTRO, flags: MessageFlags.Ephemeral });
    return;
  }
  const [, acao, uid, extra, grupo, pagina] = interaction.customId.split(':');
  const voltar = grupo ? { grupo, pagina: Number(pagina) || 0 } : undefined;
  if (acao === 'busca') {
    const texto = limparTexto(interaction.fields.getTextInputValue('nome'), 80);
    const lista = listarPrecos(ctx.db).map((p) => ({ id: p.item_key, name: p.item, aliases: p.codigo ? [p.codigo] : [] }));
    const achados = texto ? fuzzySearch(texto, lista, 25) : [];
    const porChave = ctx.db.prepare('SELECT rowid AS rid, * FROM precos WHERE item_key = ?');
    const resultados = achados.map((m) => porChave.get(m.item.id) as unknown as PrecoComId);
    await interaction.deferUpdate();
    await interaction.editReply(painelAvaliacao(ctx, uid!, resultados.length
      ? { resultados, aviso: `🔍 ${resultados.length === 25 ? 'Pelo menos 25' : resultados.length} ${resultados.length === 1 ? 'resultado' : 'resultados'} para "${texto}".` }
      : { aviso: `❓ Nada encontrado para "${texto}". Tente outra parte do nome.` }));
    return;
  }
  if (acao === 'qtdmodal') {
    const quantidade = Number(interaction.fields.getTextInputValue('quantidade').trim());
    const p = precoPorId(ctx.db, Number(extra));
    if (!p) {
      await mostrar(ctx, interaction, { aviso: '⚠️ Esse item saiu da tabela. Procure outro.', navegar: voltar });
      return;
    }
    if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > MAX_QTD) {
      await mostrar(ctx, interaction, { escolhido: p, aviso: `⚠️ Quantidade inválida: digite um número inteiro de 1 a ${MAX_QTD}.` });
      return;
    }
    await adicionar(ctx, interaction, p, quantidade, voltar);
  }
}

// ---------------------------------------------------------------- /avaliar

/** /avaliar raro:<raro da lista> [quantidade] → (sem quantidade, abre a caixa para digitar) → o raro entra na lista da avaliação. */
export async function handleEvaluateCommand(ctx: AppContext, interaction: ChatInputCommandInteraction<'cached'>): Promise<void> {
  const texto = limparTexto(interaction.options.getString('raro', true), 200);
  const p = texto && texto.length <= 80 ? encontrarPreco(ctx.db, texto) : undefined;
  if (!p) {
    await interaction.reply({
      content: `Não encontrei "${clip(texto, 40)}" na tabela de preços. Escreva parte do nome e **escolha na lista** que aparece.`,
      flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] },
    });
    return;
  }
  const rid = (ctx.db.prepare('SELECT rowid AS rid FROM precos WHERE item_key = ?').get(p.item_key) as { rid: number }).rid;
  const quantidade = interaction.options.getInteger('quantidade');
  // Quantidade já preenchida no comando: entra direto na lista. Vazia: abre a caixa para digitar.
  if (quantidade === null) {
    await interaction.showModal(modalQuantidade(interaction.user.id, { rid, item: p.item }));
    return;
  }
  const ok = adicionarAoRascunho(ctx.db, interaction.user.id, p.item_key, quantidade);
  const aviso = ok ? `✅ Adicionado: ${quantidade}× **${clip(p.item, 60)}**` : `⚠️ A lista já tem ${MAX_ITENS_AVALIAR} itens diferentes. Calcule ou remova algum.`;
  await interaction.reply({ ...painelAvaliacao(ctx, interaction.user.id, { aviso }), flags: MessageFlags.Ephemeral });
}
