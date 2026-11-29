import type { Client, Guild, GuildBasedChannel, GuildMember, GuildTextBasedChannel } from 'discord.js';
import { EmbedBuilder, PermissionFlagsBits, type HexColorString } from 'discord.js';
import type { AuditLog } from './audit.js';
import type { Db } from './db.js';
import type { Env } from './env.js';
import type { HabbletClient } from './integrations/habblet.js';
import type { RareProvider } from './integrations/localRares.js';
import type { RareCatalog, SiteApi } from './integrations/site.js';
import { safeUrl } from './lib/format.js';
import type { Settings } from './settings.js';

export interface AppContext {
  client: Client;
  env: Env;
  db: Db;
  settings: Settings;
  audit: AuditLog;
  site: SiteApi | null;
  /** De onde vêm os raros do /procurar-raro: o ficheiro catalogo/raros.json ou a API do site. */
  rares: RareProvider | null;
  catalog: RareCatalog | null;
  habblet: HabbletClient;
}

export async function getGuild(ctx: AppContext): Promise<Guild> {
  return ctx.client.guilds.cache.get(ctx.env.DISCORD_GUILD_ID) ?? ctx.client.guilds.fetch(ctx.env.DISCORD_GUILD_ID);
}

/** Canal de texto configurado, ou null quando não existe ou é de outro tipo. */
export async function getTextChannel(ctx: AppContext, channelId: string): Promise<GuildTextBasedChannel | null> {
  if (!channelId) return null;
  const guild = await getGuild(ctx);
  let channel: GuildBasedChannel | null;
  try {
    channel = await guild.channels.fetch(channelId);
  } catch {
    return null;
  }
  return channel?.isTextBased() ? channel : null;
}

export function isStaff(member: GuildMember, roleIds: readonly string[]): boolean {
  return member.permissions.has(PermissionFlagsBits.Administrator) || roleIds.some((id) => member.roles.cache.has(id));
}

export function baseEmbed(ctx: Pick<AppContext, 'settings'>): EmbedBuilder {
  const { settings } = ctx;
  const footer = settings.get('embed_footer');
  const embed = new EmbedBuilder().setColor(settings.get('embed_color') as HexColorString);
  if (footer) embed.setFooter({ text: footer, iconURL: safeUrl(settings.get('embed_footer_icon_url')) });
  return embed;
}

export const COLORS = {
  success: 0x2ecc71,
  danger: 0xe74c3c,
  warning: 0xf1c40f,
  info: 0x3498db,
  neutral: 0x95a5a6,
} as const;
