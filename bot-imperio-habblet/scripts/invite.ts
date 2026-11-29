/** Mostra o link para adicionar o bot ao servidor, só com as permissões de que precisa. */
import { OAuth2Scopes, PermissionFlagsBits, PermissionsBitField } from 'discord.js';

export const REQUIRED_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.AttachFiles, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.PinMessages, PermissionFlagsBits.MentionEveryone, PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageRoles, PermissionFlagsBits.ManageNicknames, PermissionFlagsBits.KickMembers,
  // Necessária para o /mutar (timeout).
  PermissionFlagsBits.ModerateMembers,
];

const clientId = process.env.DISCORD_CLIENT_ID;
if (!clientId) {
  console.error('Preenche DISCORD_CLIENT_ID no .env primeiro.');
  process.exit(1);
}
const params = new URLSearchParams({
  client_id: clientId,
  permissions: new PermissionsBitField(REQUIRED_PERMISSIONS).bitfield.toString(),
  scope: [OAuth2Scopes.Bot, OAuth2Scopes.ApplicationsCommands].join(' '),
});
console.info(`https://discord.com/oauth2/authorize?${params}`);
