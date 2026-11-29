/**
 * Prepara um servidor de TESTES com os canais e cargos que o bot usa. Só cria o que falta (pelo nome).
 * Uso: npm run preparar:teste
 * Nunca correr no servidor oficial: o ID vem de DISCORD_GUILD_ID no .env.
 */
import { ChannelType, OverwriteType, PermissionFlagsBits, REST, Routes } from 'discord.js';

const token = process.env.DISCORD_TOKEN;
const guildId = process.env.DISCORD_GUILD_ID;
if (!token || !guildId) throw new Error('Falta DISCORD_TOKEN ou DISCORD_GUILD_ID no .env');
const rest = new REST().setToken(token);

type Channel = { id: string; name: string; type: number; parent_id?: string | null };
type Role = { id: string; name: string };

const P = PermissionFlagsBits;
const ROLES: { name: string; permissions: bigint[] }[] = [
  { name: 'Staff (teste)', permissions: [P.KickMembers, P.ModerateMembers, P.ManageNicknames, P.ManageMessages] },
  // Parecido com o "Colaborador de Conteúdo" do servidor oficial, nas permissões que o bot consegue dar.
  { name: 'Colaborador (teste)', permissions: [P.KickMembers, P.ModerateMembers, P.ManageNicknames, P.ManageMessages, P.MentionEveryone] },
];
const CATEGORY = 'BOT — TESTES';
const CHANNELS: { name: string; staffOnly: boolean }[] = [
  { name: 'verificação-teste', staffOnly: false },
  { name: 'central-de-atendimento', staffOnly: false },
  { name: 'ranking-equipe', staffOnly: false },
  { name: 'logs-bot', staffOnly: true },
  { name: 'transcripts', staffOnly: true },
  { name: 'entradas-e-saidas', staffOnly: true },
];
const TICKET_CATEGORY = 'TICKETS — TESTES';

const guild = await rest.get(Routes.guild(guildId)) as { name: string };
const roles = await rest.get(Routes.guildRoles(guildId)) as Role[];
let channels = await rest.get(Routes.guildChannels(guildId)) as Channel[];
const created: string[] = [];

const roleIds: Record<string, string> = {};
for (const def of ROLES) {
  let role = roles.find((r) => r.name === def.name);
  if (!role) {
    const permissions = def.permissions.reduce((a, b) => a | b, 0n).toString();
    role = await rest.post(Routes.guildRoles(guildId), { body: { name: def.name, permissions, hoist: true }, reason: 'Preparação do servidor de testes do bot' }) as Role;
    created.push(`cargo ${def.name}`);
  }
  roleIds[def.name] = role.id;
}
const staffId = roleIds['Staff (teste)']!;
const colabId = roleIds['Colaborador (teste)']!;

async function ensureCategory(name: string, privateToStaff: boolean): Promise<string> {
  const found = channels.find((c) => c.type === ChannelType.GuildCategory && c.name === name);
  if (found) return found.id;
  const overwrites = privateToStaff ? [
    { id: guildId!, type: OverwriteType.Role, deny: P.ViewChannel.toString() },
    { id: staffId, type: OverwriteType.Role, allow: P.ViewChannel.toString() },
    { id: colabId, type: OverwriteType.Role, allow: P.ViewChannel.toString() },
  ] : [];
  const cat = await rest.post(Routes.guildChannels(guildId!), { body: { name, type: ChannelType.GuildCategory, permission_overwrites: overwrites } }) as Channel;
  channels = [...channels, cat];
  created.push(`categoria ${name}`);
  return cat.id;
}

const parent = await ensureCategory(CATEGORY, false);
await ensureCategory(TICKET_CATEGORY, false);
const me = await rest.get(Routes.user()) as { id: string };
for (const def of CHANNELS) {
  if (channels.some((c) => c.name === def.name && c.parent_id === parent)) continue;
  const overwrites = def.staffOnly ? [
    { id: guildId, type: OverwriteType.Role, deny: P.ViewChannel.toString() },
    { id: staffId, type: OverwriteType.Role, allow: P.ViewChannel.toString() },
    { id: colabId, type: OverwriteType.Role, allow: P.ViewChannel.toString() },
    { id: me.id, type: OverwriteType.Member, allow: (P.ViewChannel | P.SendMessages | P.EmbedLinks | P.AttachFiles).toString() },
  ] : [];
  const ch = await rest.post(Routes.guildChannels(guildId), { body: { name: def.name, type: ChannelType.GuildText, parent_id: parent, permission_overwrites: overwrites } }) as Channel;
  channels = [...channels, ch];
  created.push(`canal #${def.name}`);
}

console.info(`Servidor: ${guild.name}`);
console.info(created.length ? `Criado: ${created.join(', ')}` : 'Nada a criar: já estava tudo.');
