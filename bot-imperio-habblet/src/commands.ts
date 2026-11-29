import { ChannelType, InteractionContextType, PermissionFlagsBits, REST, Routes, SlashCommandBuilder } from 'discord.js';
import type { Env } from './env.js';

export const commands = [
  new SlashCommandBuilder()
    .setName('anuncio').setDescription('Criar uma publicação oficial através do bot')
    .addChannelOption((o) => o.setName('canal').setDescription('Canal onde será publicado').setRequired(true)
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    .addAttachmentOption((o) => o.setName('anexo').setDescription('Imagem ou ficheiro (opcional)'))
    .addMentionableOption((o) => o.setName('mencionar').setDescription('Pessoa ou cargo a mencionar (opcional)')),
  new SlashCommandBuilder()
    .setName('procurar-raro').setDescription('Consultar um raro, o seu valor e outras informações')
    .addStringOption((o) => o.setName('nome').setDescription('Nome completo ou parcial do raro').setRequired(true).setMaxLength(100).setAutocomplete(true)),
  new SlashCommandBuilder()
    .setName('perfil').setDescription('Consultar o perfil público de um jogador do Habblet')
    .addStringOption((o) => o.setName('nickname').setDescription('Nickname no jogo').setRequired(true).setMaxLength(32)),
  new SlashCommandBuilder()
    .setName('verificacao').setDescription('Gerir as contas do Habblet ligadas aos membros (staff)')
    // Escondido por omissão para quem não gere apelidos; o bot volta a confirmar o cargo de staff.
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageNicknames)
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('info').setDescription('Ver a conta do Habblet ligada a um membro')
      .addUserOption((o) => o.setName('membro').setDescription('Membro').setRequired(true)))
    .addSubcommand((s) => s.setName('aprovar').setDescription('Verificar um membro manualmente')
      .addUserOption((o) => o.setName('membro').setDescription('Membro').setRequired(true))
      .addStringOption((o) => o.setName('nick').setDescription('Nick do membro no Habblet').setRequired(true).setMinLength(2).setMaxLength(32)))
    .addSubcommand((s) => s.setName('desvincular').setDescription('Libertar a conta do Habblet ligada a um membro')
      .addUserOption((o) => o.setName('membro').setDescription('Membro').setRequired(true))),
  new SlashCommandBuilder()
    .setName('kickar').setDescription('Expulsar um membro do servidor')
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
    .setContexts(InteractionContextType.Guild)
    .addUserOption((o) => o.setName('membro').setDescription('Membro a expulsar').setRequired(true))
    .addStringOption((o) => o.setName('motivo').setDescription('Fica registado nos logs e é enviado ao membro').setRequired(true).setMaxLength(400)),
  new SlashCommandBuilder()
    .setName('mutar').setDescription('Castigar (timeout) um membro, ou remover o castigo')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .setContexts(InteractionContextType.Guild)
    .addUserOption((o) => o.setName('membro').setDescription('Membro').setRequired(true))
    .addStringOption((o) => o.setName('duracao').setDescription('Durante quanto tempo').setRequired(true).addChoices(
      { name: '10 minutos', value: '10m' }, { name: '1 hora', value: '1h' }, { name: '6 horas', value: '6h' },
      { name: '1 dia', value: '1d' }, { name: '3 dias', value: '3d' }, { name: '7 dias', value: '7d' },
      { name: '28 dias', value: '28d' }, { name: 'Remover castigo', value: 'remover' },
    ))
    .addStringOption((o) => o.setName('motivo').setDescription('Fica registado nos logs').setRequired(true).setMaxLength(400)),
  new SlashCommandBuilder()
    .setName('dar-ponto').setDescription('Dar (ou corrigir) pontos no Ranking de Missões Cumpridas da equipe')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .setContexts(InteractionContextType.Guild)
    .addUserOption((o) => o.setName('membro').setDescription('Membro da equipe').setRequired(true))
    .addStringOption((o) => o.setName('motivo').setDescription('Que missão foi cumprida').setRequired(true).setMaxLength(300))
    .addIntegerOption((o) => o.setName('quantidade').setDescription('De -10 a 10 (por omissão 1). Negativo corrige um engano.').setMinValue(-10).setMaxValue(10)),
  new SlashCommandBuilder()
    .setName('resetar-ranking').setDescription('Reiniciar o Ranking de Missões Cumpridas (o histórico fica guardado)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild),
];

export async function registerCommands(env: Env): Promise<void> {
  const rest = new REST().setToken(env.DISCORD_TOKEN);
  await rest.put(Routes.applicationGuildCommands(env.DISCORD_CLIENT_ID, env.DISCORD_GUILD_ID), {
    body: commands.map((c) => c.toJSON()),
  });
}
