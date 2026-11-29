/**
 * Canal 📸┇avaliar-por-print: os membros veem e leem, mas só a Staff (cargos de Staff do /setup) envia prints.
 * Também reescreve a explicação fixada.
 *   node --env-file=.env --env-file=.env.oficial scripts/canal-prints-so-staff.mjs
 */
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(process.env.DATABASE_PATH, { readOnly: true });
const cfg = Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map((r) => [r.key, r.value]));
db.close();
const CANAL = cfg.room_reader_channel_id, STAFF = (cfg.staff_role_ids ?? '').split(',').filter(Boolean);
if (!CANAL) throw new Error('canal_prints não configurado');
const MEMBROS = ['1514262987991548076', '1514284171588014241'];
const VIEW = 1n << 10n, SEND = 1n << 11n, EMBED = 1n << 14n, ATTACH = 1n << 15n, HISTORY = 1n << 16n, THREADS = (1n << 35n) | (1n << 36n) | (1n << 38n);
const h = { authorization: `Bot ${process.env.DISCORD_TOKEN}`, 'content-type': 'application/json' };
const api = async (path, init = {}) => {
  const res = await fetch(`https://discord.com/api/v10${path}`, { ...init, headers: { ...h, ...(init.headers ?? {}) } });
  if (!res.ok && res.status !== 204) throw new Error(`${init.method ?? 'GET'} ${path} → ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
};
const reason = { 'X-Audit-Log-Reason': encodeURIComponent('Avaliação por print: só a Staff envia') };
for (const r of MEMBROS) await api(`/channels/${CANAL}/permissions/${r}`, { method: 'PUT', headers: reason, body: JSON.stringify({ type: 0, allow: String(VIEW | HISTORY), deny: String(SEND | ATTACH | THREADS) }) });
for (const r of STAFF) await api(`/channels/${CANAL}/permissions/${r}`, { method: 'PUT', headers: reason, body: JSON.stringify({ type: 0, allow: String(VIEW | HISTORY | SEND | ATTACH | EMBED), deny: '0' }) });
console.log(`Permissões: ${MEMBROS.length} cargos de membros só leem; ${STAFF.length} cargos de Staff enviam.`);
await api(`/channels/${CANAL}`, { method: 'PATCH', headers: reason, body: JSON.stringify({ topic: 'A Staff envia aqui o print do inventário de um membro, com o @ dele: o bot mostra os raros e o valor estimado. 1 print por membro por dia.' }) });
const guia = {
  title: '📸 Avaliação por print do inventário',
  color: 0x3f72d8,
  description: [
    'Quer saber quanto valem os seus raros? Peça a alguém da **Staff**: o bot lê o print do seu **inventário** e soma os valores da tabela do **Império Habblet**.',
    '',
    '**Para a Staff**',
    '**1.** Peça ao membro um print **só do inventário**, tirado no computador (`Win + Shift + S` ou `Cmd + Shift + 4`), com todos os ícones já carregados.',
    '**2.** Envie o print **aqui**, escrevendo na mesma mensagem **quem é o membro**: o **@** dele, o nome no Discord ou o nick do Habblet.',
    '**3.** Em até um minuto o bot responde com os raros e o **valor estimado**, e o valor **já fica salvo no `/patrimonio` do membro**.',
    '',
    '**Para o membro avaliado**',
    '• O valor já está no seu **`/patrimonio`**. Viu algum raro errado? Clique em **🧮 Conferir e salvar no /avaliar**, corrija e clique em **✅ Calcular** para salvar o valor corrigido. Só o membro avaliado pode usar esse botão.',
    '',
    '**Regras**',
    '• Só a Staff e os ADMs enviam prints neste canal.',
    '• **1 print por membro a cada 24 horas.**',
    '• O número cinzento em baixo de cada quadrado é o **lote** do LTD, não a quantidade.',
    '• O valor é uma **estimativa automática**. Para uma avaliação feita pela Staff, use **`/avaliar_manual`**.',
  ].join('\n'),
  footer: { text: 'Império Habblet · valores da tabela /preco' },
};
const pins = await api(`/channels/${CANAL}/pins`);
const lista = Array.isArray(pins) ? pins : (pins.items ?? []).map((i) => i.message);
const minha = lista.find((m) => m.author?.id === process.env.DISCORD_CLIENT_ID && m.embeds?.[0]?.title === guia.title);
if (!minha) throw new Error('Explicação fixada não encontrada');
await api(`/channels/${CANAL}/messages/${minha.id}`, { method: 'PATCH', body: JSON.stringify({ embeds: [guia] }) });
console.log('Tópico e explicação fixada atualizados.');
