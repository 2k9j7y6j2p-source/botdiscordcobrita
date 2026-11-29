import {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, MessageFlags, StringSelectMenuBuilder, escapeMarkdown,
  type AutocompleteInteraction, type BaseMessageOptions, type ChatInputCommandInteraction, type StringSelectMenuInteraction,
} from 'discord.js';
import { baseEmbed, type AppContext } from '../context.js';
import { fuzzySearch, normalize } from '../lib/fuzzy.js';
import { clip } from '../lib/format.js';
import { SiteApiError, type Rare } from '../integrations/site.js';
import { comPrecoAtual } from './prices.js';

export function renderRare(ctx: Pick<AppContext, 'settings'>, rare: Rare): BaseMessageOptions {
  const embed = baseEmbed(ctx).setTitle(clip(`💎 ${rare.name}`, 256));
  if (rare.url) {
    embed.setURL(rare.url);
    // Como no bot antigo: o rodapé diz de onde vem o valor, com a data da consulta.
    const source = new URL(rare.url);
    embed.setFooter({ text: `Fonte: ${source.host}${source.pathname}` }).setTimestamp(new Date());
  }
  // A foto do raro aparece grande e já aberta na mensagem, não como miniatura no canto.
  let files: AttachmentBuilder[] = [];
  if (rare.image_file) {
    const name = `raro${rare.image_file.slice(rare.image_file.lastIndexOf('.'))}`;
    files = [new AttachmentBuilder(rare.image_file, { name })];
    embed.setImage(`attachment://${name}`);
  } else if (rare.image_url) {
    embed.setImage(rare.image_url);
  }
  if (rare.description) embed.setDescription(clip(rare.description, 4096));
  const fields: [string, string | undefined, boolean][] = [
    ['Valor', rare.average_price, true],
    ['Categoria', rare.category, true],
    ['Lotes LTD', rare.lots, true],
    ...Object.entries(rare.extra).map(([k, v]): [string, string, boolean] => [k, String(v), false]),
  ];
  const filled = fields.filter(([name, value]) => name.trim() && value?.trim());
  for (const [name, value, code] of filled.slice(0, 25)) {
    const shown = code ? `\`${value!.replace(/`/g, "'")}\`` : value!;
    embed.addFields({ name: clip(name, 256), value: clip(shown, 1024), inline: true });
  }
  const buttons: ButtonBuilder[] = [];
  // Um só botão, para levar as pessoas ao site do Império.
  if (rare.url) buttons.push(new ButtonBuilder().setLabel('Ver no site').setStyle(ButtonStyle.Link).setURL(rare.url));
  const components = buttons.length ? [new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons)] : [];
  return { embeds: [embed], components, files, allowedMentions: { parse: [] } };
}

/** Com as novas ferramentas ligadas, o valor vem da tabela de preços (a mesma do /preco). */
async function buscar(ctx: AppContext, id: string): Promise<Rare> {
  const rare = await ctx.rares!.getRare(id);
  return ctx.env.NOVAS_FERRAMENTAS ? comPrecoAtual(ctx.db, rare) : rare;
}

const SITE_DOWN = 'Não foi possível consultar o site neste momento. Tenta novamente daqui a pouco.';

export async function handleRareSearch(ctx: AppContext, interaction: ChatInputCommandInteraction<'cached'>): Promise<void> {
  if (!ctx.rares || !ctx.catalog) {
    await interaction.reply({ content: 'O catálogo de raros ainda não está configurado.', flags: MessageFlags.Ephemeral });
    return;
  }
  const query = interaction.options.getString('nome', true);
  await interaction.deferReply();
  try {
    const matches = fuzzySearch(query, await ctx.catalog.all());
    const shown = escapeMarkdown(clip(query, 80));
    if (matches.length === 0) {
      await interaction.editReply({ content: `Não encontrei nenhum raro semelhante a "${shown}".`, allowedMentions: { parse: [] } });
      return;
    }
    const exact = matches.filter((m) => normalize(m.item.name) === normalize(query));
    const single = exact.length === 1 ? exact[0] : matches.length === 1 ? matches[0] : undefined;
    if (single) {
      await interaction.editReply(renderRare(ctx, await buscar(ctx, single.item.id)));
      return;
    }
    // Como no bot antigo: mostra logo o mais parecido e deixa escolher outro no menu.
    const best = exact[0] ?? matches[0]!;
    const card = renderRare(ctx, await buscar(ctx, best.item.id));
    const noun = matches.length === 25 ? 'pelo menos 25 raros' : `${matches.length} raros`;
    await interaction.editReply({
      ...card,
      content: `🔍 Encontrei ${noun} semelhantes para "**${shown}**". Mostrando o mais relevante. Caso queira outro, escolha uma opção abaixo:`,
      allowedMentions: { parse: [] },
      components: [...(card.components ?? []), new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`raresearch:${interaction.user.id}`)
          .setPlaceholder('💡 Escolha uma opção da lista...')
          .addOptions(matches.map((m) => ({ label: clip(m.item.name, 100), value: m.item.id.slice(0, 100) }))),
      )],
    });
  } catch (err) {
    await ctx.audit.error('site-search', 'Falha ao consultar raros no site', err);
    await interaction.editReply({ content: SITE_DOWN });
  }
}

export async function handleRareSelect(ctx: AppContext, interaction: StringSelectMenuInteraction<'cached'>): Promise<void> {
  const ownerId = interaction.customId.split(':')[1];
  if (interaction.user.id !== ownerId) {
    await interaction.reply({ content: 'Este menu pertence a outra pesquisa. Usa /procurar-raro para fazeres a tua.', flags: MessageFlags.Ephemeral });
    return;
  }
  if (!ctx.rares) return;
  await interaction.deferUpdate();
  try {
    const rare = await buscar(ctx, interaction.values[0]!);
    const card = renderRare(ctx, rare);
    // O menu fica na mensagem para se poder trocar outra vez.
    const menu = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(StringSelectMenuBuilder.from(interaction.component));
    await interaction.editReply({ ...card, content: '', components: [...(card.components ?? []), menu], attachments: [] });
  } catch (err) {
    const gone = err instanceof SiteApiError && err.status === 404;
    if (!gone) await ctx.audit.error('site-search', 'Falha ao consultar raros no site', err);
    await interaction.followUp({ content: gone ? 'Este raro já não está disponível no site.' : SITE_DOWN, flags: MessageFlags.Ephemeral });
  }
}

export async function handleRareAutocomplete(ctx: AppContext, interaction: AutocompleteInteraction<'cached'>): Promise<void> {
  const typed = interaction.options.getFocused();
  let items = ctx.catalog?.cached() ?? [];
  // Logo depois de o bot arrancar o catálogo pode estar vazio; uma resposta vazia fica em cache
  // no Discord para aquele texto, por isso espera um pouco (o limite do Discord é 3 segundos).
  if (items.length === 0 && ctx.catalog) {
    items = await Promise.race([
      ctx.catalog.all().catch(() => []),
      new Promise<[]>((r) => setTimeout(() => r([]), 2_000).unref()),
    ]);
  }
  const matches = typed ? fuzzySearch(typed, items, 25) : [];
  await interaction.respond(matches.map((m) => {
    const name = clip(m.item.name, 100);
    return { name, value: name };
  }));
}
