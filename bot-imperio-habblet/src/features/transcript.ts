import type { Collection, GuildTextBasedChannel, Message } from 'discord.js';
import { escapeHtml, formatDate } from '../lib/format.js';

export interface TranscriptAttachment {
  name: string;
  url: string;
  isImage: boolean;
  /** Imagem embutida em base64, para sobreviver à expiração dos links do Discord. */
  dataUri?: string;
}

export interface TranscriptMessage {
  id: string;
  authorId: string;
  authorTag: string;
  authorIsBot: boolean;
  createdAt: number;
  content: string;
  embeds: string[];
  attachments: TranscriptAttachment[];
}

export interface TranscriptData {
  ticketNumber: string;
  category: string;
  openerTag: string;
  openerId: string;
  openedAt: number;
  closedAt: number;
  closedByTag: string;
  staff: string[];
  messages: TranscriptMessage[];
  timeZone: string;
}

const CDN_HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net']);
const IMAGE_MAX_BYTES = 1_500_000;
export const INLINE_BUDGET_BYTES = 6_000_000;

function toTranscriptMessage(message: Message): TranscriptMessage {
  return {
    id: message.id,
    authorId: message.author.id,
    authorTag: message.author.tag,
    authorIsBot: message.author.bot,
    createdAt: message.createdTimestamp,
    content: message.cleanContent,
    embeds: message.embeds
      .map((e) => [e.title, e.description, ...e.fields.map((f) => `${f.name}: ${f.value}`)].filter(Boolean).join('\n'))
      .filter(Boolean),
    attachments: message.attachments.map((a) => ({
      name: a.name,
      url: a.url,
      isImage: Boolean(a.contentType?.startsWith('image/')),
    })),
  };
}

/** Lê a conversa toda, da mensagem mais antiga para a mais recente. */
export async function fetchAllMessages(channel: GuildTextBasedChannel): Promise<TranscriptMessage[]> {
  const all: Message[] = [];
  let before: string | undefined;
  for (;;) {
    const page: Collection<string, Message> = await channel.messages.fetch({ limit: 100, before, cache: false });
    if (page.size === 0) break;
    all.push(...page.values());
    before = page.last()?.id;
    if (page.size < 100) break;
  }
  return all.reverse().map(toTranscriptMessage);
}

/** Embute as imagens até ao limite de tamanho. As restantes ficam como link. */
export async function inlineImages(messages: TranscriptMessage[], budget = INLINE_BUDGET_BYTES): Promise<void> {
  let used = 0;
  for (const attachment of messages.flatMap((m) => m.attachments)) {
    if (!attachment.isImage || used >= budget) continue;
    try {
      if (!CDN_HOSTS.has(new URL(attachment.url).hostname)) continue;
      const response = await fetch(attachment.url, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) continue;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > IMAGE_MAX_BYTES || used + bytes.length > budget) continue;
      const type = (response.headers.get('content-type') ?? '').split(';')[0]!.trim();
      if (!/^image\/(png|jpeg|gif|webp)$/.test(type)) continue;
      attachment.dataUri = `data:${type};base64,${bytes.toString('base64')}`;
      used += bytes.length;
    } catch {
      // A imagem fica apenas como link; o transcript não pode falhar por causa dela.
    }
  }
}

function renderAttachment(a: TranscriptAttachment): string {
  const name = escapeHtml(a.name);
  const url = escapeHtml(a.url);
  const link = /^https?:\/\//.test(a.url) ? `<a href="${url}" rel="noreferrer">📎 ${name}</a>` : `📎 ${name}`;
  return a.dataUri ? `<figure><img src="${escapeHtml(a.dataUri)}" alt="${name}"><figcaption>${link}</figcaption></figure>` : `<p class="file">${link}</p>`;
}

export function renderTranscriptHtml(data: TranscriptData): string {
  const date = (ms: number) => escapeHtml(formatDate(ms, data.timeZone));
  const rows = data.messages.map((m) => `
    <article class="${m.authorIsBot ? 'bot' : ''}">
      <header><strong>${escapeHtml(m.authorTag)}</strong>${m.authorIsBot ? ' <span class="tag">BOT</span>' : ''} <time>${date(m.createdAt)}</time></header>
      ${m.content ? `<p>${escapeHtml(m.content).replace(/\n/g, '<br>')}</p>` : ''}
      ${m.embeds.map((e) => `<blockquote>${escapeHtml(e).replace(/\n/g, '<br>')}</blockquote>`).join('')}
      ${m.attachments.map(renderAttachment).join('')}
    </article>`).join('');
  return `<!doctype html>
<html lang="pt">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>Ticket #${escapeHtml(data.ticketNumber)}</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;background:#1e1f22;color:#dbdee1;margin:0;padding:16px}
main{max-width:860px;margin:auto}
h1{font-size:22px;margin:0 0 12px}
dl{display:grid;grid-template-columns:max-content 1fr;gap:4px 16px;background:#2b2d31;padding:14px;border-radius:8px;margin:0 0 20px}
dt{color:#949ba4}dd{margin:0;overflow-wrap:anywhere}
article{padding:10px 4px;border-top:1px solid #35373c}
article p{margin:4px 0;overflow-wrap:anywhere}
time{color:#949ba4;font-size:12px;margin-left:6px}
.tag{background:#5865f2;color:#fff;font-size:10px;padding:1px 4px;border-radius:3px}
blockquote{margin:6px 0;padding:6px 10px;border-left:3px solid #c9a227;background:#2b2d31;overflow-wrap:anywhere}
img{max-width:100%;max-height:420px;border-radius:6px;display:block}
figure{margin:8px 0}figcaption{font-size:12px}
a{color:#00a8fc}
</style>
</head>
<body><main>
<h1>Ticket #${escapeHtml(data.ticketNumber)}</h1>
<dl>
<dt>Categoria</dt><dd>${escapeHtml(data.category)}</dd>
<dt>Aberto por</dt><dd>${escapeHtml(data.openerTag)} (${escapeHtml(data.openerId)})</dd>
<dt>Aberto em</dt><dd>${date(data.openedAt)}</dd>
<dt>Staff que participou</dt><dd>${data.staff.length ? data.staff.map(escapeHtml).join(', ') : '—'}</dd>
<dt>Fechado por</dt><dd>${escapeHtml(data.closedByTag)}</dd>
<dt>Fechado em</dt><dd>${date(data.closedAt)}</dd>
<dt>Mensagens</dt><dd>${data.messages.length}</dd>
</dl>
${rows}
</main></body>
</html>
`;
}
