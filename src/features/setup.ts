import { MessageFlags, PermissionFlagsBits, type ChatInputCommandInteraction } from 'discord.js';
import { baseEmbed, type AppContext } from '../context.js';

/**
 * /setup grava nas mesmas configurações do painel web, por isso os dois mostram sempre o mesmo.
 *   canal_logs → Logs privados · canal_avaliacoes → Avaliações de inventário
 *   cargo_staff → Staff (geral) · cargo_verificado → Cargo de confiança nas trocas
 */
export async function handleSetupCommand(ctx: AppContext, interaction: ChatInputCommandInteraction<'cached'>): Promise<void> {
  if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
    await interaction.reply({ content: 'Só administradores podem usar o /setup.', flags: MessageFlags.Ephemeral });
    return;
  }
  const o = interaction.options;
  const changes: Record<string, string> = {};
  const avisos: string[] = [];
  const logs = o.getChannel('canal_logs');
  const avaliacoes = o.getChannel('canal_avaliacoes');
  const prints = o.getChannel('canal_prints');
  if (prints) changes.room_reader_channel_id = prints.id;
  if (logs) changes.logs_channel_id = logs.id;
  if (avaliacoes) changes.evaluation_channel_id = avaliacoes.id;

  // A staff pode ter vários cargos (como no painel): este campo acrescenta ou retira um de cada vez.
  const staff = new Set(ctx.settings.ids('staff_role_ids'));
  const addStaff = o.getRole('cargo_staff');
  const delStaff = o.getRole('remover_cargo_staff');
  if (addStaff) staff.add(addStaff.id);
  if (delStaff) staff.delete(delStaff.id);
  if (addStaff || delStaff) changes.staff_role_ids = [...staff].join(',');

  const confianca = o.getRole('cargo_verificado');
  if (confianca) {
    if (confianca.managed || confianca.id === interaction.guildId) {
      await interaction.reply({ content: 'Esse cargo não pode ser dado pelo bot. Escolha um cargo comum.', flags: MessageFlags.Ephemeral });
      return;
    }
    const me = interaction.guild.members.me;
    if (me && confianca.position >= me.roles.highest.position) avisos.push(`⚠️ O cargo ${confianca} está acima do cargo do bot; mova o cargo do bot para cima ou ele não conseguirá dar esse cargo.`);
    changes.trust_role_id = confianca.id;
  }
  const trocas = o.getInteger('trocas_para_verificado');
  if (trocas !== null) changes.trades_for_trust = String(trocas);

  const changed = Object.keys(changes).length ? ctx.settings.setMany(changes) : [];
  const v = (id: string, kind: 'canal' | 'cargo') => (id ? (kind === 'canal' ? `<#${id}>` : `<@&${id}>`) : '❌ não definido');
  const staffIds = ctx.settings.ids('staff_role_ids');
  const embed = baseEmbed(ctx)
    .setTitle('⚙️ Configuração do bot')
    .setDescription(changed.length ? `✅ ${changed.length} ${changed.length === 1 ? 'alteração salva' : 'alterações salvas'}.` : 'Nada foi alterado. Use as opções do /setup para editar.')
    .addFields(
      { name: 'canal_logs', value: v(ctx.settings.get('logs_channel_id'), 'canal'), inline: true },
      { name: 'canal_avaliacoes', value: v(ctx.settings.get('evaluation_channel_id'), 'canal'), inline: true },
      { name: 'canal_prints', value: v(ctx.settings.get('room_reader_channel_id'), 'canal'), inline: true },
      { name: 'cargo_staff', value: staffIds.length ? staffIds.map((id) => `<@&${id}>`).join(' ') : '❌ não definido (só administradores)', inline: false },
      { name: 'cargo_verificado', value: v(ctx.settings.get('trust_role_id'), 'cargo'), inline: true },
      { name: 'trocas_para_verificado', value: String(ctx.settings.int('trades_for_trust') || 5), inline: true },
    );
  if (avisos.length) embed.addFields({ name: 'Atenção', value: avisos.join('\n') });
  if (changed.length) {
    await ctx.audit.log('Configuração alterada pelo /setup', 'info', [['Por', `\`${interaction.user.id}\``], ['Campos', changed.join(', ')]]);
  }
  await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

export async function handleHelpCommand(ctx: AppContext, interaction: ChatInputCommandInteraction<'cached'>): Promise<void> {
  const embed = baseEmbed(ctx)
    .setTitle('📖 Comandos do Bot Império Habblet')
    .addFields(
      { name: '💎 Raros e preços', value: [
        '`/procurar-raro` — foto, valor e categoria de um raro',
        '`/preco ver` — valor atual, variação em 30 dias e histórico',
        '`/preco lista` — tabela de preços (dá para filtrar por letra)',
        '`/preco definir` · `/preco remover` — staff',
      ].join('\n') },
      { name: '💰 Inventário', value: [
        '`/avaliar` — escolha um raro na lista e digite a quantidade; repita para cada raro e clique em ✅ Calcular',
        '`/avaliar_manual` — pede à staff uma avaliação com print',
        'Canal de **avaliação por print** — envie o print do inventário e o bot calcula os raros e o valor',
        '`/patrimonio` — sua evolução nas últimas avaliações',
      ].join('\n') },
      { name: '🤝 Reputação', value: [
        '`/nick definir` — vincula seu nick do Habblet',
        '`/perfil` — trocas, reclamações e última avaliação',
        '`/ranking` — top 10 em trocas',
        '`/troca registrar` · `/reclamacao add` — staff',
      ].join('\n') },
      { name: '🛡️ Staff e administração', value: [
        '`/setup` — canais e cargos destes sistemas (administrador)',
        '`/anuncio` — publicação oficial',
        '`/verificacao` — contas do Habblet ligadas aos membros',
        '`/kickar` · `/mutar` — moderação',
        '`/dar-ponto` · `/resetar-ranking` — ranking da equipe',
      ].join('\n') },
    );
  await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
}
