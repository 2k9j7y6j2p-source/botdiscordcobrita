import { describe, expect, it } from 'vitest';
import { clip, escapeHtml, formatDate, safeUrl } from '../src/lib/format.js';
import { editDistance, fuzzySearch, normalize } from '../src/lib/fuzzy.js';
import { signPayload, verifySignature } from '../src/lib/signature.js';
import { votePercentages } from '../src/lib/votes.js';
import { renderTemplate } from '../src/settings.js';
import { extractNickname } from '../src/features/verification.js';
import { ticketChannelName, ticketNumber } from '../src/features/tickets.js';

const items = ['Mini Cooper', 'Mini Cooper Dourado', 'Miniatura de Trono', 'Trono Imperial', 'Pato de Borracha', 'Sofá Vermelho']
  .map((name, i) => ({ id: String(i), name }));
const names = (q: string) => fuzzySearch(q, items).map((m) => m.item.name);

describe('pesquisa aproximada', () => {
  it('nome completo vem primeiro', () => expect(names('Mini Cooper')[0]).toBe('Mini Cooper'));
  it('nome parcial encontra todos os relacionados', () => expect(names('Mini')).toEqual(['Mini Cooper', 'Mini Cooper Dourado', 'Miniatura de Trono']));
  it('pequenos erros de escrita', () => {
    expect(names('Mini Coper')[0]).toBe('Mini Cooper');
    expect(names('mnii cooper')[0]).toBe('Mini Cooper');
    expect(names('trno imperial')[0]).toBe('Trono Imperial');
  });
  it('ignora acentos e maiúsculas', () => {
    expect(names('sofa')[0]).toBe('Sofá Vermelho');
    expect(names('SOFÁ VERMELHO')[0]).toBe('Sofá Vermelho');
  });
  it('palavra do meio do nome', () => expect(names('dourado')[0]).toBe('Mini Cooper Dourado'));
  it('sem relação não devolve nada', () => {
    expect(names('xyzzy')).toEqual([]);
    expect(names('')).toEqual([]);
    expect(names('!!!')).toEqual([]);
  });
  it('encontra por nomes alternativos', () => {
    expect(fuzzySearch('cadeira rei', [{ id: '1', name: 'Trono', aliases: ['Cadeira do Rei'] }])).toHaveLength(1);
  });
  it('respeita o limite do menu do Discord', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ id: String(i), name: `Mini ${i}` }));
    expect(fuzzySearch('mini', many)).toHaveLength(25);
  });
  it('distância de edição conta troca de letras como um erro', () => {
    expect(editDistance('mnii', 'mini')).toBe(1);
    expect(normalize('  Çã-Õ! ')).toBe('ca o');
  });
});

describe('percentagens de votos', () => {
  it('exemplo do briefing', () => expect(votePercentages({ likes: 73, dislikes: 27 })).toEqual({ likes: 73, dislikes: 27 }));
  it('sem votos', () => expect(votePercentages({ likes: 0, dislikes: 0 })).toEqual({ likes: 0, dislikes: 0 }));
  it('somam sempre 100', () => {
    for (const [likes, dislikes] of [[1, 2], [2, 1], [1, 6], [333, 667], [1, 0], [0, 1]] as const) {
      const pct = votePercentages({ likes, dislikes });
      expect(pct.likes + pct.dislikes).toBe(100);
    }
  });
});

describe('assinatura do webhook', () => {
  const body = Buffer.from('{"a":1}');
  const now = 1_800_000_000_000;
  const ts = String(now / 1000);
  it('aceita a assinatura correta', () => expect(verifySignature('s', ts, signPayload('s', ts, body), body, now)).toBe(true));
  it('rejeita segredo errado, corpo alterado, formato e cabeçalhos em falta', () => {
    expect(verifySignature('s', ts, signPayload('x', ts, body), body, now)).toBe(false);
    expect(verifySignature('s', ts, signPayload('s', ts, body), Buffer.from('{"a":2}'), now)).toBe(false);
    expect(verifySignature('s', ts, 'lixo', body, now)).toBe(false);
    expect(verifySignature('s', undefined, undefined, body, now)).toBe(false);
  });
  it('rejeita pedidos antigos', () => {
    const old = String(now / 1000 - 301);
    expect(verifySignature('s', old, signPayload('s', old, body), body, now)).toBe(false);
  });
});

describe('nickname na verificação', () => {
  it.each([
    ['ReiDoHabblet', 'ReiDoHabblet'],
    ['<@&123> ReiDoHabblet', 'ReiDoHabblet'],
    ['ReiDoHabblet <@123>', 'ReiDoHabblet'],
    ['Nick: Rei', 'Rei'],
    ['nick:Rei', 'Rei'],
    ['Nickname - Rei', 'Rei'],
    ['O meu nick é Rei', 'Rei'],
    ['Meu nick: Rei', 'Rei'],
    ['\n\nRei\noutra linha', 'Rei'],
    ['Nick', 'Nick'],
    ['Nickolas', 'Nickolas'],
  ])('%j → %s', (input, expected) => expect(extractNickname(input)).toBe(expected));
  it('sem texto útil devolve null', () => {
    expect(extractNickname('')).toBeNull();
    expect(extractNickname('<@&123>')).toBeNull();
    expect(extractNickname('@everyone')).toBeNull();
  });
  it('respeita o limite de 32 caracteres do Discord', () => expect(extractNickname('a'.repeat(50))).toHaveLength(32));
});

describe('utilitários', () => {
  it('safeUrl só aceita http(s)', () => {
    expect(safeUrl('https://a.b/c')).toBe('https://a.b/c');
    expect(safeUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeUrl('nada')).toBeUndefined();
    expect(safeUrl(null)).toBeUndefined();
  });
  it('clip respeita o limite', () => expect(clip('abcdef', 4)).toHaveLength(4));
  it('escapa HTML', () => expect(escapeHtml(`<a href="x">'&`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;'));
  it('data no formato do briefing', () => expect(formatDate(Date.UTC(2026, 10, 5, 14, 30), 'Europe/Lisbon')).toBe('05/11/2026 às 14:30'));
  it('modelos mantêm variáveis desconhecidas', () => expect(renderTemplate('{user} {x}', { user: 'A' })).toBe('A {x}'));
  it('nomes de canal de ticket são válidos', () => {
    expect(ticketNumber(7)).toBe('0007');
    expect(ticketChannelName(7, 'João.Silva_99')).toBe('ticket-0007-joao-silva-99');
    expect(ticketChannelName(7, '🔥🔥')).toBe('ticket-0007');
  });
});
