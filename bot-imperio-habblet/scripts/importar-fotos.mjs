/**
 * Guarda as fotos dos raros em catalogo/imagens/<codigo>.png (com `*` trocado por `__`).
 * Entrada: o ficheiro JSON gerado no navegador, com chaves "<codigo>" (imagem do raro inteiro, como no jogo)
 * ou "<nome do ícone>.png" (ícone pequeno) e o PNG em base64. Os raros que não vierem no ficheiro
 * ficam com a foto que já tinham.
 *   node scripts/importar-fotos.mjs ~/Downloads/fotos-raros.json
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const [file] = process.argv.slice(2);
if (!file) throw new Error('Indica o ficheiro JSON com as fotos');
const fotos = JSON.parse(readFileSync(file, 'utf8'));
const { raros } = JSON.parse(readFileSync('catalogo/raros.json', 'utf8'));
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
mkdirSync('catalogo/imagens', { recursive: true });
let ok = 0;
const faltam = [];
for (const r of raros) {
  const icone = decodeURIComponent((r.imagem ?? '').split('/').pop() ?? '');
  const b64 = fotos[r.codigo] ?? fotos[icone] ?? fotos[(r.imagem ?? '').split('/').pop()];
  // O bot só procura códigos com letras, números, _ . e -; o resto não chega a ser lido.
  // Igual a imageFileBase() em src/integrations/localRares.ts.
  const base = r.codigo.replace(/\*/g, '__');
  if (!b64 || !/^[\w.-]+$/.test(base)) { faltam.push(`${r.codigo} (${r.nome})`); continue; }
  const buf = Buffer.from(b64, 'base64');
  if (!buf.subarray(0, 4).equals(PNG)) { faltam.push(`${r.codigo} (não é PNG)`); continue; }
  writeFileSync(`catalogo/imagens/${base}.png`, buf);
  ok++;
}
console.log(`Fotos guardadas: ${ok} de ${raros.length}`);
if (faltam.length) console.log('Sem foto nova (fica a que já existia):\n  ' + faltam.join('\n  '));
