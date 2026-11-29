// Cria uma cópia consistente da base de dados, mesmo com o bot a correr, e guarda os transcripts.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const source = resolve(process.env.DATABASE_PATH || './data/bot.sqlite');
if (!existsSync(source)) {
  console.error(`Base de dados não encontrada: ${source}`);
  process.exit(1);
}
const root = resolve(process.env.BACKUP_DIR || './backups');
const keep = Number(process.env.BACKUP_KEEP || 14);
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const target = join(root, stamp);
mkdirSync(target, { recursive: true });

const db = new DatabaseSync(source);
const output = join(target, 'bot.sqlite').replaceAll("'", "''");
db.exec(`VACUUM INTO '${output}'`);
db.close();

const transcripts = join(dirname(source), 'transcripts');
if (existsSync(transcripts)) cpSync(transcripts, join(target, 'transcripts'), { recursive: true });

for (const old of readdirSync(root).sort().reverse().slice(keep)) rmSync(join(root, old), { recursive: true, force: true });
console.info(`Cópia criada em ${target}`);
