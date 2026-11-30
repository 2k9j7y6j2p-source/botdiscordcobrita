/** Abre o painel com canais e cargos de exemplo, sem precisar de ligar ao Discord. */
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { openDb } from '../src/db.js';
import { buildServer } from '../src/http/server.js';
import { Settings } from '../src/settings.js';

// Modo público (link partilhado): palavra-passe e segredo aleatórios, guardados num ficheiro local
// em vez de aparecerem nos logs. Fora deste modo mantém-se a palavra-passe de teste local.
const isPublic = process.env.PUBLIC_PREVIEW === '1';
const PASSWORD_FILE = 'painel-senha.txt';
let password = process.env.ADMIN_PASSWORD ?? 'painel-local-teste';
let sessionSecret = 'segredo-apenas-para-pre-visualizacao-local';
if (isPublic) {
  password = process.env.ADMIN_PASSWORD ?? randomBytes(12).toString('base64url');
  sessionSecret = randomBytes(32).toString('hex');
  writeFileSync(PASSWORD_FILE, `Palavra-passe do painel: ${password}\n`, { mode: 0o600 });
  console.info(`Modo público: palavra-passe guardada em ${PASSWORD_FILE}`);
}

const db = openDb(':memory:');
const server = buildServer({
  db,
  settings: new Settings(db),
  audit: {
    log: async (title, _kind, fields) => console.info('[log]', title, fields),
    error: async (_key, title, err) => console.error('[erro]', title, err),
  },
  adminPassword: password,
  sessionSecret,
  // Sem confiar em X-Forwarded-For: atrás do túnel todos os pedidos contam como um só IP,
  // o que torna o limite de tentativas de login global (mais rígido contra força bruta).
  trustProxy: false,
  cookieSecure: isPublic,
  isDiscordReady: () => false,
  onSiteEvent: async () => undefined,
  onSettingsChanged: async () => console.info('[painéis] republicados'),
  directory: {
    load: async () => ({
      channels: [
        { id: '101', name: 'boas-vindas', type: 'text' }, { id: '102', name: 'verificação', type: 'text' },
        { id: '103', name: 'notícias', type: 'text' }, { id: '104', name: 'possíveis-raros', type: 'text' },
        { id: '105', name: 'logs', type: 'text' }, { id: '106', name: 'transcripts', type: 'text' },
        { id: '107', name: 'central-de-atendimento', type: 'text' }, { id: '201', name: 'TICKETS', type: 'category' },
      ],
      roles: [
        { id: '301', name: 'Administração' }, { id: '302', name: 'Staff' }, { id: '303', name: 'Verificador' },
        { id: '304', name: 'Membro' }, { id: '305', name: 'Verificado' }, { id: '306', name: 'Vendedor' }, { id: '307', name: 'Colecionador' },
      ],
    }),
  },
});
await server.listen({ host: '127.0.0.1', port: Number(process.env.PORT ?? 3100) });
console.info(`Pré-visualização em http://127.0.0.1:${process.env.PORT ?? 3100}/admin`);
