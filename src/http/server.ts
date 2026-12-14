import { createHash, createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuditLog } from '../audit.js';
import type { PanelAnnouncement, PanelAnnouncementResult } from '../features/announcements.js';
import { cleanChatText, hasChatMedia, type AppChat, type AppChatVoice } from '../features/appChat.js';
import type { AppPrivate, PrivErro } from '../features/appPrivate.js';
import type { AppFotos } from '../features/appFotos.js';
import { AppVoz } from '../features/appVoz.js';
import { marcaImagem, type AppImagens } from '../features/appImagens.js';
import { VOZ_HTML, VOZ_JS } from './vozPage.js';
import type { Db } from '../db.js';
import { safeUrl } from '../lib/format.js';
import { safeEqual, verifySignature } from '../lib/signature.js';
import { SETTINGS, type Settings } from '../settings.js';
import { PANEL_SCRIPT, THEME_SCRIPT } from './panelScript.js';
import { announceableChannels, renderLogin, renderSettings, renderTranscriptList, type DirectoryData, type SettingsView } from './views.js';
import { USERSCRIPTS, fetchUserscript, renderScriptPage } from './scriptPage.js';

export { announceableChannels };

export interface GuildDirectory {
  load(): Promise<DirectoryData>;
}

export const siteEventSchema = z.object({
  id: z.string().min(1).max(200),
  type: z.string().min(1).max(100),
  data: z.object({ id: z.union([z.string().min(1), z.number()]).transform(String).optional() }).loose().default({}),
});
export type SiteEvent = z.infer<typeof siteEventSchema>;

export interface ServerOptions {
  db: Db;
  settings: Settings;
  audit: Pick<AuditLog, 'log' | 'error'>;
  directory: GuildDirectory;
  adminPassword: string;
  sessionSecret: string;
  webhookSecret?: string;
  trustProxy: boolean;
  cookieSecure: boolean;
  onSiteEvent: (event: SiteEvent) => Promise<void>;
  onSettingsChanged: () => Promise<void>;
  isDiscordReady: () => boolean;
  /** Pasta onde ficam as conversas dos tickets fechados (só no painel, com sessão). */
  transcriptsDir?: string;
  /** Pasta onde ficam as imagens enviadas pelo painel (servidas em /media). */
  uploadsDir?: string;
  /** Publica um anúncio geral nos canais escolhidos no painel. */
  announce?: (input: PanelAnnouncement) => Promise<PanelAnnouncementResult[]>;
  /** 📢 Botão do painel: manda o aviso de atualização no canal de atualizações. */
  enviarAtualizacao?: (texto: string | null) => Promise<{ ok: true; url: string } | { ok: false; erro: string }>;
  /** Chat do app (Script do VINIPETTER). */
  appChat?: AppChat;
  /** Chat de voz do app: quem está no canal de voz do Discord e o convite para entrar. */
  appChatVoice?: () => Promise<AppChatVoice | null>;
  /** Chats privados do app (quem vinculou pelo /vincular). */
  appPrivate?: AppPrivate;
  appFotos?: AppFotos;
  appVoz?: AppVoz;
  appImagens?: AppImagens;
}

export interface AnnouncementValidation {
  input: PanelAnnouncement;
  errors: Record<string, string>;
}

export function validateAnnouncement(form: URLSearchParams, directory: DirectoryData, settings: Settings): AnnouncementValidation {
  const allowed = new Set(announceableChannels(directory, settings).map((c) => c.id));
  const roles = new Set(directory.roles.map((r) => r.id));
  const text = (key: string) => (form.get(key) ?? '').replace(/\r\n/g, '\n').trim();
  const input: PanelAnnouncement = {
    channelIds: [...new Set(form.getAll('a_channels'))],
    title: text('a_title'),
    body: text('a_body'),
    quantity: text('a_quantity'),
    extra: text('a_extra'),
    imageUrl: text('a_image'),
    mention: text('a_mention'),
  };
  const errors: Record<string, string> = {};
  if (input.channelIds.length === 0) errors.a_channels = 'Escolha pelo menos um canal.';
  else if (input.channelIds.some((id) => !allowed.has(id))) errors.a_channels = 'Há um canal que não pode receber anúncios.';
  if (!input.title) errors.a_title = 'Escreva o título.';
  else if (input.title.length > 256) errors.a_title = 'Máximo de 256 caracteres.';
  if (!input.body) errors.a_body = 'Escreva a mensagem.';
  else if (input.body.length > 4000) errors.a_body = 'Máximo de 4000 caracteres.';
  if (input.quantity.length > 100) errors.a_quantity = 'Máximo de 100 caracteres.';
  if (input.extra.length > 1024) errors.a_extra = 'Máximo de 1024 caracteres.';
  if (input.imageUrl && !safeUrl(input.imageUrl)) errors.a_image = 'Imagem inválida. Envie o arquivo de novo.';
  if (input.mention && !['everyone', 'here'].includes(input.mention) && !roles.has(input.mention)) errors.a_mention = 'Menção inválida.';
  return { input, errors };
}

const LOGO = (() => {
  try {
    return readFileSync(new URL('../../assets/avatar-coroa-512.jpg', import.meta.url));
  } catch {
    return null;
  }
})();

const UPLOAD_MAX = 8 * 1024 * 1024;
const MEDIA_NAME = /^[a-f0-9]{16}\.(png|jpg|gif|webp)$/;
const TRANSCRIPT_NAME = /^ticket-\d{4,}\.html$/;
const MEDIA_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

/** Reconhece a imagem pelos primeiros bytes (não confia no tipo enviado pelo navegador). */
export function imageExtension(data: Buffer): 'png' | 'jpg' | 'gif' | 'webp' | null {
  if (data.length < 12) return null;
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'jpg';
  if (data.toString('ascii', 0, 4) === 'GIF8') return 'gif';
  if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

const COOKIE = 'imperio_admin';
const SESSION_MS = 12 * 60 * 60_000;
const LOGIN_MAX_FAILS = 5;
const LOGIN_WINDOW_MS = 15 * 60_000;

function hmac(secret: string, value: string): string {
  return createHmac('sha256', secret).update(value).digest('base64url');
}

export function createSession(secret: string, nowMs = Date.now()): string {
  const payload = `${nowMs + SESSION_MS}.${randomBytes(16).toString('base64url')}`;
  return `${payload}.${hmac(secret, payload)}`;
}

export function isValidSession(secret: string, token: string | undefined, nowMs = Date.now()): boolean {
  if (!token) return false;
  const cut = token.lastIndexOf('.');
  if (cut < 0) return false;
  const payload = token.slice(0, cut);
  if (!safeEqual(hmac(secret, payload), token.slice(cut + 1))) return false;
  const expires = Number(payload.split('.')[0]);
  return Number.isFinite(expires) && expires > nowMs;
}

function readCookie(request: FastifyRequest, name: string): string | undefined {
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return undefined;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export interface ValidationResult {
  values: Record<string, string>;
  errors: Record<string, string>;
}

/** Só aceita canais e cargos que existem de facto no servidor. */
export function validateSettings(form: URLSearchParams, directory: DirectoryData): ValidationResult {
  const values: Record<string, string> = {};
  const errors: Record<string, string> = {};
  const textChannels = new Set(directory.channels.filter((c) => c.type === 'text').map((c) => c.id));
  const categories = new Set(directory.channels.filter((c) => c.type === 'category').map((c) => c.id));
  const voiceChannels = new Set(directory.channels.filter((c) => c.type === 'voice').map((c) => c.id));
  const roles = new Set(directory.roles.map((r) => r.id));

  for (const def of SETTINGS) {
    const raw = (form.get(def.key) ?? '').replace(/\r\n/g, '\n').trim();
    switch (def.kind) {
      case 'channel':
        if (raw && !textChannels.has(raw)) errors[def.key] = 'Canal inválido.';
        values[def.key] = raw;
        break;
      case 'category':
        if (raw && !categories.has(raw)) errors[def.key] = 'Categoria inválida.';
        values[def.key] = raw;
        break;
      case 'voice':
        if (raw && !voiceChannels.has(raw)) errors[def.key] = 'Canal de voz inválido.';
        values[def.key] = raw;
        break;
      case 'role':
        if (raw && !roles.has(raw)) errors[def.key] = 'Cargo inválido.';
        values[def.key] = raw;
        break;
      case 'roles': {
        const list = [...new Set(form.getAll(def.key))];
        if (list.some((id) => !roles.has(id))) errors[def.key] = 'Cargo inválido.';
        values[def.key] = list.join(',');
        break;
      }
      case 'channels': {
        const list = [...new Set(form.getAll(def.key))];
        if (list.some((id) => !textChannels.has(id))) errors[def.key] = 'Canal inválido.';
        values[def.key] = list.join(',');
        break;
      }
      case 'categories': {
        const list = [...new Set(form.getAll(def.key))];
        if (list.some((id) => !categories.has(id))) errors[def.key] = 'Categoria inválida.';
        values[def.key] = list.join(',');
        break;
      }
      case 'image':
        if (raw && !safeUrl(raw)) errors[def.key] = 'Imagem inválida. Envie o arquivo de novo.';
        values[def.key] = raw;
        break;
      case 'url':
        if (raw && !safeUrl(raw)) errors[def.key] = 'Indica um link http(s) válido.';
        values[def.key] = raw;
        break;
      case 'color':
        if (!/^#[0-9a-fA-F]{6}$/.test(raw)) errors[def.key] = 'Usa o formato #RRGGBB.';
        values[def.key] = raw;
        break;
      case 'toggle':
        values[def.key] = raw === '1' ? '1' : '';
        break;
      case 'number': {
        if (raw === '') {
          values[def.key] = def.default;
          break;
        }
        const n = Number(raw);
        if (!/^\d+$/.test(raw) || n < (def.min ?? 0) || (def.max !== undefined && n > def.max)) {
          errors[def.key] = `Indica um número inteiro entre ${def.min ?? 0} e ${def.max ?? '∞'}.`;
        }
        values[def.key] = raw;
        break;
      }
      default:
        if (def.max && raw.length > def.max) errors[def.key] = `Máximo de ${def.max} caracteres.`;
        values[def.key] = raw;
    }
  }
  return { values, errors };
}

export function buildServer(options: ServerOptions): FastifyInstance {
  const { db, settings, audit, directory } = options;
  const app = Fastify({ logger: false, bodyLimit: 512 * 1024, trustProxy: options.trustProxy });
  const loginFails = new Map<string, { count: number; first: number }>();

  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
  app.addContentTypeParser(/^image\//, { parseAs: 'buffer', bodyLimit: UPLOAD_MAX }, (_req, body, done) => done(null, body));
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => done(null, new URLSearchParams(body as string)));

  app.addHook('onSend', async (request, reply) => {
    if (!request.url.startsWith('/admin')) return;
    void reply.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; img-src 'self' https: data: blob:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    void reply.header('X-Content-Type-Options', 'nosniff');
    void reply.header('Referrer-Policy', 'no-referrer');
    void reply.header('Cache-Control', 'no-store');
  });

  app.get('/health', async () => ({ status: 'ok', discord: options.isDiscordReady() }));

  // --- 🎙 Voz própria do chat do app: a janelinha (só ela pode usar o microfone) e os sinais entre as pessoas ---
  if (options.appVoz) {
    const voz = options.appVoz;
    const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
    const jsonDe = (raw: unknown): Record<string, unknown> => {
      try { const v = JSON.parse(Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw ?? '')) as unknown; return v && typeof v === 'object' ? v as Record<string, unknown> : {}; } catch { return {}; }
    };
    const cabecalhos = (reply: FastifyReply) => reply
      .header('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; media-src 'self' blob:; base-uri 'none'; frame-ancestors 'none'")
      .header('Permissions-Policy', 'microphone=(self)')
      .header('Referrer-Policy', 'no-referrer')
      .header('X-Content-Type-Options', 'nosniff');
    app.get('/voz', async (_request, reply) => cabecalhos(reply).type('text/html; charset=utf-8').header('Cache-Control', 'no-store').send(VOZ_HTML));
    app.get('/voz.js', async (_request, reply) => cabecalhos(reply).type('application/javascript; charset=utf-8').header('Cache-Control', 'public, max-age=300').send(VOZ_JS));
    app.post('/voz-api/entrar', async (request, reply) => {
      const r = voz.entrar(jsonDe(request.body).ticket);
      if (!r.ok) return reply.code(r.erro === 'cheia' ? 409 : 403).send({ erro: r.erro });
      const nomeSala = r.sala === 'geral' ? '# geral' : `🔒 ${options.appPrivate?.nomeGrupo(Number(r.sala.slice(1))) ?? 'canal privado'}`;
      return reply.header('Cache-Control', 'no-store').send({ ...r, ok: undefined, nomeSala, ice: ICE });
    });
    app.post('/voz-api/sinal', async (request, reply) => {
      const b = jsonDe(request.body);
      const r = voz.sinal(b.sessao, b.para, b.tipo, b.dados);
      return r.ok ? reply.send({ ok: true }) : reply.code(r.erro === 'sessao' ? 404 : 400).send({ erro: r.erro });
    });
    app.get('/voz-api/eventos', async (request, reply) => {
      const r = voz.eventos((request.query as { s?: string }).s);
      return r.ok ? reply.header('Cache-Control', 'no-store').send({ participantes: r.participantes, sinais: r.sinais }) : reply.code(404).send({ erro: r.erro });
    });
    app.post('/voz-api/sair', async (request, reply) => { voz.sair(jsonDe(request.body).sessao); return reply.send({ ok: true }); });
  }

  // --- Página pública do Assistente de Construção (userscript) ---
  const scriptPage = renderScriptPage();
  for (const path of ['/assistente', '/instalar', '/script']) {
    app.get(path, async (_request, reply) => reply.type('text/html; charset=utf-8').header('Cache-Control', 'public, max-age=300').send(scriptPage));
  }
  // O próprio userscript, buscado ao vivo no repositório (Tampermonkey instala e atualiza por aqui).
  for (const name of Object.keys(USERSCRIPTS)) app.get(`/${name}`, async (request, reply) => {
    const base = `${request.protocol}://${request.host}`;
    const code = await fetchUserscript(name, base);
    if (!code) return reply.code(502).type('text/plain; charset=utf-8').send('Não foi possível obter o script agora. Tente novamente daqui a pouco.');
    return reply.type('text/javascript; charset=utf-8').header('Cache-Control', 'public, max-age=300').send(code);
  });

  // Imagens enviadas pelo painel: públicas, porque o Discord precisa de as abrir para mostrar nos embeds.
  const uploadsDir = options.uploadsDir ?? join('data', 'uploads');
  app.get('/media/:file', async (request, reply) => {
    const { file } = request.params as { file: string };
    if (!MEDIA_NAME.test(file)) return reply.code(404).send({ error: 'not_found' });
    try {
      const data = readFileSync(join(uploadsDir, file));
      return reply
        .type(MEDIA_TYPES[file.split('.')[1]!]!)
        .header('Cache-Control', 'public, max-age=31536000, immutable')
        .header('X-Content-Type-Options', 'nosniff')
        .send(data);
    } catch {
      return reply.code(404).send({ error: 'not_found' });
    }
  });

  // Logótipo e script do painel, servidos do próprio bot (nada vem de links externos).
  app.get('/admin/logo.jpg', async (_request, reply) => {
    if (!LOGO) return reply.code(404).send();
    return reply.type('image/jpeg').header('Cache-Control', 'public, max-age=86400').send(LOGO);
  });
  app.get('/admin/painel.js', async (_request, reply) => reply.type('text/javascript; charset=utf-8').send(PANEL_SCRIPT));
  app.get('/admin/tema.js', async (_request, reply) => reply.type('text/javascript; charset=utf-8').send(THEME_SCRIPT));

  // --- Chat do app (Script do VINIPETTER) ---
  // Quem chama é o ajudante do chat no Tampermonkey (GM_xmlhttpRequest), por isso não precisa de CORS.
  if (options.appChat) {
    const chat = options.appChat;
    app.get('/app-chat/mensagens', async (request, reply) => {
      const desde = Number((request.query as { desde?: string }).desde ?? 0);
      const conta = options.appPrivate?.conta(request.headers['x-app-token']);
      const msgs = chat.since(desde, !!conta);
      return reply.header('Cache-Control', 'no-store').send({ mensagens: options.appFotos ? await options.appFotos.anexar(msgs) : msgs });
    });
    app.get('/app-chat/voz', async (request, reply) => {
      if (options.appVoz) {
        // voz própria do app: a sala geral (o jogo abre a janelinha com um ingresso)
        const r = options.appVoz.resumo('geral');
        return reply.header('Cache-Control', 'no-store').send({ voz: { canal: 'voz do app', link: `https://${request.host}/voz`, total: r.total, nomes: r.nomes } });
      }
      let voz: AppChatVoice | null = null;
      try {
        voz = options.appChatVoice ? await options.appChatVoice() : null;
      } catch (err) {
        await audit.error('app-chat-voz', 'Falha ao ler o canal de voz do chat do app', err);
      }
      return reply.header('Cache-Control', 'no-store').send({ voz });
    });
    app.post('/app-chat/enviar', async (request, reply) => {
      let body: { nick?: unknown; texto?: unknown } = {};
      try {
        const raw = request.body;
        body = JSON.parse(Buffer.isBuffer(raw) ? raw.toString('utf8') : '') as typeof body;
      } catch {
        return reply.code(400).send({ erro: 'json' });
      }
      const texto = cleanChatText(body?.texto, 250);
      if (texto && hasChatMedia(texto)) return reply.code(403).send({ erro: 'midia_privada' });
      const result = chat.send({ nick: body?.nick, texto: body?.texto, ip: request.ip });
      if (result.ok) return reply.send({ mensagem: result.mensagem });
      const code = { devagar: 429, bloqueado: 403, desligado: 503, nick: 400, texto: 400 }[result.erro];
      return reply.code(code).send({ erro: result.erro });
    });
  }

  // --- Chats privados do app: o ajudante manda a chave secreta no cabeçalho x-app-token ---
  if (options.appPrivate) {
    const priv = options.appPrivate;
    const PRIV_CODES: Record<PrivErro, number> = {
      token: 400, nick: 400, discord: 400, nome: 400, texto: 400, codigo: 400, grupo: 404, dono: 403, nao_vinculado: 404, ja_membro: 409, cheio: 409, devagar: 429,
    };
    const corpo = (raw: unknown): Record<string, unknown> | null => {
      try {
        const v = JSON.parse(Buffer.isBuffer(raw) ? raw.toString('utf8') : '') as unknown;
        return v && typeof v === 'object' ? v as Record<string, unknown> : null;
      } catch { return null; }
    };
    const quem = (request: { headers: Record<string, unknown> }) => priv.conta(request.headers['x-app-token']);
    const idDo = (request: { params: unknown }) => Number((request.params as { id?: string }).id);
    type Res = { ok: true } & Record<string, unknown> | { ok: false; erro: PrivErro };
    const responder = (reply: import('fastify').FastifyReply, r: Res) => {
      void reply.header('Cache-Control', 'no-store');
      if (r.ok) { const { ok: _ok, ...resto } = r; return reply.send(resto); }
      return reply.code(PRIV_CODES[r.erro]).send({ erro: r.erro });
    };

    app.post('/app-chat/conta/codigo', async (request, reply) => {
      const b = corpo(request.body);
      if (!b) return reply.code(400).send({ erro: 'json' });
      return responder(reply, priv.pedirCodigo({ nick: b.nick, token: request.headers['x-app-token'], ip: request.ip }));
    });
    app.post('/app-chat/conta/entrar', async (request, reply) => {
      const b = corpo(request.body);
      if (!b) return reply.code(400).send({ erro: 'json' });
      const r = priv.entrar({ nick: b.nick, token: request.headers['x-app-token'], ip: request.ip });
      if (!r.ok) return responder(reply, r);
      const foto = options.appFotos ? await options.appFotos.foto(r.conta.nick) : null;
      return reply.header('Cache-Control', 'no-store').send({ conta: { nick: r.conta.nick, discord: await priv.discordNome(r.conta), ...(foto ? { foto } : {}) } });
    });
    app.get('/app-chat/conta', async (request, reply) => {
      const conta = quem(request);
      const foto = conta && options.appFotos ? await options.appFotos.foto(conta.nick) : null;
      return reply.header('Cache-Control', 'no-store').send({ conta: conta ? { nick: conta.nick, discord: await priv.discordNome(conta), ...(foto ? { foto } : {}) } : null });
    });
    app.post('/app-chat/conta/discord', async (request, reply) => {
      const conta = quem(request);
      if (!conta) return reply.code(401).send({ erro: 'nao_vinculado' });
      const b = corpo(request.body);
      if (!b) return reply.code(400).send({ erro: 'json' });
      return responder(reply, await priv.definirDiscord(conta, b.discordId));
    });
    app.get('/app-chat/pessoas', async (request, reply) => {
      const conta = quem(request);
      if (!conta) return reply.code(401).send({ erro: 'nao_vinculado' });
      return reply.header('Cache-Control', 'no-store').send({ pessoas: priv.pessoas(conta, (request.query as { q?: string }).q) });
    });
    app.get('/app-chat/discord/membros', async (request, reply) => {
      const conta = quem(request);
      if (!conta) return reply.code(401).send({ erro: 'nao_vinculado' });
      return reply.header('Cache-Control', 'no-store').send({ membros: await priv.membrosDiscord((request.query as { q?: string }).q) });
    });
    // Mídia geral é exclusiva às contas cadastradas no app. O endpoint legado não aceita links.
    app.get('/app-chat/midia/status', async (request, reply) => {
      if (!quem(request)) return reply.code(401).header('Cache-Control', 'no-store').send({ erro: 'nao_vinculado' });
      return reply.header('Cache-Control', 'no-store').send({ midiaPrivada: 1 });
    });
    app.post('/app-chat/midia/link', async (request, reply) => {
      const conta = quem(request);
      if (!conta) return reply.code(401).send({ erro: 'nao_vinculado' });
      const texto = cleanChatText(corpo(request.body)?.texto, 250);
      if (!texto || !hasChatMedia(texto) || /\[img:/i.test(texto)) return reply.code(400).send({ erro: 'texto' });
      const r = options.appChat?.send({ nick: conta.nick, texto, ip: request.ip });
      if (!r) return reply.code(503).send({ erro: 'desligado' });
      if (!r.ok) return reply.code({ devagar: 429, bloqueado: 403, desligado: 503, nick: 400, texto: 400 }[r.erro]).send({ erro: r.erro });
      return reply.header('Cache-Control', 'no-store').send({ mensagem: r.mensagem });
    });
    // 📷 imagens no chat: guarda a imagem e manda no chat a marca [img:id]
    app.post('/app-chat/imagem', async (request, reply) => {
      const conta = quem(request);
      if (!conta) return reply.code(401).send({ erro: 'nao_vinculado' });
      const imgs = options.appImagens;
      if (!imgs) return reply.code(503).send({ erro: 'desligado' });
      const b = corpo(request.body);
      const sala = b?.sala;
      if (!b || !AppVoz.salaValida(sala)) return reply.code(400).send({ erro: 'sala' });
      if (sala !== 'geral' && !priv.nomeSeMembro(Number(sala.slice(1)), conta)) return reply.code(404).send({ erro: 'grupo' });
      const g = imgs.guardar({ sala, nick: conta.nick, tipo: b.tipo, dados: b.dados });
      if (!g.ok) return reply.code(g.erro === 'devagar' ? 429 : 400).send({ erro: g.erro });
      if (sala === 'geral') {
        const chat = options.appChat;
        const r = chat ? chat.send({ nick: conta.nick, texto: marcaImagem(g.id), ip: request.ip }) : null;
        if (!r || !r.ok) {
          imgs.apagar(g.id);
          const erro = r && !r.ok ? r.erro : 'desligado';
          return reply.code({ devagar: 429, bloqueado: 403, desligado: 503, nick: 400, texto: 400 }[erro]).send({ erro });
        }
        return reply.header('Cache-Control', 'no-store').send({ mensagem: r.mensagem });
      }
      const r = priv.enviar(conta, Number(sala.slice(1)), marcaImagem(g.id));
      if (!r.ok) imgs.apagar(g.id);
      return responder(reply, r);
    });
    app.get('/app-chat/imagem/:img', async (request, reply) => {
      const conta = quem(request);
      if (!conta) return reply.code(401).send({ erro: 'nao_vinculado' });
      const img = options.appImagens?.ler((request.params as { img?: string }).img);
      if (!img || (img.sala !== 'geral' && !priv.nomeSeMembro(Number(img.sala.slice(1)), conta))) return reply.code(404).send({ erro: 'imagem' });
      return reply.header('Cache-Control', 'no-store').send({ tipo: img.tipo, dados: img.dados });
    });
    // 🎙 ingresso de uso único para a janelinha de voz entrar com o nick do jogo
    app.post('/app-chat/voz/ticket', async (request, reply) => {
      const conta = quem(request);
      if (!conta) return reply.code(401).send({ erro: 'nao_vinculado' });
      if (!options.appVoz) return reply.code(503).send({ erro: 'desligado' });
      const b = corpo(request.body);
      const sala = b?.sala;
      if (!AppVoz.salaValida(sala)) return reply.code(400).send({ erro: 'sala' });
      if (sala !== 'geral' && !priv.nomeSeMembro(Number(sala.slice(1)), conta)) return reply.code(404).send({ erro: 'grupo' });
      return reply.header('Cache-Control', 'no-store').send({ ticket: options.appVoz.ticket(conta.nick, sala) });
    });
    app.get('/app-chat/grupos', async (request, reply) => {
      const conta = quem(request);
      if (!conta) return reply.code(401).send({ erro: 'nao_vinculado' });
      const grupos = await priv.grupos(conta);
      const voz = options.appVoz;
      return reply.header('Cache-Control', 'no-store').send({ grupos: voz ? grupos.map((g) => ({ ...g, vozApp: voz.resumo(`g${g.id}`) })) : grupos });
    });
    app.post('/app-chat/grupos', async (request, reply) => {
      const conta = quem(request);
      if (!conta) return reply.code(401).send({ erro: 'nao_vinculado' });
      const b = corpo(request.body);
      if (!b) return reply.code(400).send({ erro: 'json' });
      return responder(reply, await priv.criar(conta, b.nome));
    });
    app.post('/app-chat/grupos/:id/convidar', async (request, reply) => {
      const conta = quem(request);
      if (!conta) return reply.code(401).send({ erro: 'nao_vinculado' });
      const b = corpo(request.body);
      if (!b) return reply.code(400).send({ erro: 'json' });
      return responder(reply, await priv.convidar(conta, idDo(request), b.nick));
    });
    app.post('/app-chat/grupos/:id/sair', async (request, reply) => {
      const conta = quem(request);
      if (!conta) return reply.code(401).send({ erro: 'nao_vinculado' });
      return responder(reply, await priv.sair(conta, idDo(request)));
    });
    app.get('/app-chat/grupos/:id/mensagens', async (request, reply) => {
      const conta = quem(request);
      if (!conta) return reply.code(401).send({ erro: 'nao_vinculado' });
      const desde = Number((request.query as { desde?: string }).desde ?? 0);
      const r = priv.mensagens(conta, idDo(request), desde);
      if (r.ok && options.appFotos) return responder(reply, { ok: true, mensagens: await options.appFotos.anexar(r.mensagens) });
      return responder(reply, r);
    });
    app.post('/app-chat/grupos/:id/enviar', async (request, reply) => {
      const conta = quem(request);
      if (!conta) return reply.code(401).send({ erro: 'nao_vinculado' });
      const b = corpo(request.body);
      if (!b) return reply.code(400).send({ erro: 'json' });
      return responder(reply, priv.enviar(conta, idDo(request), b.texto));
    });
  }

  // --- Site → Discord ---
  app.post('/webhooks/site', async (request, reply) => {
    if (!options.webhookSecret) return reply.code(503).send({ error: 'webhook_not_configured' });
    const raw = request.body;
    if (!Buffer.isBuffer(raw)) return reply.code(415).send({ error: 'json_required' });
    const header = (name: string) => {
      const value = request.headers[name];
      return typeof value === 'string' ? value : undefined;
    };
    if (!verifySignature(options.webhookSecret, header('x-imperio-timestamp'), header('x-imperio-signature'), raw)) {
      return reply.code(401).send({ error: 'invalid_signature' });
    }
    let json: unknown;
    try {
      json = JSON.parse(raw.toString('utf8'));
    } catch {
      return reply.code(400).send({ error: 'invalid_json' });
    }
    const parsed = siteEventSchema.safeParse(json);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_event' });
    const event = parsed.data;

    const fresh = db.prepare('INSERT OR IGNORE INTO webhook_events (event_id, received_at) VALUES (?, ?)').run(event.id, Date.now()).changes === 1;
    if (!fresh) return reply.code(200).send({ status: 'duplicate' });

    // Responde já para o site não ficar à espera do Discord; a sincronização periódica cobre falhas.
    void options.onSiteEvent(event).catch(async (err: unknown) => {
      db.prepare('DELETE FROM webhook_events WHERE event_id = ?').run(event.id);
      await audit.error(`site-event:${event.type}`, `Falha ao processar o evento "${event.type}" do site`, err);
    });
    return reply.code(202).send({ status: 'accepted' });
  });

  // --- Painel ---
  const authed = (request: FastifyRequest) => isValidSession(options.sessionSecret, readCookie(request, COOKIE));
  const csrfFor = (request: FastifyRequest) => hmac(options.sessionSecret, `csrf:${readCookie(request, COOKIE) ?? ''}`);
  const html = (reply: FastifyReply, body: string, code = 200) => reply.code(code).type('text/html; charset=utf-8').send(body);
  const cookieAttrs = `Path=/admin; HttpOnly; SameSite=Strict${options.cookieSecure ? '; Secure' : ''}`;

  const showPanel = async (request: FastifyRequest, reply: FastifyReply, state: Omit<SettingsView, 'settings' | 'directory' | 'csrf'> = {}, code = 200) => {
    let data: DirectoryData;
    try {
      data = await directory.load();
    } catch (err) {
      await audit.error('admin-directory', 'O painel não conseguiu ler os canais e cargos do servidor', err);
      return html(reply, renderSettings({ settings, directory: { channels: [], roles: [] }, csrf: csrfFor(request), loadError: true, botOnline: options.isDiscordReady() }), 503);
    }
    return html(reply, renderSettings({ settings, directory: data, csrf: csrfFor(request), botOnline: options.isDiscordReady(), ...state }), code);
  };

  app.get('/admin/login', async (request, reply) => (authed(request) ? reply.redirect('/admin', 303) : html(reply, renderLogin(undefined, settings.get('panel_name')))));

  // Conversas dos tickets fechados: só com sessão no painel (o canal de log já não leva o HTML).
  const transcriptsDir = options.transcriptsDir ?? join('data', 'transcripts');
  app.get('/admin/transcripts', async (request, reply) => {
    if (!authed(request)) return reply.redirect('/admin/login', 303);
    let files: string[] = [];
    try { files = readdirSync(transcriptsDir).filter((f) => TRANSCRIPT_NAME.test(f)); } catch { /* ainda não há nenhum */ }
    files.sort((a, b) => Number(b.match(/\d+/)![0]) - Number(a.match(/\d+/)![0]));
    return html(reply, renderTranscriptList(files, settings.get('panel_name')));
  });
  app.get('/admin/transcripts/:file', async (request, reply) => {
    if (!authed(request)) return reply.redirect('/admin/login', 303);
    const { file } = request.params as { file: string };
    if (!TRANSCRIPT_NAME.test(file)) return reply.code(404).send({ error: 'not_found' });
    try {
      return html(reply, readFileSync(join(transcriptsDir, file), 'utf8'));
    } catch {
      return reply.code(404).send({ error: 'not_found' });
    }
  });

  app.post('/admin/login', async (request, reply) => {
    const now = Date.now();
    const entry = loginFails.get(request.ip);
    if (entry && now - entry.first < LOGIN_WINDOW_MS && entry.count >= LOGIN_MAX_FAILS) {
      return html(reply, renderLogin('Demasiadas tentativas. Tenta novamente daqui a 15 minutos.', settings.get('panel_name')), 429);
    }
    const form = request.body instanceof URLSearchParams ? request.body : new URLSearchParams();
    if (!safeEqual(sha256(form.get('password') ?? ''), sha256(options.adminPassword))) {
      const fresh = !entry || now - entry.first >= LOGIN_WINDOW_MS;
      loginFails.set(request.ip, fresh ? { count: 1, first: now } : { count: entry.count + 1, first: entry.first });
      return html(reply, renderLogin('Palavra-passe incorreta.', settings.get('panel_name')), 401);
    }
    loginFails.delete(request.ip);
    void reply.header('Set-Cookie', `${COOKIE}=${createSession(options.sessionSecret, now)}; ${cookieAttrs}; Max-Age=${SESSION_MS / 1000}`);
    return reply.redirect('/admin', 303);
  });

  const guard = async (request: FastifyRequest, reply: FastifyReply): Promise<URLSearchParams | null> => {
    if (!authed(request)) {
      await reply.redirect('/admin/login', 303);
      return null;
    }
    const form = request.body instanceof URLSearchParams ? request.body : new URLSearchParams();
    if (!safeEqual(form.get('csrf') ?? '', csrfFor(request))) {
      await html(reply, renderLogin('A sessão expirou. Entra novamente.', settings.get('panel_name')), 403);
      return null;
    }
    return form;
  };

  app.post('/admin/logout', async (request, reply) => {
    if (!(await guard(request, reply))) return reply;
    void reply.header('Set-Cookie', `${COOKIE}=; ${cookieAttrs}; Max-Age=0`);
    return reply.redirect('/admin/login', 303);
  });

  app.get('/admin', async (request, reply) => {
    if (!authed(request)) return reply.redirect('/admin/login', 303);
    const query = request.query as { saved?: string; panels?: string };
    return showPanel(request, reply, { saved: query.saved === '1', panelsSynced: query.panels === '1' });
  });

  app.post('/admin/settings', async (request, reply) => {
    const form = await guard(request, reply);
    if (!form) return reply;
    let data: DirectoryData;
    try {
      data = await directory.load();
    } catch {
      return showPanel(request, reply);
    }
    const { values, errors } = validateSettings(form, data);
    if (Object.keys(errors).length > 0) return showPanel(request, reply, { errors, draft: values }, 422);
    const changed = settings.setMany(values);
    if (changed.length > 0) {
      const labels = changed.map((key) => {
        const def = SETTINGS.find((s) => s.key === key)!;
        return `${def.group}: ${def.label}`;
      });
      await audit.log('Configuração do bot alterada', 'info', [['Alterações', labels.join('\n')], ['Feito por', 'Painel de administração']]);
      void options.onSettingsChanged().catch((err: unknown) => audit.error('panel-sync', 'Falha ao atualizar os painéis', err));
    }
    return reply.redirect('/admin?saved=1', 303);
  });

  // Envio de imagem pelo painel: o arquivo vai para a pasta de uploads e o painel recebe o endereço público.
  app.post('/admin/upload', { bodyLimit: UPLOAD_MAX }, async (request, reply) => {
    if (!authed(request)) return reply.code(401).send({ error: 'Sessão expirada. Entre novamente.' });
    const csrf = request.headers['x-csrf'];
    if (typeof csrf !== 'string' || !safeEqual(csrf, csrfFor(request))) return reply.code(403).send({ error: 'Sessão expirada. Recarregue a página.' });
    const data = request.body;
    if (!Buffer.isBuffer(data) || data.length === 0) return reply.code(415).send({ error: 'Envie uma imagem PNG, JPG, GIF ou WEBP.' });
    const ext = imageExtension(data);
    if (!ext) return reply.code(415).send({ error: 'Formato não suportado. Use PNG, JPG, GIF ou WEBP.' });
    const name = `${createHash('sha256').update(data).digest('hex').slice(0, 16)}.${ext}`;
    mkdirSync(uploadsDir, { recursive: true });
    writeFileSync(join(uploadsDir, name), data);
    const url = `${request.protocol}://${request.host}/media/${name}`;
    await audit.log('Imagem enviada pelo painel', 'info', [['Arquivo', name], ['Tamanho', `${Math.round(data.length / 1024)} KB`]]);
    return reply.send({ url });
  });

  app.post('/admin/announce', async (request, reply) => {
    const form = await guard(request, reply);
    if (!form) return reply;
    if (!options.announce) return showPanel(request, reply, { announce: { errors: { a_channels: 'Os anúncios não estão disponíveis.' } } }, 503);
    let data: DirectoryData;
    try {
      data = await directory.load();
    } catch {
      return showPanel(request, reply);
    }
    const { input, errors } = validateAnnouncement(form, data, settings);
    if (Object.keys(errors).length > 0) return showPanel(request, reply, { announce: { errors, draft: input } }, 422);
    const results = await options.announce(input);
    // Se algum canal falhar, o rascunho fica só com esses canais marcados (para tentar de novo sem repetir os outros).
    const failed = results.filter((r) => !r.ok).map((r) => r.channelId);
    return showPanel(request, reply, { announce: { results, draft: failed.length ? { ...input, channelIds: failed } : undefined } });
  });

  app.post('/admin/atualizacao', async (request, reply) => {
    const form = await guard(request, reply);
    if (!form) return reply;
    if (!options.enviarAtualizacao) return showPanel(request, reply, { atualizacao: { ok: false, erro: 'não está disponível neste bot.' } }, 503);
    const texto = String(form.get('mensagem') ?? '').trim().slice(0, 1000) || null;
    let r: { ok: true; url: string } | { ok: false; erro: string };
    try {
      r = await options.enviarAtualizacao(texto);
    } catch (err) {
      r = { ok: false, erro: err instanceof Error ? err.message : String(err) };
    }
    console.info(`[painel] aviso de atualização: ${r.ok ? r.url : `erro: ${r.erro}`}`);
    await audit.log('Aviso de atualização pelo painel', r.ok ? 'success' : 'warning', [['Resultado', r.ok ? r.url : r.erro]]).catch(() => undefined);
    // sempre 200: um código de erro faz o ShardCloud trocar a página pela dele e esconde o motivo
    return showPanel(request, reply, { atualizacao: r });
  });

  app.post('/admin/panels/sync', async (request, reply) => {
    if (!(await guard(request, reply))) return reply;
    await options.onSettingsChanged();
    return reply.redirect('/admin?panels=1', 303);
  });

  app.get('/', async (_request, reply) => reply.redirect('/admin', 303));

  return app;
}
