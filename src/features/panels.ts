import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, type BaseMessageOptions,
} from 'discord.js';
import { getMeta, setMeta } from '../db.js';
import { baseEmbed, getTextChannel, type AppContext } from '../context.js';
import { clip, discordCode, safeUrl } from '../lib/format.js';
import { autoVerificationAvailable } from './autoVerification.js';

const UNKNOWN_MESSAGE = 10008;

function verificationPanel(ctx: AppContext): BaseMessageOptions {
  const auto = autoVerificationAvailable(ctx);
  const manual = ctx.settings.get('verification_instructions');
  // Com a verificação automática ligada, o print continua disponível como alternativa.
  const description = auto
    ? `${ctx.settings.get('verification_auto_instructions')}\n\n**Verificação por print (alternativa)**\n${manual}`
    : manual;
  const embed = baseEmbed(ctx)
    .setTitle(clip(ctx.settings.get('verification_title'), 256))
    .setDescription(clip(description, 4096));
  const image = safeUrl(ctx.settings.get('verification_example_image_url'));
  if (image) embed.setImage(image);
  const row = new ActionRowBuilder<ButtonBuilder>();
  if (auto) row.addComponents(new ButtonBuilder().setCustomId('vauto:start').setLabel('Iniciar verificação automática').setEmoji('⚡').setStyle(ButtonStyle.Success));
  row.addComponents(new ButtonBuilder().setCustomId('verify:start')
    .setLabel(auto ? 'Verificar por print' : 'Iniciar verificação').setEmoji('✅').setStyle(auto ? ButtonStyle.Secondary : ButtonStyle.Success));
  const components = [row];
  return { embeds: [embed], components, allowedMentions: { parse: [] } };
}

export function ticketPanel(ctx: Pick<AppContext, 'settings'>): BaseMessageOptions {
  const embed = baseEmbed(ctx)
    .setTitle(clip(ctx.settings.get('tickets_title'), 256))
    .setDescription(clip(ctx.settings.get('tickets_description'), 4096));
  const image = safeUrl(ctx.settings.get('tickets_image_url'));
  if (image) embed.setImage(image);
  return {
    embeds: [embed],
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId('ticket:open').setLabel('Abrir Ticket').setEmoji('🎫').setStyle(ButtonStyle.Primary),
    )],
    allowedMentions: { parse: [] },
  };
}

interface PanelState {
  channelId: string;
  messageId: string;
}

/** Mantém uma só mensagem fixa por painel: edita-a, ou volta a criá-la se tiver sido apagada ou mudar de canal. */
export async function syncPanel(ctx: AppContext, name: string, channelId: string, payload: BaseMessageOptions): Promise<void> {
  const metaKey = `panel:${name}`;
  const raw = getMeta(ctx.db, metaKey);
  const state = raw ? (JSON.parse(raw) as PanelState) : null;

  if (state && state.channelId !== channelId) {
    const old = await getTextChannel(ctx, state.channelId);
    await old?.messages.delete(state.messageId).catch(() => undefined);
  }
  if (!channelId) {
    if (state) setMeta(ctx.db, metaKey, '');
    return;
  }
  const channel = await getTextChannel(ctx, channelId);
  if (!channel) return;

  if (state && state.channelId === channelId) {
    try {
      await channel.messages.edit(state.messageId, payload);
      return;
    } catch (err) {
      if (discordCode(err) !== UNKNOWN_MESSAGE) throw err;
    }
  }
  const message = await channel.send(payload);
  setMeta(ctx.db, metaKey, JSON.stringify({ channelId, messageId: message.id } satisfies PanelState));
  // Fixar é um extra: sem a permissão, a mensagem continua publicada.
  await message.pin().catch(() => undefined);
}

export async function syncPanels(ctx: AppContext): Promise<void> {
  const { settings } = ctx;
  const jobs: [string, string, BaseMessageOptions][] = [
    ['verification', settings.get('verification_channel_id'), verificationPanel(ctx)],
    ['tickets', settings.get('tickets_panel_channel_id'), ticketPanel(ctx)],
  ];
  for (const [name, channelId, payload] of jobs) {
    try {
      await syncPanel(ctx, name, channelId, payload);
    } catch (err) {
      await ctx.audit.error(`panel:${name}`, `Não foi possível publicar o painel "${name}"`, err);
    }
  }
}
