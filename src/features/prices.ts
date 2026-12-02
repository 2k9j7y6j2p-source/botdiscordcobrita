import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags,
  type AutocompleteInteraction, type ButtonInteraction, type ChatInputCommandInteraction,
} from 'discord.js';
import { readFileSync } from 'node:fs';
import { baseEmbed, ehStaff, type AppContext } from '../context.js';
import type { Db } from '../db.js';
import type { CatalogRare } from '../integrations/localRares.js';
import { formatReais } from '../integrations/localRares.js';
import type { Rare } from '../integrations/site.js';
import { fuzzySearch, normalize } from '../lib/fuzzy.js';
import { clip } from '../lib/format.js';
import { chaveItem, limparTexto, sparkline, textoVariacao, variacao } from '../lib/text.js';
import { quem } from './reputation.js';

export interface Preco {
  item_key: string;
  item: string;
  codigo: string | null;
  valor: number;
  valor_catalogo: number | null;
  atualizado_em: number;
  atualizado_por: string;
  removido: number;
}

export interface Historico {
  valor: number;
  data: number;
}

export const MAX_ITEM = 80;
const DIA = 24 * 60 * 60_000;

export function getPreco(db: Db, item: string): Preco | undefined {
  return db.prepare('SELECT * FROM precos WHERE item_key = ? AND removido = 0').get(chaveItem(item)) as Preco | undefined;
}

export function precoPorCodigo(db: Db, codigo: string): Preco | undefined {
  return db.prepare('SELECT * FROM precos WHERE codigo = ? AND removido = 0').get(codigo) as Preco | undefined;
}

export function listarPrecos(db: Db): Preco[] {
  return db.prepare('SELECT * FROM precos WHERE removido = 0 ORDER BY item COLLATE NOCASE').all() as unknown as Preco[];
}

/**
 * Procura um item escrito à mão: nome exato, depois código do jogo, depois o nome mais parecido,
 * mas só quando não há dúvida (um resultado muito melhor do que o segundo).
 */
export function encontrarPreco(db: Db, texto: string, todos?: readonly Preco[]): Preco | undefined {
  const exato = getPreco(db, texto);
  if (exato) return exato;
  const porCodigo = db.prepare('SELECT * FROM precos WHERE lower(codigo) = ? AND removido = 0').get(chaveItem(texto)) as Preco | undefined;
  if (porCodigo) return porCodigo;
  const lista = todos ?? listarPrecos(db);
  const matches = fuzzySearch(texto, lista.map((p) => ({ id: p.item_key, name: p.item, aliases: p.codigo ? [p.codigo] : [], p })), 2);
  const [melhor, segundo] = matches;
  if (!melhor) return undefined;
  if (normalize(melhor.item.name) === normalize(texto)) return melhor.item.p;
  if (melhor.score >= 0.88 && (!segundo || melhor.score - segundo.score >= 0.05)) return melhor.item.p;
  return undefined;
}

/** Raro que o Habblet vende mas que ainda não tem valor no catálogo do Império (catalogo/ltd-sem-valor.json). */
export interface RaroSemValor { codigo: string; nome: string }

let semValorCache: RaroSemValor[] | undefined;

/** Lê catalogo/ltd-sem-valor.json uma vez; sem o ficheiro, a lista fica vazia. */
export function rarosSemValor(caminho = 'catalogo/ltd-sem-valor.json'): RaroSemValor[] {
  if (semValorCache) return semValorCache;
  try {
    const raw = JSON.parse(readFileSync(caminho, 'utf8')) as { raros?: unknown };
    semValorCache = (Array.isArray(raw.raros) ? raw.raros : [])
      .filter((r): r is RaroSemValor => typeof r?.codigo === 'string' && typeof r?.nome === 'string');
  } catch {
    semValorCache = [];
  }
  return semValorCache;
}

/** O nome (ou o código) escrito no /preco definir é um destes raros? Só aceita o nome exato ou o código. */
export function encontrarSemValor(texto: string, lista: readonly RaroSemValor[] = rarosSemValor()): RaroSemValor | undefined {
  // O /preco limpa o markdown, por isso "totem_wht" pode chegar como "totemwht".
  const k = chaveItem(texto), semSimbolos = (s: string) => s.toLowerCase().replace(/[_*\s]/g, '');
  return lista.find((r) => chaveItem(r.nome) === k || semSimbolos(r.codigo) === semSimbolos(k));
}

/**
 * Muda o valor atual e acrescenta uma linha ao histórico, na mesma transação. Com `codigo`, o item
 * passa a ter o código do jogo (se ainda não tinha) e entra na leitura por print.
 */
export function definirPreco(db: Db, item: string, valor: number, por: string, now = Date.now(), codigo: string | null = null): { anterior: number | null } {
  const key = chaveItem(item);
  db.exec('BEGIN IMMEDIATE');
  try {
    const atual = db.prepare('SELECT valor, removido FROM precos WHERE item_key = ?').get(key) as { valor: number; removido: number } | undefined;
    db.prepare(`
      INSERT INTO precos (item_key, item, codigo, valor, atualizado_em, atualizado_por, removido) VALUES (?, ?, ?, ?, ?, ?, 0)
      ON CONFLICT(item_key) DO UPDATE SET valor = excluded.valor, atualizado_em = excluded.atualizado_em,
        atualizado_por = excluded.atualizado_por, removido = 0, codigo = COALESCE(precos.codigo, excluded.codigo)
    `).run(key, item.replace(/\s+/g, ' ').trim(), codigo, valor, now, por);
    const nome = (db.prepare('SELECT item FROM precos WHERE item_key = ?').get(key) as { item: string }).item;
    db.prepare('INSERT INTO preco_historico (item_key, item, valor, data) VALUES (?, ?, ?, ?)').run(key, nome, valor, now);
    db.exec('COMMIT');
    return { anterior: atual && !atual.removido ? atual.valor : null };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function removerPreco(db: Db, item: string): boolean {
  return db.prepare('UPDATE precos SET removido = 1 WHERE item_key = ? AND removido = 0').run(chaveItem(item)).changes === 1;
}

export function historico(db: Db, item: string, limite = 30): Historico[] {
  const rows = db.prepare('SELECT valor, data FROM preco_historico WHERE item_key = ? ORDER BY data DESC, id DESC LIMIT ?')
    .all(chaveItem(item), limite) as unknown as Historico[];
  return rows.reverse();
}

/** Valor de referência: o último registo com pelo menos 30 dias, ou o mais antigo que existir. */
export function valorReferencia(db: Db, item: string, now = Date.now()): Historico | undefined {
  const key = chaveItem(item);
  return (db.prepare('SELECT valor, data FROM preco_historico WHERE item_key = ? AND data <= ? ORDER BY data DESC, id DESC LIMIT 1')
    .get(key, now - 30 * DIA) as Historico | undefined)
    ?? (db.prepare('SELECT valor, data FROM preco_historico WHERE item_key = ? ORDER BY data ASC, id ASC LIMIT 1').get(key) as Historico | undefined);
}

/**
 * Leva para a tabela de preços os raros do catálogo (catalogo/raros.json).
 * - Raro novo: entra com o valor do catálogo.
 * - Valor do catálogo mudou desde a última leitura (por exemplo, `npm run valores -- atualizar`): o valor novo entra.
 * - Valor do catálogo igual: fica o que a staff definiu com /preco definir.
 */
export function sincronizarCatalogo(db: Db, raros: readonly CatalogRare[], now = Date.now()): { novos: number; atualizados: number } {
  let novos = 0;
  let atualizados = 0;
  const porCodigo = db.prepare('SELECT * FROM precos WHERE codigo = ?');
  const chaveOcupada = db.prepare('SELECT 1 FROM precos WHERE item_key = ?');
  const inserir = db.prepare(`
    INSERT INTO precos (item_key, item, codigo, valor, valor_catalogo, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?, ?, ?, 'catálogo')
  `);
  const atualizar = db.prepare(`UPDATE precos SET valor = ?, valor_catalogo = ?, atualizado_em = ?, atualizado_por = 'catálogo' WHERE codigo = ?`);
  const soCatalogo = db.prepare('UPDATE precos SET valor_catalogo = ? WHERE codigo = ?');
  const hist = db.prepare('INSERT INTO preco_historico (item_key, item, valor, data) VALUES (?, ?, ?, ?)');
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const r of raros) {
      const row = porCodigo.get(r.codigo) as Preco | undefined;
      if (!row) {
        // Nomes repetidos no catálogo (há três "Fita Adesiva") ficam com o código entre parênteses.
        let nome = r.nome.replace(/\s+/g, ' ').trim();
        if (chaveOcupada.get(chaveItem(nome))) nome = `${nome} (${r.codigo})`;
        const data = Date.parse(r.atualizado_em ?? r.adicionado_em ?? '') || now;
        inserir.run(chaveItem(nome), nome, r.codigo, r.preco, r.preco, data);
        hist.run(chaveItem(nome), nome, r.preco, data);
        novos++;
      } else if (row.valor_catalogo !== r.preco) {
        if (row.removido) {
          soCatalogo.run(r.preco, r.codigo);
          continue;
        }
        atualizar.run(r.preco, r.preco, now, r.codigo);
        hist.run(row.item_key, row.item, r.preco, now);
        atualizados++;
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { novos, atualizados };
}

/** O /procurar-raro mostra o valor da tabela de preços, que é a mesma do /preco. */
export function comPrecoAtual(db: Db, rare: Rare): Rare {
  const codigo = rare.aliases?.[0];
  const row = codigo ? precoPorCodigo(db, codigo) : undefined;
  if (!row) return rare;
  return {
    ...rare,
    average_price: formatReais(row.valor),
    extra: { ...rare.extra, 'Valor atualizado em': new Date(row.atualizado_em).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) },
  };
}

// ---------------------------------------------------------------- comandos

const NAO_STAFF = 'Só a staff pode usar este comando.';

async function erro(interaction: ChatInputCommandInteraction<'cached'> | ButtonInteraction<'cached'>, content: string): Promise<void> {
  await interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

function lerItem(interaction: ChatInputCommandInteraction<'cached'>): string | null {
  const item = limparTexto(interaction.options.getString('item', true), 200);
  return item && item.length <= MAX_ITEM ? item : null;
}

export async function handlePriceCommand(ctx: AppContext, interaction: ChatInputCommandInteraction<'cached'>): Promise<void> {
  const sub = interaction.options.getSubcommand();
  if ((sub === 'definir' || sub === 'remover') && !ehStaff(ctx, interaction.member)) return erro(interaction, NAO_STAFF);
  if (sub === 'lista') {
    const letra = interaction.options.getString('letra');
    if (letra !== null && !/^[\p{L}\d]$/u.test(normalize(letra))) return erro(interaction, 'Use uma única letra ou número, por exemplo `a`.');
    await interaction.reply(paginaLista(ctx, letra ? normalize(letra) : '', 0, interaction.user.id));
    return;
  }
  const item = lerItem(interaction);
  if (!item) return erro(interaction, `O nome do item precisa ter entre 1 e ${MAX_ITEM} caracteres.`);

  if (sub === 'ver') {
    const row = encontrarPreco(ctx.db, item);
    if (!row) return erro(interaction, `O item "${item}" não está na tabela de preços. Confira o nome em /preco lista.`);
    const hist = historico(ctx.db, row.item);
    const ref = valorReferencia(ctx.db, row.item) ?? { valor: row.valor, data: row.atualizado_em };
    const v = variacao(ref.valor, row.valor);
    const embed = baseEmbed(ctx)
      .setTitle(clip(`💎 ${row.item}`, 256))
      .addFields(
        { name: 'Valor atual', value: `\`${formatReais(row.valor)}\``, inline: true },
        { name: 'Atualizado em', value: `<t:${Math.floor(row.atualizado_em / 1000)}:d>`, inline: true },
        { name: `Variação desde <t:${Math.floor(ref.data / 1000)}:d>`, value: textoVariacao(v), inline: false },
        { name: `Histórico (${hist.length} ${hist.length === 1 ? 'registro' : 'registros'})`, value: `\`${sparkline(hist.map((h) => h.valor)) || '—'}\``, inline: false },
      );
    await interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
    return;
  }

  if (sub === 'definir') {
    const valor = interaction.options.getNumber('valor', true);
    if (!Number.isFinite(valor) || valor <= 0 || valor > 1_000_000_000) return erro(interaction, 'O valor precisa ser um número positivo.');
    // Um raro LTD do Habblet que ainda não tinha valor entra com o nome oficial e o código do jogo
    // (procurado pelo código, para não cair num raro de nome parecido).
    const semValor = encontrarSemValor(item);
    const existente = semValor ? precoPorCodigo(ctx.db, semValor.codigo) ?? getPreco(ctx.db, semValor.nome) : encontrarPreco(ctx.db, item);
    // Um nome parecido com um item que já existe atualiza esse item, em vez de criar um quase duplicado.
    const nome = existente?.item ?? semValor?.nome ?? item;
    const arredondado = Math.round(valor * 100) / 100;
    const { anterior } = definirPreco(ctx.db, nome, arredondado, interaction.user.id, Date.now(), semValor?.codigo ?? null);
    await ctx.audit.log('Preço atualizado', 'info', [
      ['Item', nome],
      ['Valor', `${anterior === null ? 'novo item' : formatReais(anterior)} → ${formatReais(arredondado)}`],
      ['Por', quem(ctx.db, interaction.user.id)],
    ]);
    await interaction.reply({
      content: `✅ **${nome}** agora vale **${formatReais(arredondado)}**${anterior === null ? ' (item novo na tabela)' : ` (antes: ${formatReais(anterior)})`}. O histórico foi atualizado.`,
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
    return;
  }

  if (sub === 'remover') {
    const row = getPreco(ctx.db, item);
    if (!row || !removerPreco(ctx.db, row.item)) return erro(interaction, `O item "${item}" não está na tabela. Para remover, use o nome exato (o autocompletar ajuda).`);
    await ctx.audit.log('Item removido da tabela de preços', 'warning', [['Item', row.item], ['Por', quem(ctx.db, interaction.user.id)]]);
    await interaction.reply({ content: `🗑️ **${row.item}** saiu da tabela de preços. O histórico continua guardado.`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  }
}

export async function handlePriceAutocomplete(ctx: AppContext, interaction: AutocompleteInteraction<'cached'>): Promise<void> {
  const typed = interaction.options.getFocused();
  const lista = listarPrecos(ctx.db);
  const opcoes = lista.map((p) => ({ id: p.item_key, name: p.item, aliases: p.codigo ? [p.codigo] : [] }));
  // No /preco definir aparecem também os raros LTD do Habblet que ainda não têm valor.
  if (interaction.options.getSubcommand(false) === 'definir') {
    const codigos = new Set(lista.map((p) => p.codigo));
    for (const r of rarosSemValor()) if (!codigos.has(r.codigo)) opcoes.unshift({ id: `semvalor:${r.codigo}`, name: r.nome, aliases: [r.codigo] });
  }
  const itens = typed
    ? fuzzySearch(typed, opcoes, 25).map((m) => m.item.name)
    : opcoes.slice(0, 25).map((p) => p.name);
  await interaction.respond(itens.map((name) => ({ name: clip(name, 100), value: clip(name, 100) })));
}

const POR_PAGINA = 20;

export function paginaLista(ctx: Pick<AppContext, 'db' | 'settings'>, letra: string, pagina: number, dono: string) {
  const todos = listarPrecos(ctx.db).filter((p) => !letra || normalize(p.item).startsWith(letra));
  const total = Math.max(1, Math.ceil(todos.length / POR_PAGINA));
  const atual = Math.min(Math.max(0, pagina), total - 1);
  const linhas = todos.slice(atual * POR_PAGINA, (atual + 1) * POR_PAGINA).map((p) => `**${clip(p.item, 60)}** — ${formatReais(p.valor)}`);
  const embed = baseEmbed(ctx)
    .setTitle(letra ? `📋 Tabela de preços — letra ${letra.toUpperCase()}` : '📋 Tabela de preços')
    .setDescription(linhas.length ? linhas.join('\n') : 'Nenhum item encontrado.')
    .setFooter({ text: `Página ${atual + 1} de ${total} · ${todos.length} ${todos.length === 1 ? 'item' : 'itens'}` });
  const id = (p: number) => `precolista:${dono}:${letra || '-'}:${p}`;
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(id(atual - 1)).setLabel('◀ Anterior').setStyle(ButtonStyle.Secondary).setDisabled(atual === 0),
    new ButtonBuilder().setCustomId(id(atual + 1)).setLabel('Próxima ▶').setStyle(ButtonStyle.Secondary).setDisabled(atual >= total - 1),
  );
  return { embeds: [embed], components: total > 1 ? [row] : [], allowedMentions: { parse: [] } };
}

export async function handlePriceListButton(ctx: AppContext, interaction: ButtonInteraction<'cached'>): Promise<void> {
  const [, dono, letra, pagina] = interaction.customId.split(':');
  if (interaction.user.id !== dono) return erro(interaction, 'Esta lista é de outra pessoa. Use /preco lista para abrir a sua.');
  await interaction.update(paginaLista(ctx, letra === '-' ? '' : letra ?? '', Number(pagina) || 0, dono!));
}
