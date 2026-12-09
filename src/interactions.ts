import { MessageFlags, type Interaction } from 'discord.js';
import type { AppContext } from './context.js';
import { handleAnnouncementCommand, handleAnnouncementModal } from './features/announcements.js';
import { handleAutoVerificationButton, handleAutoVerificationModal, handleAutoVerificationStart } from './features/autoVerification.js';
import { handleVoteButton } from './features/possibleRares.js';
import { handleProfile } from './features/profile.js';
import { handleRareAutocomplete, handleRareSearch, handleRareSelect } from './features/rareSearch.js';
import { handleMediatorModal, handleTicketButton, handleTicketCategorySelect, handleTicketOpenButton, handleTicketServiceSelect } from './features/tickets.js';
import { handleVerificationButton, handleVerificationModal, handleVerificationStart, handleVerificationStartModal } from './features/verification.js';
import { handleVerificationCommand } from './features/verificationAdmin.js';
import { handleKickCommand, handleMuteCommand } from './features/moderation.js';
import { handleGivePoints, handleResetButton, handleResetRanking } from './features/rankings.js';
import { handleComplaintCommand, handleNickCommand, handleProfileCommand, handleRankingCommand, handleTradeCommand } from './features/reputation.js';
import { handlePriceAutocomplete, handlePriceCommand, handlePriceListButton } from './features/prices.js';
import {
  handleEvaluateAutocomplete, handleEvaluationButton, handleEvaluationResultModal, handleManualEvaluationCommand, handleManualEvaluationModal, handleWealthCommand,
} from './features/evaluation.js';
import { handleHelpCommand, handleSetupCommand } from './features/setup.js';
import { handleEvaluateCommand, handlePanelButton, handlePanelModal, handlePanelSelect } from './features/evaluationPanel.js';
import { handleRoomButton } from './features/roomReader.js';
import { handleVincularCommand } from './features/appPrivate.js';
import { handleAtualizarNicks, handleMeuNickCommand } from './features/meuNick.js';
import { handleAtualizacao } from './features/atualizacao.js';

/** Reputação, preços e avaliação: só respondem onde NOVAS_FERRAMENTAS=true. */
async function routeNovas(ctx: AppContext, interaction: Interaction<'cached'>): Promise<boolean> {
  if (interaction.isChatInputCommand()) {
    switch (interaction.commandName) {
      case 'setup': await handleSetupCommand(ctx, interaction); return true;
      case 'nick': await handleNickCommand(ctx, interaction); return true;
      case 'perfil': await handleProfileCommand(ctx, interaction); return true;
      case 'ranking': await handleRankingCommand(ctx, interaction); return true;
      case 'troca': await handleTradeCommand(ctx, interaction); return true;
      case 'reclamacao': await handleComplaintCommand(ctx, interaction); return true;
      case 'preco': await handlePriceCommand(ctx, interaction); return true;
      case 'avaliar': await handleEvaluateCommand(ctx, interaction); return true;
      case 'avaliar_manual': await handleManualEvaluationCommand(ctx, interaction); return true;
      case 'patrimonio': await handleWealthCommand(ctx, interaction); return true;
      case 'ajuda': await handleHelpCommand(ctx, interaction); return true;
    }
    return false;
  }
  if (interaction.isAutocomplete() && interaction.commandName === 'preco') {
    await handlePriceAutocomplete(ctx, interaction);
    return true;
  }
  if (interaction.isAutocomplete() && interaction.commandName === 'avaliar') {
    await handleEvaluateAutocomplete(ctx, interaction);
    return true;
  }
  if (interaction.isButton() && interaction.customId.startsWith('quarto:')) { await handleRoomButton(ctx, interaction); return true; }
  if (interaction.isButton()) {
    if (interaction.customId.startsWith('precolista:')) { await handlePriceListButton(ctx, interaction); return true; }
    if (interaction.customId.startsWith('avaliacao:avaliar:')) { await handleEvaluationButton(ctx, interaction); return true; }
    if (interaction.customId.startsWith('avaliar:')) { await handlePanelButton(ctx, interaction); return true; }
    return false;
  }
  if (interaction.isStringSelectMenu() && interaction.customId.startsWith('avaliar:')) {
    await handlePanelSelect(ctx, interaction);
    return true;
  }
  if (interaction.isModalSubmit()) {
    if (interaction.customId === 'avaliacao:pedido') { await handleManualEvaluationModal(ctx, interaction); return true; }
    if (interaction.customId.startsWith('avaliacao:resultado:')) { await handleEvaluationResultModal(ctx, interaction); return true; }
    if (interaction.customId.startsWith('avaliar:')) { await handlePanelModal(ctx, interaction); return true; }
  }
  return false;
}

async function route(ctx: AppContext, interaction: Interaction<'cached'>): Promise<void> {
  if (ctx.env.NOVAS_FERRAMENTAS && await routeNovas(ctx, interaction)) return;
  if (interaction.isChatInputCommand()) {
    switch (interaction.commandName) {
      case 'anuncio': return handleAnnouncementCommand(ctx, interaction);
      case 'procurar-raro': return handleRareSearch(ctx, interaction);
      case 'perfil': return handleProfile(ctx, interaction);
      case 'verificacao': return handleVerificationCommand(ctx, interaction);
      case 'kickar': return handleKickCommand(ctx, interaction);
      case 'mutar': return handleMuteCommand(ctx, interaction);
      case 'dar-ponto': return handleGivePoints(ctx, interaction);
      case 'resetar-ranking': return handleResetRanking(ctx, interaction);
      case 'vincular': return handleVincularCommand(ctx, interaction);
      case 'meunick':
      case 'darnick': return handleMeuNickCommand(ctx, interaction);
      case 'atualizar-nicks': return handleAtualizarNicks(ctx, interaction);
      case 'atualizacao': return handleAtualizacao(ctx, interaction);
    }
    return;
  }
  if (interaction.isAutocomplete()) {
    if (interaction.commandName === 'procurar-raro') return handleRareAutocomplete(ctx, interaction);
    return;
  }
  if (interaction.isButton()) {
    const id = interaction.customId;
    if (id === 'ticket:open') return handleTicketOpenButton(interaction);
    if (id.startsWith('ticket:')) return handleTicketButton(ctx, interaction);
    // Antes do prefixo geral, que é só para a staff.
    if (id === 'verify:start') return handleVerificationStart(ctx, interaction);
    if (id.startsWith('verify:')) return handleVerificationButton(ctx, interaction);
    if (id === 'vauto:start') return handleAutoVerificationStart(ctx, interaction);
    if (id.startsWith('vauto:')) return handleAutoVerificationButton(ctx, interaction);
    if (id.startsWith('teamreset:')) return handleResetButton(ctx, interaction);
    if (id.startsWith('rare:vote:')) return handleVoteButton(ctx, interaction);
    return;
  }
  if (interaction.isStringSelectMenu()) {
    if (interaction.customId === 'ticket:category') return handleTicketCategorySelect(ctx, interaction);
    if (interaction.customId === 'ticket:service') return handleTicketServiceSelect(ctx, interaction);
    if (interaction.customId.startsWith('raresearch:')) return handleRareSelect(ctx, interaction);
    return;
  }
  if (interaction.isModalSubmit()) {
    if (interaction.customId === 'verify:start-modal') return handleVerificationStartModal(ctx, interaction);
    if (interaction.customId.startsWith('verify:nick-modal:')) return handleVerificationModal(ctx, interaction);
    if (interaction.customId === 'vauto:modal') return handleAutoVerificationModal(ctx, interaction);
    if (interaction.customId.startsWith('announce:')) return handleAnnouncementModal(ctx, interaction);
    if (interaction.customId === 'ticket:mediator') return handleMediatorModal(ctx, interaction);
  }
}

export async function handleInteraction(ctx: AppContext, interaction: Interaction): Promise<void> {
  if (!interaction.inCachedGuild() || interaction.guildId !== ctx.env.DISCORD_GUILD_ID) return;
  try {
    await route(ctx, interaction);
  } catch (err) {
    await ctx.audit.error(`interaction:${interaction.type}`, 'Erro ao processar uma interação', err);
    if (!interaction.isRepliable()) return;
    const content = 'Ocorreu um erro inesperado. A staff já foi informada.';
    try {
      if (interaction.deferred || interaction.replied) await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
      else await interaction.reply({ content, flags: MessageFlags.Ephemeral });
    } catch {
      // A interação já expirou; o erro ficou registado acima.
    }
  }
}
