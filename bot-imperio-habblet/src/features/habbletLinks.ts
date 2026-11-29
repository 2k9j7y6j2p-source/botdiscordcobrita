import type { Db } from '../db.js';

/** Ligação entre uma pessoa no Discord e a sua conta do Habblet. */
export interface HabbletLink {
  discord_id: string;
  habblet_name: string;
  habblet_name_key: string;
  habblet_id: string | null;
  method: 'auto' | 'manual' | 'declarado';
  linked_by: string | null;
  linked_at: number;
}

export interface HabbletAccount {
  id?: string | null;
  name: string;
}

/** Forma única de comparar nicks: ignora maiúsculas e variantes Unicode equivalentes. */
export function nameKey(name: string): string {
  return name.normalize('NFKC').trim().toLowerCase();
}

export function getLink(db: Db, discordId: string): HabbletLink | undefined {
  return db.prepare('SELECT * FROM habblet_links WHERE discord_id = ?').get(discordId) as HabbletLink | undefined;
}

/** Quem, além de `discordId`, já tem esta conta do Habblet (pelo ID estável ou pelo nome). */
export function conflictingOwner(db: Db, discordId: string, account: HabbletAccount): string | null {
  const rows = db.prepare(
    'SELECT discord_id FROM habblet_links WHERE (habblet_name_key = ? OR (? IS NOT NULL AND habblet_id = ?)) AND discord_id <> ?',
  ).all(nameKey(account.name), account.id ?? null, account.id ?? null, discordId) as { discord_id: string }[];
  return rows[0]?.discord_id ?? null;
}

export type SaveLinkResult =
  | { ok: true; previous: HabbletLink | undefined }
  | { ok: false; ownerId: string };

/**
 * Grava a ligação de forma atómica. Os índices únicos da tabela garantem que duas pessoas
 * nunca ficam com a mesma conta, mesmo que dois pedidos cheguem ao mesmo tempo.
 */
export function saveLink(db: Db, discordId: string, account: HabbletAccount, method: HabbletLink['method'], linkedBy: string | null, now = Date.now()): SaveLinkResult {
  db.exec('BEGIN IMMEDIATE');
  try {
    const owner = conflictingOwner(db, discordId, account);
    if (owner) {
      db.exec('ROLLBACK');
      return { ok: false, ownerId: owner };
    }
    const previous = getLink(db, discordId);
    db.prepare(`
      INSERT INTO habblet_links (discord_id, habblet_name, habblet_name_key, habblet_id, method, linked_by, linked_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(discord_id) DO UPDATE SET
        habblet_name = excluded.habblet_name, habblet_name_key = excluded.habblet_name_key, habblet_id = excluded.habblet_id,
        method = excluded.method, linked_by = excluded.linked_by, linked_at = excluded.linked_at
    `).run(discordId, account.name, nameKey(account.name), account.id ?? null, method, linkedBy, now);
    db.exec('COMMIT');
    return { ok: true, previous };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** Volta a pôr a ligação como estava (ou apaga-a), quando um passo seguinte falha. */
export function restoreLink(db: Db, discordId: string, previous: HabbletLink | undefined): void {
  if (!previous) {
    removeLink(db, discordId);
    return;
  }
  db.prepare(`
    UPDATE habblet_links SET habblet_name = ?, habblet_name_key = ?, habblet_id = ?, method = ?, linked_by = ?, linked_at = ?
    WHERE discord_id = ?
  `).run(previous.habblet_name, previous.habblet_name_key, previous.habblet_id, previous.method, previous.linked_by, previous.linked_at, discordId);
}

export function removeLink(db: Db, discordId: string): boolean {
  return db.prepare('DELETE FROM habblet_links WHERE discord_id = ?').run(discordId).changes === 1;
}
