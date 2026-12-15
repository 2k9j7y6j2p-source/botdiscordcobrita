import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS verifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  nickname TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  source_message_id TEXT NOT NULL,
  card_message_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  decided_by TEXT,
  decided_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS verifications_one_open
  ON verifications(user_id) WHERE status IN ('pending', 'processing');

-- Verificação automática: um código por pedido, ligado a uma só pessoa no Discord e a uma só conta do Habblet.
CREATE TABLE IF NOT EXISTS verification_challenges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  habblet_id TEXT,
  habblet_name TEXT NOT NULL,
  code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_check_at INTEGER,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS verification_challenges_one_open
  ON verification_challenges(user_id) WHERE status IN ('pending', 'checking');

-- Cada conta do Habblet só pode estar ligada a uma pessoa no Discord, e vice-versa.
CREATE TABLE IF NOT EXISTS habblet_links (
  discord_id TEXT PRIMARY KEY,
  habblet_name TEXT NOT NULL,
  habblet_name_key TEXT NOT NULL UNIQUE,
  habblet_id TEXT UNIQUE,
  method TEXT NOT NULL,
  linked_by TEXT,
  linked_at INTEGER NOT NULL
);

-- Pontos da equipe. Nada é apagado: reiniciar o ranking só abre uma nova temporada.
CREATE TABLE IF NOT EXISTS team_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  season INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT NOT NULL,
  points INTEGER NOT NULL,
  reason TEXT NOT NULL,
  given_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS team_points_season ON team_points(season, user_id);

-- Nick escrito no botão "Iniciar verificação", à espera do print.
CREATE TABLE IF NOT EXISTS verification_intents (
  user_id TEXT PRIMARY KEY,
  nickname TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  category TEXT NOT NULL,
  channel_id TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  opened_at INTEGER NOT NULL,
  closed_at INTEGER,
  closed_by TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS tickets_one_open
  ON tickets(user_id) WHERE status IN ('open', 'closing');

CREATE TABLE IF NOT EXISTS possible_rares (
  rare_id TEXT PRIMARY KEY,
  channel_id TEXT,
  message_id TEXT,
  render_hash TEXT,
  seen_at INTEGER NOT NULL
);

-- Reputação: cada troca confirmada pela staff conta para as duas pessoas. Nada é apagado.
CREATE TABLE IF NOT EXISTS trocas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  a_id TEXT NOT NULL,
  b_id TEXT NOT NULL,
  item TEXT NOT NULL,
  confirmado_por TEXT NOT NULL,
  criado_em INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS trocas_a ON trocas(a_id);
CREATE INDEX IF NOT EXISTS trocas_b ON trocas(b_id);
CREATE TABLE IF NOT EXISTS reclamacoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  motivo TEXT NOT NULL,
  registrado_por TEXT NOT NULL,
  criado_em INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS reclamacoes_user ON reclamacoes(user_id);

-- Tabela de preços. item_key é o nome sem maiúsculas, acentos de compatibilidade nem espaços extras.
-- valor_catalogo guarda o último valor lido do catálogo, para saber se o catálogo mudou desde então.
CREATE TABLE IF NOT EXISTS precos (
  item_key TEXT PRIMARY KEY,
  item TEXT NOT NULL,
  codigo TEXT UNIQUE,
  valor REAL NOT NULL,
  valor_catalogo REAL,
  atualizado_em INTEGER NOT NULL,
  atualizado_por TEXT NOT NULL,
  -- /preco remover só esconde o item, para o catálogo não o voltar a acrescentar.
  removido INTEGER NOT NULL DEFAULT 0
);
-- O histórico só recebe linhas novas; nunca é alterado nem apagado.
CREATE TABLE IF NOT EXISTS preco_historico (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_key TEXT NOT NULL,
  item TEXT NOT NULL,
  valor REAL NOT NULL,
  data INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS preco_historico_item ON preco_historico(item_key, data);

-- Avaliações de inventário (automáticas pelo /avaliar ou feitas pela staff).
CREATE TABLE IF NOT EXISTS patrimonio (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  total REAL NOT NULL,
  origem TEXT NOT NULL,
  avaliado_por TEXT,
  data INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS patrimonio_user ON patrimonio(user_id, data);
CREATE TABLE IF NOT EXISTS avaliacoes_manuais (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  observacoes TEXT NOT NULL,
  channel_id TEXT,
  message_id TEXT,
  status TEXT NOT NULL DEFAULT 'pendente',
  total REAL,
  observacao_staff TEXT,
  avaliado_por TEXT,
  avaliado_em INTEGER,
  criado_em INTEGER NOT NULL
);
-- Itens escolhidos no painel do /avaliar, antes de calcular.
CREATE TABLE IF NOT EXISTS avaliar_rascunho (
  user_id TEXT NOT NULL,
  item_key TEXT NOT NULL,
  quantidade INTEGER NOT NULL,
  adicionado_em INTEGER NOT NULL,
  PRIMARY KEY (user_id, item_key)
);
-- Avaliações por print (IA, estimativas): o que foi lido, para o botão de conferir no /avaliar.
CREATE TABLE IF NOT EXISTS quarto_leituras (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  itens TEXT NOT NULL,
  total REAL NOT NULL,
  carregado INTEGER NOT NULL DEFAULT 0,
  criado_em INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS quarto_leituras_user ON quarto_leituras(user_id, criado_em);
-- Imagem escolhida no /avaliar_manual, à espera do formulário de observações.
CREATE TABLE IF NOT EXISTS avaliacao_intents (
  user_id TEXT PRIMARY KEY,
  image_url TEXT,
  image_name TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS news_seen (news_id TEXT PRIMARY KEY, seen_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS webhook_events (event_id TEXT PRIMARY KEY, received_at INTEGER NOT NULL);
-- Chat do app (Script do VINIPETTER): só as últimas mensagens ficam guardadas.
CREATE TABLE IF NOT EXISTS app_chat (id INTEGER PRIMARY KEY AUTOINCREMENT, nick TEXT NOT NULL, texto TEXT NOT NULL, em INTEGER NOT NULL);
-- Chats privados do app: a chave secreta do ajudante (só o hash) ligada à conta do Discord por /vincular.
CREATE TABLE IF NOT EXISTS app_link_codes (codigo TEXT PRIMARY KEY, token_hash TEXT NOT NULL, nick TEXT NOT NULL, expira INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS app_links (token_hash TEXT PRIMARY KEY, discord_id TEXT NOT NULL, nick TEXT NOT NULL, em INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS app_groups (id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, dono TEXT NOT NULL, voz TEXT, em INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS app_group_members (group_id INTEGER NOT NULL, discord_id TEXT NOT NULL, nick TEXT NOT NULL, PRIMARY KEY (group_id, discord_id));
CREATE TABLE IF NOT EXISTS app_group_msgs (id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL, nick TEXT NOT NULL, texto TEXT NOT NULL, em INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS app_voice_ids (ident TEXT PRIMARY KEY, discord_id TEXT NOT NULL);
-- VIP do app: chave = nick em minúsculas, sem o @ da frente; ate = 0 é sem prazo.
CREATE TABLE IF NOT EXISTS app_vip (chave TEXT PRIMARY KEY, nick TEXT NOT NULL, ate INTEGER NOT NULL, em INTEGER NOT NULL);
`;

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  // Colunas acrescentadas depois de a tabela já existir (o CREATE TABLE IF NOT EXISTS não as cria).
  addColumnIfMissing(db, 'quarto_leituras', 'carregado', 'INTEGER NOT NULL DEFAULT 0');
  // Uma ação interrompida por um reinício volta a poder ser decidida pela staff.
  db.exec(`UPDATE verifications SET status = 'pending' WHERE status = 'processing'`);
  db.exec(`UPDATE tickets SET status = 'open' WHERE status = 'closing'`);
  db.exec(`UPDATE verification_challenges SET status = 'pending' WHERE status = 'checking'`);
  db.exec(`UPDATE avaliacoes_manuais SET status = 'pendente' WHERE status = 'avaliando'`);
  return db;
}

function addColumnIfMissing(db: Db, table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

export function getMeta(db: Db, key: string): string | undefined {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value;
}

export function setMeta(db: Db, key: string, value: string): void {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}
