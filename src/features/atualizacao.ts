import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { baseEmbed, getTextChannel, isStaff, type AppContext } from '../context.js';
import { errorMessage } from '../lib/format.js';

/** Os dois scripts do Tampermonkey: o link raw abre direto o "Instalar / Atualizar" do Tampermonkey. */
export const LINKS_SCRIPTS = {
  script: 'https://raw.githubusercontent.com/2k9j7y6j2p-source/copiador-de-quarto/main/copiador-de-quarto.user.js',
  ajudante: 'https://raw.githubusercontent.com/2k9j7y6j2p-source/copiador-de-quarto/main/chat-vinipetter.user.js',
};

export async function versaoDe(url: string, buscar: typeof fetch = fetch): Promise<string | null> {
  try {
    const r = await buscar(url, { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) return null;
    const m = /^\/\/\s*@version\s+(\S+)/m.exec((await r.text()).slice(0, 4000));
    return m ? m[1]! : null;
  } catch { return null; }
}

export function mensagemAtualizacao(ctx: Pick<AppContext, 'settings'>, versoes: { script: string | null; ajudante: string | null }, texto: string | null) {
  const embed = baseEmbed(ctx)
    .setTitle('🔄 Atualização do čøbřǎ ťööłs')
    .setDescription([
      texto ? `${texto}\n` : 'Tem versão nova! Atualize para ficar com tudo funcionando.\n',
      '**Como atualizar:** clique nos botões abaixo, o Tampermonkey abre sozinho; clique em **Atualizar** (ou **Instalar**) e depois dê **F5** no hotel.',
    ].join('\n'))
    .addFields(
      { name: '👑 čøbřǎ ťööłs', value: versoes.script ? `versão **${versoes.script}**` : 'versão mais nova', inline: true },
      { name: '💬 Ajudante do chat', value: versoes.ajudante ? `versão **${versoes.ajudante}**` : 'versão mais nova', inline: true },
    );
  const botoes = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Atualizar o čøbřǎ ťööłs').setEmoji('👑').setURL(LINKS_SCRIPTS.script),
    new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Atualizar o ajudante do chat').setEmoji('💬').setURL(LINKS_SCRIPTS.ajudante),
  );
  return { embeds: [embed], components: [botoes], allowedMentions: { parse: [] as never[] } };
}

/** Manda o aviso no canal de atualizações (usado pelo /atualizacao e pelo botão do painel). */
export async function enviarAtualizacao(ctx: AppContext, texto: string | null): Promise<{ ok: true; url: string; canal: string } | { ok: false; erro: string }> {
  const canalId = ctx.settings.get('updates_channel_id');
  const canal = canalId ? await getTextChannel(ctx, canalId) : null;
  if (!canal) return { ok: false, erro: 'escolha o Canal de atualizações (aba Chat čøbřǎ ťööłs) e guarde primeiro.' };
  const [script, ajudante] = await Promise.all([versaoDe(LINKS_SCRIPTS.script), versaoDe(LINKS_SCRIPTS.ajudante)]);
  try {
    const msg = await canal.send(mensagemAtualizacao(ctx, { script, ajudante }, texto));
    return { ok: true, url: msg.url, canal: `${canal}` };
  } catch (err) {
    return { ok: false, erro: `${errorMessage(err)}. O bot precisa poder ver e escrever no canal.` };
  }
}

/** /atualizacao [mensagem] — a staff posta no canal de atualizações os links para atualizar os scripts. */
export async function handleAtualizacao(ctx: AppContext, interaction: ChatInputCommandInteraction<'cached'>): Promise<void> {
  if (!isStaff(interaction.member, ctx.settings.ids('staff_role_ids'))) {
    await interaction.reply({ content: 'Só a staff pode usar este comando.', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const r = await enviarAtualizacao(ctx, interaction.options.getString('mensagem')?.trim() || null);
  await interaction.editReply(r.ok ? `✅ Links de atualização enviados em ${r.canal}: ${r.url}` : `Não mandei: ${r.erro}`);
}
