import { mkdtempSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDb } from '../src/db.js';

describe('migrações da base de dados', () => {
  it('acrescenta a coluna carregado a uma quarto_leituras criada sem ela, sem perder as leituras', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'db-')), 'bot.sqlite');
    const velha = new DatabaseSync(path);
    velha.exec('CREATE TABLE quarto_leituras (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, message_id TEXT NOT NULL, itens TEXT NOT NULL, total REAL NOT NULL, criado_em INTEGER NOT NULL)');
    velha.prepare("INSERT INTO quarto_leituras (user_id, message_id, itens, total, criado_em) VALUES ('u', 'm', '[]', 10, 1)").run();
    velha.close();
    const db = openDb(path);
    expect(db.prepare('SELECT user_id, total, carregado FROM quarto_leituras').all()).toEqual([{ user_id: 'u', total: 10, carregado: 0 }]);
    db.close();
    // Abrir outra vez não volta a mexer na tabela.
    expect(() => openDb(path).close()).not.toThrow();
  });
});
