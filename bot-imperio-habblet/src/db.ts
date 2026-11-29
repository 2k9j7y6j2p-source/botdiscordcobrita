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

CREATE TABLE IF NOT EXISTS news_seen (news_id TEXT PRIMARY KEY, seen_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS webhook_events (event_id TEXT PRIMARY KEY, received_at INTEGER NOT NULL);
`;

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  // Uma ação interrompida por um reinício volta a poder ser decidida pela staff.
  db.exec(`UPDATE verifications SET status = 'pending' WHERE status = 'processing'`);
  db.exec(`UPDATE tickets SET status = 'open' WHERE status = 'closing'`);
  db.exec(`UPDATE verification_challenges SET status = 'pending' WHERE status = 'checking'`);
  return db;
}

export function getMeta(db: Db, key: string): string | undefined {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value;
}

export function setMeta(db: Db, key: string, value: string): void {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}
