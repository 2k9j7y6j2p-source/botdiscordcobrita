import { ChannelType, InteractionContextType, PermissionFlagsBits, REST, Routes, SlashCommandBuilder, type SlashCommandStringOption } from 'discord.js';
import type { Env } from './env.js';

export const commands = [
  new SlashCommandBuilder()
    .setName('vincular').setDescription('Ligar o Script do VINIPETTER (chats privados) à sua conta do Discord')
    .setContexts(InteractionContextType.Guild)
    .addStringOption((o) => o.setName('codigo').setDescription('O código que aparece no 💬 Chat do jogo').setRequired(true).setMinLength(6).setMaxLength(6)),
  new SlashCommandBuilder()
    .setName('meunick').setDescription('Escolher o seu nick do Habblet: o bot troca o seu apelido e dá o cargo de membro')
    .setContexts(InteractionContextType.Guild)
    .addStringOption((o) => o.setName('nick').setDescription('Seu nick no Habblet').setRequired(true).setMinLength(2).setMaxLength(32)),
  new SlashCommandBuilder()
    .setName('darnick').setDescription('Dar o nick do Habblet a um membro: troca o apelido e dá o cargo de membro (staff)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageNicknames)
    .setContexts(InteractionContextType.Guild)
    .addUserOption((o) => o.setName('membro').setDescription('Membro').setRequired(true))
    .addStringOption((o) => o.setName('nick').setDescription('Nick dele no Habblet').setRequired(true).setMinLength(2).setMaxLength(32)),
  new SlashCommandBuilder()
    .setName('atualizacao').setDescription('Postar no canal de atualizações os links para atualizar os scripts (staff)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .addStringOption((o) => o.setName('mensagem').setDescription('O que mudou (opcional)').setMaxLength(1000)),
  new SlashCommandBuilder()
    .setName('atualizar-nicks').setDescription('Pôr o apelido e o cargo em todos que já escolheram o nick (staff)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageNicknames)
    .setContexts(InteractionContextType.Guild),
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

const item = (o: SlashCommandStringOption, desc: string) => o.setName('item').setDescription(desc).setRequired(true).setMaxLength(80);

/** Reputação, preços e avaliação. Só entram onde NOVAS_FERRAMENTAS=true (por agora, o servidor de testes). */
export const novasFerramentas = [
  new SlashCommandBuilder()
    .setName('setup').setDescription('Configurar canais e cargos da reputação, preços e avaliações (administrador)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setContexts(InteractionContextType.Guild)
    .addChannelOption((o) => o.setName('canal_logs').setDescription('Canal dos logs privados').addChannelTypes(ChannelType.GuildText))
    .addChannelOption((o) => o.setName('canal_avaliacoes').setDescription('Canal onde chegam os pedidos de avaliação manual').addChannelTypes(ChannelType.GuildText))
    .addChannelOption((o) => o.setName('canal_prints').setDescription('Canal onde os membros enviam o print do inventário para o bot avaliar').addChannelTypes(ChannelType.GuildText))
    .addRoleOption((o) => o.setName('cargo_staff').setDescription('Acrescentar um cargo de staff'))
    .addRoleOption((o) => o.setName('remover_cargo_staff').setDescription('Retirar um cargo de staff'))
    .addRoleOption((o) => o.setName('cargo_verificado').setDescription('Cargo dado automaticamente a quem atinge o número de trocas'))
    .addIntegerOption((o) => o.setName('trocas_para_verificado').setDescription('Trocas necessárias para o cargo (padrão 5)').setMinValue(1).setMaxValue(1000)),
  new SlashCommandBuilder()
    .setName('nick').setDescription('Seu nick do Habblet')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('definir').setDescription('Vincular seu nick do Habblet ao seu Discord')
      .addStringOption((o) => o.setName('texto').setDescription('Seu nick no Habblet').setRequired(true).setMinLength(2).setMaxLength(32))),
  new SlashCommandBuilder()
    .setName('perfil').setDescription('Ver trocas, reclamações e última avaliação de um membro')
    .setContexts(InteractionContextType.Guild)
    .addUserOption((o) => o.setName('membro').setDescription('Membro (vazio = você)')),
  new SlashCommandBuilder()
    .setName('ranking').setDescription('Top 10 membros com mais trocas confirmadas')
    .setContexts(InteractionContextType.Guild),
  new SlashCommandBuilder()
    .setName('troca').setDescription('Trocas confirmadas pela staff')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('registrar').setDescription('Registrar uma troca (staff)')
      .addUserOption((o) => o.setName('a').setDescription('Primeira pessoa').setRequired(true))
      .addUserOption((o) => o.setName('b').setDescription('Segunda pessoa').setRequired(true))
      .addStringOption((o) => o.setName('item').setDescription('O que foi trocado').setRequired(true).setMaxLength(80))),
  new SlashCommandBuilder()
    .setName('reclamacao').setDescription('Reclamações sobre trocas')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('add').setDescription('Registrar uma reclamação (staff)')
      .addUserOption((o) => o.setName('membro').setDescription('Membro').setRequired(true))
      .addStringOption((o) => o.setName('motivo').setDescription('O que aconteceu').setRequired(true).setMaxLength(400))),
  new SlashCommandBuilder()
    .setName('preco').setDescription('Tabela de preços com histórico')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('ver').setDescription('Valor atual, variação e histórico de um item')
      .addStringOption((o) => item(o, 'Nome do item').setAutocomplete(true)))
    .addSubcommand((s) => s.setName('lista').setDescription('Lista dos itens com o valor atual')
      .addStringOption((o) => o.setName('letra').setDescription('Só itens que começam com esta letra').setMaxLength(1)))
    .addSubcommand((s) => s.setName('definir').setDescription('Definir o valor de um item (staff)')
      .addStringOption((o) => item(o, 'Nome do item (novo ou existente)').setAutocomplete(true))
      .addNumberOption((o) => o.setName('valor').setDescription('Valor em Reais').setRequired(true).setMinValue(0.01).setMaxValue(1_000_000_000)))
    .addSubcommand((s) => s.setName('remover').setDescription('Remover um item da tabela (staff)')
      .addStringOption((o) => item(o, 'Nome do item').setAutocomplete(true))),
  new SlashCommandBuilder()
    .setName('avaliar').setDescription('Adicionar um raro e a quantidade à sua avaliação de inventário')
    .setContexts(InteractionContextType.Guild)
    .addStringOption((o) => o.setName('raro').setDescription('Escreva parte do nome e escolha o raro na lista').setRequired(true).setMaxLength(100).setAutocomplete(true))
    .addIntegerOption((o) => o.setName('quantidade').setDescription('Quantas unidades você tem (vazio: abre uma caixa para digitar)').setMinValue(1).setMaxValue(9999)),
  new SlashCommandBuilder()
    .setName('avaliar_manual').setDescription('Pedir à staff uma avaliação do seu inventário')
    .setContexts(InteractionContextType.Guild)
    .addAttachmentOption((o) => o.setName('imagem').setDescription('Print do inventário (opcional)')),
  new SlashCommandBuilder()
    .setName('patrimonio').setDescription('Evolução das avaliações de inventário')
    .setContexts(InteractionContextType.Guild)
    .addUserOption((o) => o.setName('membro').setDescription('Membro (vazio = você)')),
  new SlashCommandBuilder()
    .setName('ajuda').setDescription('Lista de todos os comandos do bot')
    .setContexts(InteractionContextType.Guild),
];

/** Comandos deste servidor. Com as novas ferramentas, o /perfil novo substitui o antigo (que dependia da API do Habblet). */
export function commandsFor(env: Pick<Env, 'NOVAS_FERRAMENTAS'>): SlashCommandBuilder[] {
  if (!env.NOVAS_FERRAMENTAS) return commands as SlashCommandBuilder[];
  return [...commands.filter((c) => c.name !== 'perfil'), ...novasFerramentas] as SlashCommandBuilder[];
}

export async function registerCommands(env: Env): Promise<void> {
  const rest = new REST().setToken(env.DISCORD_TOKEN);
  await rest.put(Routes.applicationGuildCommands(env.DISCORD_CLIENT_ID, env.DISCORD_GUILD_ID), {
    body: commandsFor(env).map((c) => c.toJSON()),
  });
}
