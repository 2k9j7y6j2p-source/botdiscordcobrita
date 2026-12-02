/**
 * Publica (ou atualiza) e fixa a mensagem da Central de Atendimento (botão "Abrir Ticket") no canal
 * dos tickets, com o texto do /setup, e regista-a na base de dados para o bot a editar depois em vez
 * de publicar outra.
 *   npx tsx --env-file=.env --env-file=.env.oficial scripts/fixar-central-tickets.ts
 */
import { DatabaseSync } from 'node:sqlite';
import type { BaseMessageOptions } from 'discord.js';
import { getMeta, setMeta, type Db } from '../src/db.js';
import { ticketPanel } from '../src/features/panels.js';
import { Settings } from '../src/settings.js';

const db = new DatabaseSync(process.env.DATABASE_PATH ?? './data/bot.sqlite') as unknown as Db;
const settings = new Settings(db);
const canal = settings.get('tickets_panel_channel_id');
if (!canal) throw new Error('tickets_panel_channel_id não configurado');

const h = { authorization: `Bot ${process.env.DISCORD_TOKEN}`, 'content-type': 'application/json' };
async function api(path: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(`https://discord.com/api/v10${path}`, { ...init, headers: { ...h, ...(init.headers as Record<string, string> | undefined) } });
  if (!res.ok && res.status !== 204) throw Object.assign(new Error(`${init.method ?? 'GET'} ${path} → ${res.status} ${await res.text()}`), { status: res.status });
  return res.status === 204 ? null : res.json();
}

const painel: BaseMessageOptions = ticketPanel({ settings });
const corpo = JSON.stringify({
  embeds: (painel.embeds ?? []).map((e: any) => (typeof e.toJSON === 'function' ? e.toJSON() : e)),
  components: (painel.components ?? []).map((c: any) => (typeof c.toJSON === 'function' ? c.toJSON() : c)),
  allowed_mentions: { parse: [] },
});

const antigo = getMeta(db, 'panel:tickets');
let id: string | undefined;
if (antigo) {
  const st = JSON.parse(antigo) as { channelId: string; messageId: string };
  if (st.channelId === canal) {
    try { await api(`/channels/${canal}/messages/${st.messageId}`, { method: 'PATCH', body: corpo }); id = st.messageId; } catch (e: any) { if (e.status !== 404) throw e; }
  }
}
if (!id) id = (await api(`/channels/${canal}/messages`, { method: 'POST', body: corpo })).id as string;
await api(`/channels/${canal}/pins/${id}`, { method: 'PUT', headers: { 'X-Audit-Log-Reason': encodeURIComponent('Central de Atendimento fixada') } });
setMeta(db, 'panel:tickets', JSON.stringify({ channelId: canal, messageId: id }));
console.log(`Central de Atendimento ${antigo ? 'atualizada' : 'publicada'} e fixada: canal ${canal}, mensagem ${id}`);
