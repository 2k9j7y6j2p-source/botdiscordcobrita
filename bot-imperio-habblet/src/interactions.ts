import { MessageFlags, type Interaction } from 'discord.js';
import type { AppContext } from './context.js';
import { handleAnnouncementCommand, handleAnnouncementModal } from './features/announcements.js';
import { handleAutoVerificationButton, handleAutoVerificationModal, handleAutoVerificationStart } from './features/autoVerification.js';
import { handleVoteButton } from './features/possibleRares.js';
import { handleProfile } from './features/profile.js';
import { handleRareAutocomplete, handleRareSearch, handleRareSelect } from './features/rareSearch.js';
import { handleTicketButton, handleTicketCategorySelect, handleTicketOpenButton } from './features/tickets.js';
import { handleVerificationButton, handleVerificationModal, handleVerificationStart, handleVerificationStartModal } from './features/verification.js';
import { handleVerificationCommand } from './features/verificationAdmin.js';
import { handleKickCommand, handleMuteCommand } from './features/moderation.js';
import { handleGivePoints, handleResetButton, handleResetRanking } from './features/rankings.js';

async function route(ctx: AppContext, interaction: Interaction<'cached'>): Promise<void> {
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
    if (interaction.customId.startsWith('raresearch:')) return handleRareSelect(ctx, interaction);
    return;
  }
  if (interaction.isModalSubmit()) {
    if (interaction.customId === 'verify:start-modal') return handleVerificationStartModal(ctx, interaction);
    if (interaction.customId.startsWith('verify:nick-modal:')) return handleVerificationModal(ctx, interaction);
    if (interaction.customId === 'vauto:modal') return handleAutoVerificationModal(ctx, interaction);
    if (interaction.customId.startsWith('announce:')) return handleAnnouncementModal(ctx, interaction);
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
