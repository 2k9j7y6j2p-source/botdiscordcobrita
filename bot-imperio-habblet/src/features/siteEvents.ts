import type { AppContext } from '../context.js';
import type { SiteEvent } from '../http/server.js';
import { removePossibleRare, upsertPossibleRare } from './possibleRares.js';

export async function handleSiteEvent(ctx: AppContext, event: SiteEvent): Promise<void> {
  const id = event.data.id;
  switch (event.type) {
    case 'possible_rare.created':
    case 'possible_rare.updated':
    case 'possible_rare.votes_updated':
      if (id) await upsertPossibleRare(ctx, id);
      return;
    case 'possible_rare.deleted':
      if (id) await removePossibleRare(ctx, id);
      return;
    case 'catalog.updated':
      ctx.catalog?.invalidate();
      return;
    default:
      // Tipos novos do site são ignorados, para o site poder evoluir sem partir o bot.
  }
}
