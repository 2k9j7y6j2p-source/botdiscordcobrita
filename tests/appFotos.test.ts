import { describe, expect, it, vi } from 'vitest';
import { openDb } from '../src/db.js';
import { AppFotos } from '../src/features/appFotos.js';
import { saveLink } from '../src/features/habbletLinks.js';

const ID_A = '111111111111111111';
const ID_B = '222222222222222222';

function montar() {
  const db = openDb(':memory:');
  const avatarUrl = vi.fn(async (id: string) => `https://cdn.discordapp.com/avatars/${id}/x.png?size=32`);
  const baixar = vi.fn(async (url: string) => new Uint8Array(url.includes(ID_A) ? [1, 2, 3] : [9]));
  let agora = 1_000_000;
  const fotos = new AppFotos(db, { avatarUrl, baixar }, () => agora);
  return { db, fotos, avatarUrl, baixar, passar: (ms: number) => { agora += ms; } };
}

describe('fotos do Discord no chat do app', () => {
  it('acha a conta pelo /meunick e pelo "meu Discord" do app (este primeiro)', () => {
    const { db, fotos } = montar();
    saveLink(db, ID_A, { name: 'Cobra' }, 'declarado', ID_A);
    expect(fotos.discordDe('cobra')).toBe(ID_A);
    db.prepare('INSERT INTO app_voice_ids (ident, discord_id) VALUES (?, ?)').run('nick:cobra', ID_B);
    expect(fotos.discordDe('Cobra')).toBe(ID_B);
    expect(fotos.discordDe('Ninguem')).toBeNull();
  });

  it('põe a foto só na primeira mensagem de cada pessoa e guarda por 30 min', async () => {
    const { db, fotos, baixar, passar } = montar();
    saveLink(db, ID_A, { name: 'Cobra' }, 'declarado', ID_A);
    const msgs = [{ id: 1, nick: 'Cobra', texto: 'a' }, { id: 2, nick: 'cobra', texto: 'b' }, { id: 3, nick: 'Sem', texto: 'c' }];
    const r = await fotos.anexar(msgs);
    expect(r[0]?.foto).toBe(Buffer.from([1, 2, 3]).toString('base64'));
    expect(r[1]?.foto).toBeUndefined();
    expect(r[2]?.foto).toBeUndefined();
    await fotos.anexar(msgs);
    expect(baixar).toHaveBeenCalledTimes(1);
    passar(31 * 60_000);
    await fotos.anexar(msgs);
    expect(baixar).toHaveBeenCalledTimes(2);
  });

  it('foto grande demais ou erro: fica sem foto', async () => {
    const { db, fotos, baixar } = montar();
    saveLink(db, ID_A, { name: 'Cobra' }, 'declarado', ID_A);
    baixar.mockImplementationOnce(async () => new Uint8Array(20_000));
    expect(await fotos.foto('Cobra')).toBeNull();
    const { db: db2, fotos: f2, avatarUrl } = montar();
    saveLink(db2, ID_A, { name: 'Cobra' }, 'declarado', ID_A);
    avatarUrl.mockRejectedValueOnce(new Error('caiu'));
    expect(await f2.foto('Cobra')).toBeNull();
  });
});
