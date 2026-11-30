/**
 * Cria o canal "💰┇avaliação-de-inventário" na categoria RAROS do servidor oficial, com as mesmas
 * permissões da categoria, e fixa nele a explicação do /avaliar.
 *
 *   node --env-file=.env --env-file=.env.oficial scripts/criar-canal-avaliacao.mjs            → mostra o plano
 *   node --env-file=.env --env-file=.env.oficial scripts/criar-canal-avaliacao.mjs --aplicar  → cria o canal
 *   node --env-file=.env --env-file=.env.oficial scripts/criar-canal-avaliacao.mjs --atualizar → reescreve a explicação fixada e o tópico
 */
const GUILD = process.env.DISCORD_GUILD_ID;
const RAROS = '1514694313345552604';
const NOME = '💰┇avaliação-de-inventário';
const TOPICO = 'Descubra quanto vale o seu inventário: use /avaliar com o raro e a quantidade, repita para cada raro e clique em ✅ Calcular. Evolução em /patrimonio.';
const COR = 0x3f72d8;
const VIEW = 1n << 10n, SEND = 1n << 11n, EMBED = 1n << 14n, ATTACH = 1n << 15n, HISTORY = 1n << 16n;

const h = { authorization: `Bot ${process.env.DISCORD_TOKEN}`, 'content-type': 'application/json' };
const api = async (path, init = {}) => {
  const res = await fetch(`https://discord.com/api/v10${path}`, { ...init, headers: { ...h, ...(init.headers ?? {}) } });
  if (!res.ok && res.status !== 204) throw new Error(`${init.method ?? 'GET'} ${path} → ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
};
const reason = { 'X-Audit-Log-Reason': encodeURIComponent('Canal de avaliação de inventário (/avaliar)') };

const guia = {
  title: '💰 Avaliação de inventário',
  color: COR,
  description: [
    'Descubra quanto vale o seu inventário com os valores da tabela do **Império Habblet**.',
    '',
    '**Como avaliar**',
    '**1.** Digite **`/avaliar`** e comece a escrever o nome do raro. **Escolha o raro na lista** que aparece.',
    '**2.** No campo **`quantidade`**, digite quantas unidades você tem e aperte **Enter**. (Se deixar vazio, abre uma caixa para digitar.)',
    '**3.** Faça **`/avaliar`** de novo para o próximo raro, e assim por diante. Tudo vai para a mesma lista.',
    '**4.** Terminou? Clique em **✅ Calcular**. O total aparece aqui no canal e fica salvo no seu **`/patrimonio`**.',
    '',
    '**Dicas**',
    '• Errou um item? Use **Remover um item da lista** ou **🗑️ Limpar** no seu painel.',
    '• A lista fica guardada até você calcular: pode continuar depois.',
    '• **`/patrimonio`** mostra quanto o seu inventário valeu nas últimas avaliações.',
    '• Tem itens que não estão na tabela? Use **`/avaliar_manual`** com um print e a staff avalia para você.',
  ].join('\n'),
  footer: { text: 'Império Habblet · valores da tabela /preco' },
};

const categoria = await api(`/channels/${RAROS}`).catch((err) => {
  throw new Error(`O bot não consegue ver a categoria RAROS. Dê ao cargo do bot acesso a ela antes de continuar.\n${err.message}`);
});
const canais = await api(`/guilds/${GUILD}/channels`);
const existente = canais.find((c) => c.name === NOME);
if (existente) {
  if (process.argv[2] !== '--atualizar') {
    console.log('O canal já existe:', existente.id, '(use --atualizar para reescrever a explicação)');
    process.exit(0);
  }
  await api(`/channels/${existente.id}`, { method: 'PATCH', headers: reason, body: JSON.stringify({ topic: TOPICO }) });
  const pins = await api(`/channels/${existente.id}/pins`);
  const lista = Array.isArray(pins) ? pins : (pins.items ?? []).map((i) => i.message);
  const minha = lista.find((m) => m.author?.id === process.env.DISCORD_CLIENT_ID && m.embeds?.[0]?.title === guia.title);
  if (!minha) throw new Error('Não encontrei a explicação fixada do bot neste canal');
  await api(`/channels/${existente.id}/messages/${minha.id}`, { method: 'PATCH', body: JSON.stringify({ embeds: [guia] }) });
  console.log('Tópico e explicação atualizados:', existente.id, minha.id);
  process.exit(0);
}
const roles = await api(`/guilds/${GUILD}/roles`);
const botRole = roles.find((r) => r.tags?.bot_id === process.env.DISCORD_CLIENT_ID);
if (!botRole) throw new Error('Cargo do bot não encontrado');

// Mesmas permissões da categoria RAROS, e o bot pode ver e escrever (só o que ele próprio já tem).
const overwrites = (categoria.permission_overwrites ?? []).filter((o) => o.id !== botRole.id);
overwrites.push({ id: botRole.id, type: 0, allow: String(VIEW | SEND | EMBED | ATTACH | HISTORY), deny: '0' });

console.log(`Criar ${NOME} em ${categoria.name} com ${overwrites.length} permissões (as da categoria + o bot).`);
if (process.argv[2] !== '--aplicar') process.exit(0);

const canal = await api(`/guilds/${GUILD}/channels`, {
  method: 'POST', headers: reason,
  body: JSON.stringify({ name: NOME, type: 0, parent_id: RAROS, topic: TOPICO, permission_overwrites: overwrites }),
});
console.log('Canal criado:', canal.id);
const msg = await api(`/channels/${canal.id}/messages`, { method: 'POST', body: JSON.stringify({ embeds: [guia], allowed_mentions: { parse: [] } }) });
try {
  await api(`/channels/${canal.id}/pins/${msg.id}`, { method: 'PUT', headers: reason });
  console.log('Explicação publicada e fixada:', msg.id);
} catch (err) {
  console.log('Explicação publicada, mas o bot não tem permissão para a fixar; fixe-a à mão.', msg.id);
}
