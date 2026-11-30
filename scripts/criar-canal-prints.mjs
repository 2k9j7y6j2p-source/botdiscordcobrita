/**
 * Cria o canal "📸┇avaliar-por-print" na categoria RAROS do servidor oficial (permissões da categoria,
 * e os membros podem enviar imagens), fixa a explicação e grava o canal no /setup (canal_prints).
 *
 *   node --env-file=.env --env-file=.env.oficial scripts/criar-canal-prints.mjs            → mostra o plano
 *   node --env-file=.env --env-file=.env.oficial scripts/criar-canal-prints.mjs --aplicar  → cria o canal
 */
import { DatabaseSync } from 'node:sqlite';

const GUILD = process.env.DISCORD_GUILD_ID;
const RAROS = '1514694313345552604';
const NOME = '📸┇avaliar-por-print';
const TOPICO = 'Envie aqui o print do seu inventário do Habblet: o bot mostra os raros e o valor estimado. Depois confira e salve no /avaliar.';
const MEMBROS = ['1514262987991548076', '1514284171588014241']; // Membros e Verificado
const VIEW = 1n << 10n, SEND = 1n << 11n, EMBED = 1n << 14n, ATTACH = 1n << 15n, HISTORY = 1n << 16n;

const h = { authorization: `Bot ${process.env.DISCORD_TOKEN}`, 'content-type': 'application/json' };
const api = async (path, init = {}) => {
  const res = await fetch(`https://discord.com/api/v10${path}`, { ...init, headers: { ...h, ...(init.headers ?? {}) } });
  if (!res.ok && res.status !== 204) throw new Error(`${init.method ?? 'GET'} ${path} → ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
};
const reason = { 'X-Audit-Log-Reason': encodeURIComponent('Canal de avaliação por print do inventário') };

const guia = {
  title: '📸 Avaliação por print do inventário',
  color: 0x3f72d8,
  description: [
    'Descubra quanto valem os seus raros enviando um print do seu **inventário**. O bot lê o print e soma os valores da tabela do **Império Habblet**.',
    '',
    '**Como fazer**',
    '**1.** No Habblet, abra o seu **inventário** na aba de móveis.',
    '**2.** Tire um print **só do inventário**, no computador: `Win + Shift + S` (Windows) ou `Cmd + Shift + 4` (Mac). Os números de quantidade têm de aparecer.',
    '**3.** Envie o print **aqui neste canal**. Em até um minuto o bot responde com os raros e o **valor estimado**.',
    '**4.** Clique em **🧮 Conferir e salvar no /avaliar**: corrija o que for preciso e clique em **✅ Calcular** para salvar no seu **`/patrimonio`**.',
    '',
    '**Dicas**',
    '• Inventário com várias páginas? Envie **um print por página** e clique em **Conferir** em cada resposta: os raros vão somando na mesma lista.',
    '• Fotos da tela tiradas com o celular costumam sair borradas e o bot erra mais. Prefira o print do computador.',
    '• O valor é uma **estimativa automática**. Para uma avaliação feita pela Staff, use **`/avaliar_manual`**.',
    '• Limite: 5 prints por pessoa a cada 24 horas, de até 5 MB cada.',
  ].join('\n'),
  footer: { text: 'Império Habblet · valores da tabela /preco' },
};

const categoria = await api(`/channels/${RAROS}`);
const canais = await api(`/guilds/${GUILD}/channels`);
if (canais.some((c) => c.name === NOME)) { console.log('O canal já existe.'); process.exit(0); }
const roles = await api(`/guilds/${GUILD}/roles`);
const botRole = roles.find((r) => r.tags?.bot_id === process.env.DISCORD_CLIENT_ID);
const overwrites = (categoria.permission_overwrites ?? []).map((o) => ({ ...o }));
const juntar = (id, bits) => {
  const o = overwrites.find((x) => x.id === id);
  if (o) { o.allow = String(BigInt(o.allow) | bits); o.deny = String(BigInt(o.deny) & ~bits); }
  else overwrites.push({ id, type: 0, allow: String(bits), deny: '0' });
};
for (const r of MEMBROS) juntar(r, VIEW | SEND | ATTACH | HISTORY);
if (botRole) juntar(botRole.id, VIEW | SEND | EMBED | ATTACH | HISTORY);
console.log(`Criar ${NOME} em ${categoria.name}: permissões da categoria + membros podem enviar imagens.`);
if (process.argv[2] !== '--aplicar') process.exit(0);

const canal = await api(`/guilds/${GUILD}/channels`, { method: 'POST', headers: reason, body: JSON.stringify({ name: NOME, type: 0, parent_id: RAROS, topic: TOPICO, permission_overwrites: overwrites, rate_limit_per_user: 30 }) });
console.log('Canal criado:', canal.id);
const msg = await api(`/channels/${canal.id}/messages`, { method: 'POST', body: JSON.stringify({ embeds: [guia], allowed_mentions: { parse: [] } }) });
try { await api(`/channels/${canal.id}/pins/${msg.id}`, { method: 'PUT', headers: reason }); console.log('Explicação fixada.'); }
catch { console.log('Explicação publicada (não consegui fixar).'); }
// O bot lê o canal a partir do /setup: grava já na base do servidor oficial (vale após reiniciar o bot).
const db = new DatabaseSync(process.env.DATABASE_PATH);
db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('room_reader_channel_id', canal.id);
db.close();
console.log('canal_prints gravado no /setup.');
