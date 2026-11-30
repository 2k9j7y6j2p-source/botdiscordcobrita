/**
 * Servidor oficial: quem ainda não é verificado só vê o canal de verificação e as regras.
 * Os outros canais abertos a @everyone passam a ser vistos só por Membros, Verificado e Staff.
 *
 *   node --env-file=.env scripts/portaria-so-verificacao.mjs            → mostra o plano, não muda nada
 *   node --env-file=.env scripts/portaria-so-verificacao.mjs --aplicar  → guarda cópia e aplica
 *   node --env-file=.env scripts/portaria-so-verificacao.mjs --desfazer data/<cópia>.json
 */
import { readFileSync, writeFileSync } from 'node:fs';

const GUILD = '1513669614603866234';
const VIEW = 1n << 10n;
const KEEP_OPEN = ['verificaçao', 'regras'];
const ROLE_NAMES = ['Membros', 'Verificado', 'Staff'];
const h = { authorization: `Bot ${process.env.DISCORD_TOKEN}`, 'content-type': 'application/json' };
const api = async (path, init = {}) => {
  const res = await fetch(`https://discord.com/api/v10${path}`, { ...init, headers: { ...h, ...(init.headers ?? {}) } });
  if (!res.ok && res.status !== 204) throw new Error(`${init.method ?? 'GET'} ${path} → ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
};
const reason = { 'X-Audit-Log-Reason': encodeURIComponent('Portaria: só a verificação fica visível antes de verificar') };

const roles = await api(`/guilds/${GUILD}/roles`);
const everyone = roles.find((r) => r.id === GUILD);
const unlock = ROLE_NAMES.map((n) => roles.find((r) => r.name.includes(n)));
if (unlock.some((r) => !r)) throw new Error('Cargo em falta: ' + ROLE_NAMES.join(', '));
const channels = await api(`/guilds/${GUILD}/channels`);

if (process.argv[2] === '--desfazer') {
  const backup = JSON.parse(readFileSync(process.argv[3], 'utf8'));
  for (const c of backup) {
    const now = channels.find((x) => x.id === c.id);
    for (const o of now?.permission_overwrites ?? []) {
      if (!c.overwrites.some((b) => b.id === o.id)) await api(`/channels/${c.id}/permissions/${o.id}`, { method: 'DELETE', headers: reason });
    }
    for (const o of c.overwrites) await api(`/channels/${c.id}/permissions/${o.id}`, { method: 'PUT', body: JSON.stringify({ type: o.type, allow: o.allow, deny: o.deny }), headers: reason });
    console.log('reposto:', c.name);
  }
  process.exit(0);
}

// Canais que hoje um membro sem cargos consegue ver (mesma conta que o Discord faz).
const visibleToEveryone = (c) => {
  let p = BigInt(everyone.permissions);
  const parent = channels.find((x) => x.id === c.parent_id);
  for (const src of [c]) {
    const e = (src.permission_overwrites ?? []).find((o) => o.id === GUILD);
    if (e) { p &= ~BigInt(e.deny); p |= BigInt(e.allow); }
  }
  return (p & VIEW) !== 0n && Boolean(parent || c);
};
const targets = channels.filter((c) => c.type !== 4 && visibleToEveryone(c) && !KEEP_OPEN.some((k) => c.name.includes(k)));
console.log(`Canais a fechar para quem não é verificado (${targets.length}):\n` + targets.map((c) => '  ' + c.name).join('\n'));
console.log('Continuam abertos: ' + channels.filter((c) => KEEP_OPEN.some((k) => c.name.includes(k))).map((c) => c.name).join(', '));
if (process.argv[2] !== '--aplicar') process.exit(0);

const file = `data/backup-permissoes-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
writeFileSync(file, JSON.stringify(targets.map((c) => ({ id: c.id, name: c.name, overwrites: c.permission_overwrites ?? [] })), null, 2));
console.log('Cópia das permissões atuais:', file);

for (const c of targets) {
  const ow = c.permission_overwrites ?? [];
  const e = ow.find((o) => o.id === GUILD) ?? { allow: '0', deny: '0' };
  // Para cada cargo que desbloqueia, primeiro garante a entrada; só depois fecha para @everyone.
  for (const r of unlock) {
    const cur = ow.find((o) => o.id === r.id) ?? { allow: '0', deny: '0' };
    await api(`/channels/${c.id}/permissions/${r.id}`, { method: 'PUT', headers: reason, body: JSON.stringify({ type: 0, allow: String(BigInt(cur.allow) | VIEW), deny: String(BigInt(cur.deny) & ~VIEW) }) });
  }
  try {
    await api(`/channels/${c.id}/permissions/${GUILD}`, { method: 'PUT', headers: reason, body: JSON.stringify({ type: 0, allow: String(BigInt(e.allow) & ~VIEW), deny: String(BigInt(e.deny) | VIEW) }) });
    console.log('fechado:', c.name);
  } catch (err) {
    // O Discord obriga os canais do Onboarding a ficarem visíveis para todos.
    if (String(err).includes('350003')) console.log('NÃO fechado (é um canal do Onboarding do servidor):', c.name);
    else throw err;
  }
}
