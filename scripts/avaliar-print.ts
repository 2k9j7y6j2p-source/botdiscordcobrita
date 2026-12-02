/**
 * Avalia à mão um print já enviado no canal de avaliação por print (por exemplo, um enviado antes de o
 * bot estar ligado) e responde a essa mensagem com o mesmo cartão do bot.
 *   npx tsx --env-file=.env --env-file=.env.oficial scripts/avaliar-print.ts <canal> <mensagem> [resposta a editar]
 */
import { readFileSync } from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';
import { REST, Routes, type APIMessage } from 'discord.js';
import { openDb } from '../src/db.js';
import { calcularQuarto, cartaoQuarto, catalogoParaIa } from '../src/features/roomReader.js';
import { lerQuarto } from '../src/integrations/roomVision.js';
import { Settings } from '../src/settings.js';

const [canal, mensagem, editar] = process.argv.slice(2);
if (!canal || !mensagem) throw new Error('Uso: avaliar-print.ts <canal> <mensagem | arquivo.png:idDoAutor> [resposta a editar]');
const env = process.env;
const rest = new REST().setToken(env.DISCORD_TOKEN!);
// Um print guardado localmente (arquivo.png:idDoAutor) serve quando a mensagem original já foi apagada.
let msg: { id: string; author: { id: string } }, data: Buffer, tipo: string;
if (mensagem.includes('.png:')) {
  const [arquivo, autor] = mensagem.split(':');
  data = readFileSync(arquivo!); tipo = 'image/png'; msg = { id: 'local', author: { id: autor! } };
} else {
  const m = await rest.get(Routes.channelMessage(canal, mensagem)) as APIMessage & { message_snapshots?: { message: { attachments: APIMessage['attachments'] } }[] };
  const anexos = [...m.attachments, ...(m.message_snapshots ?? []).flatMap((s) => s.message.attachments)];
  const img = anexos.find((a) => /^image\/(png|jpeg|webp|gif)/.test(a.content_type ?? ''));
  if (!img) throw new Error('A mensagem não tem imagem');
  data = Buffer.from(await (await fetch(img.url)).arrayBuffer()); tipo = img.content_type!.split(';')[0]!; msg = m;
}
const db = openDb(env.DATABASE_PATH!);
const t0 = Date.now();
const leitura = await lerQuarto(new Anthropic(), catalogoParaIa(db), { data, mediaType: tipo as 'image/png' });
const r = calcularQuarto(db, leitura);
const id = Number(db.prepare('INSERT INTO quarto_leituras (user_id, message_id, itens, total, criado_em) VALUES (?, ?, ?, ?, ?)')
  .run(msg.author.id, msg.id, JSON.stringify(r.linhas.map((l) => ({ k: l.item_key, q: l.quantidade + l.lote1 }))), r.total, Date.now()).lastInsertRowid);
const cartao = cartaoQuarto({ settings: new Settings(db) }, r, id, msg.author.id);
const corpo = { embeds: cartao.embeds.map((e) => e.toJSON()), components: cartao.components.map((c) => c.toJSON()), allowed_mentions: { parse: [] } };
if (editar) await rest.patch(Routes.channelMessage(canal, editar), { body: corpo });
else await rest.post(Routes.channelMessages(canal), { body: msg.id === 'local' ? corpo : { ...corpo, message_reference: { message_id: msg.id, fail_if_not_exists: false } } });
console.log(`respondido em ${Math.round((Date.now() - t0) / 1000)}s; ${r.linhas.length} tipos, total ${r.total}`);
for (const l of r.linhas) console.log(`  ${l.quantidade}× ${l.item} (${l.confianca}) = ${l.subtotal}`);
console.log('não identificados:', r.naoIdentificados.join(' | ') || '—', '| aviso:', r.aviso ?? '—');
db.close();
