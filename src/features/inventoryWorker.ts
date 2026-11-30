import { parentPort, Worker, workerData } from 'node:worker_threads';
import { decodePng, isPng } from '../lib/png.js';
import { carregarIcones, reconhecerInventario, type Celula, type Icone } from './inventoryIcons.js';

/**
 * A comparação de ícones é pesada (vários segundos por print) e corre numa thread à parte, para não
 * parar o bot. Os ícones são carregados uma vez, quando a thread arranca.
 */

if (parentPort && workerData?.pastaIcones) {
  const icones: Icone[] = carregarIcones(workerData.pastaIcones as string);
  parentPort.on('message', (msg: { id: number; png: Uint8Array }) => {
    try {
      const buf = Buffer.from(msg.png);
      const celulas = isPng(buf) ? reconhecerInventario(decodePng(buf), icones) : [];
      parentPort!.postMessage({ id: msg.id, celulas });
    } catch (err) {
      parentPort!.postMessage({ id: msg.id, erro: err instanceof Error ? err.message : String(err) });
    }
  });
}

export type ReconhecerIcones = (png: Buffer) => Promise<Celula[]>;

/** Cria a thread e devolve a função que reconhece um print (ou [] se a thread falhar). */
export function iniciarReconhecedor(pastaIcones: string): ReconhecerIcones {
  // Em desenvolvimento (tsx) o ficheiro é .ts; depois de compilado, .js. A thread herda o carregador do tsx.
  const arquivo = new URL(`./inventoryWorker${import.meta.url.endsWith('.ts') ? '.ts' : '.js'}`, import.meta.url);
  const worker = new Worker(arquivo, { workerData: { pastaIcones } });
  worker.unref();
  let seq = 0;
  const pendentes = new Map<number, (c: Celula[]) => void>();
  worker.on('message', (m: { id: number; celulas?: Celula[] }) => { pendentes.get(m.id)?.(m.celulas ?? []); pendentes.delete(m.id); });
  worker.on('error', (err) => { console.error('[icones] thread parou:', err); for (const r of pendentes.values()) r([]); pendentes.clear(); });
  return (png) => new Promise((resolve) => {
    const id = ++seq;
    const t = setTimeout(() => { pendentes.delete(id); resolve([]); }, 60_000);
    pendentes.set(id, (c) => { clearTimeout(t); resolve(c); });
    worker.postMessage({ id, png: new Uint8Array(png) });
  });
}
