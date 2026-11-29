import { describe, expect, it, vi } from 'vitest';
import { handleAnnouncementCommand } from '../src/features/announcements.js';
import { validateSettings } from '../src/http/server.js';
import { fakeContext } from './helpers.js';

const staff = { id: 's', roles: { cache: new Map([['staff', {}]]) }, permissions: { has: () => true } } as any;
const channel = (parentId: string | null) => ({ id: 'c', parentId, isTextBased: () => true, permissionsFor: () => ({ has: () => true }), toString: () => '<#c>' });
const command = (ch: any) => ({
  member: staff, user: { id: 's' }, guildId: 'g', guild: { members: { me: {} } },
  options: { getChannel: () => ch, getAttachment: () => null, getMentionable: () => null },
  reply: vi.fn(async () => undefined), showModal: vi.fn(async () => undefined),
}) as any;

describe('/anuncio e categorias bloqueadas', () => {
  it('recusa canais da EQUIPE e da PORTARIA e aceita os outros', async () => {
    const { ctx, settings } = fakeContext();
    settings.setMany({ staff_role_ids: 'staff', announcement_blocked_category_ids: 'equipe,portaria' });
    for (const cat of ['equipe', 'portaria']) {
      const i = command(channel(cat));
      await handleAnnouncementCommand(ctx, i);
      expect(i.reply.mock.calls[0][0].content).toContain('Não é possível publicar anúncios nesta categoria');
      expect(i.showModal).not.toHaveBeenCalled();
    }
    for (const cat of ['comunidade', null]) {
      const i = command(channel(cat));
      await handleAnnouncementCommand(ctx, i);
      expect(i.showModal).toHaveBeenCalledOnce();
    }
  });

  it('o painel aceita vários canais de texto para as notícias do X, só se existirem', () => {
    const directory = { channels: [{ id: 'geral', name: 'chat-geral', type: 'text' as const }, { id: 'tw', name: 'twitter', type: 'text' as const }, { id: 'cat', name: 'CAT', type: 'category' as const }], roles: [] };
    const ok = validateSettings(new URLSearchParams([['embed_color', '#C9A227'], ['x_news_channel_ids', 'geral'], ['x_news_channel_ids', 'tw']]), directory);
    expect(ok.values.x_news_channel_ids).toBe('geral,tw');
    const bad = validateSettings(new URLSearchParams([['embed_color', '#C9A227'], ['x_news_channel_ids', 'cat']]), directory);
    expect(bad.errors.x_news_channel_ids).toBe('Canal inválido.');
  });

  it('o painel só aceita categorias que existem', () => {
    const directory = { channels: [{ id: 'equipe', name: 'EQUIPE', type: 'category' as const }, { id: 't', name: 'texto', type: 'text' as const }], roles: [] };
    const base = { embed_color: '#C9A227' };
    const ok = validateSettings(new URLSearchParams([['embed_color', '#C9A227'], ['announcement_blocked_category_ids', 'equipe']]), directory);
    expect(ok.values.announcement_blocked_category_ids).toBe('equipe');
    const bad = validateSettings(new URLSearchParams({ ...base, announcement_blocked_category_ids: 't' }), directory);
    expect(bad.errors.announcement_blocked_category_ids).toBe('Categoria inválida.');
  });
});
