import { vi } from 'vitest';
import type { AppContext } from '../src/context.js';
import { openDb } from '../src/db.js';
import type { Env } from '../src/env.js';
import { HabbletClient } from '../src/integrations/habblet.js';
import type { SiteApi } from '../src/integrations/site.js';
import { Settings } from '../src/settings.js';

export interface FakeChannel {
  id: string;
  sent: any[];
  send: ReturnType<typeof vi.fn>;
  messages: { fetch: ReturnType<typeof vi.fn>; edit: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> };
  delete: ReturnType<typeof vi.fn>;
  isTextBased: () => boolean;
  toString: () => string;
}

export function fakeChannel(id: string): FakeChannel {
  const channel: FakeChannel = {
    id,
    sent: [],
    send: vi.fn(async (payload: any) => {
      channel.sent.push(payload);
      return { id: `msg-${channel.sent.length}`, url: `https://discord.test/${id}/${channel.sent.length}`, pin: vi.fn(async () => undefined) };
    }),
    messages: {
      fetch: vi.fn(async () => ({ id: 'card', embeds: [{ title: 'Pedido', data: {} }], edit: vi.fn(async () => undefined) })),
      edit: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined),
    },
    delete: vi.fn(async () => undefined),
    isTextBased: () => true,
    toString: () => `<#${id}>`,
  };
  return channel;
}

export function fakeContext(overrides: { site?: SiteApi | null; channels?: FakeChannel[] } = {}) {
  const db = openDb(':memory:');
  const settings = new Settings(db);
  const channels = new Map((overrides.channels ?? []).map((c) => [c.id, c]));
  const audit = { log: vi.fn(async () => undefined), error: vi.fn(async () => undefined) };
  const guild = { channels: { fetch: vi.fn(async (id: string) => channels.get(id) ?? null) } };
  const ctx = {
    client: { user: { id: 'bot' }, guilds: { cache: new Map([['1', guild]]), fetch: vi.fn(async () => guild) }, users: { fetch: vi.fn(async (id: string) => ({ id, tag: `${id}#0` })) } },
    env: { DISCORD_GUILD_ID: '1', TIMEZONE: 'Europe/Lisbon', DATABASE_PATH: ':memory:' } as unknown as Env,
    db,
    settings,
    audit,
    site: overrides.site ?? null,
    rares: null,
    catalog: null,
    habblet: new HabbletClient({}),
  } as unknown as AppContext;
  return { ctx, db, settings, audit, channels };
}
