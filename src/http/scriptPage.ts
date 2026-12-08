/**
 * Página pública de instalação do "Assistente de Construção" (o userscript do Tampermonkey).
 * O bot só serve esta vitrine e o próprio .user.js; o jogador continua a entrar no Habblet oficial,
 * com o login dele. Nada de senhas passa por aqui.
 */

/** Scripts que o bot serve, buscados ao vivo do repositório do GitHub. A chave é o nome servido (.user.js). */
export const USERSCRIPTS: Record<string, { source: string; title: string }> = {
  'assistente-de-construcao.user.js': {
    source: 'https://raw.githubusercontent.com/2k9j7y6j2p-source/copiador-de-quarto/main/copiador-de-quarto.user.js',
    title: 'Assistente de Construção',
  },
  'chat-vinipetter.user.js': {
    source: 'https://raw.githubusercontent.com/2k9j7y6j2p-source/copiador-de-quarto/main/chat-vinipetter.user.js',
    title: 'Script do VINIPETTER — chat',
  },
  'assistente-claude.user.js': {
    source: 'https://raw.githubusercontent.com/2k9j7y6j2p-source/copiador-de-quarto/main/copiador-claude.user.js',
    title: 'Assistente de Construção — ajudante do Claude',
  },
};

/** Reescreve os endereços de atualização para o próprio domínio, para que as atualizações passem por aqui. */
function pointUpdatesToDomain(code: string, base: string): string {
  let out = code;
  for (const [name, { source }] of Object.entries(USERSCRIPTS)) {
    out = out.split(source).join(`${base}/${name}`);
  }
  return out;
}

const cache = new Map<string, { at: number; code: string }>();
const CACHE_MS = 5 * 60_000;

/**
 * Devolve o userscript pronto a instalar, buscando a versão atual no GitHub (com cache curto).
 * Em caso de falha, serve a última cópia que tiver em cache; se não houver, devolve null.
 */
export async function fetchUserscript(name: string, base: string): Promise<string | null> {
  const entry = USERSCRIPTS[name];
  if (!entry) return null;
  const cached = cache.get(name);
  if (cached && Date.now() - cached.at < CACHE_MS) return pointUpdatesToDomain(cached.code, base);
  try {
    const response = await fetch(entry.source, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`GitHub respondeu ${response.status}`);
    const code = await response.text();
    if (!code.includes('==UserScript==')) throw new Error('resposta não parece um userscript');
    cache.set(name, { at: Date.now(), code });
    return pointUpdatesToDomain(code, base);
  } catch {
    // Sem rede: serve a cópia antiga, se existir.
    return cached ? pointUpdatesToDomain(cached.code, base) : null;
  }
}

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

const CSS = `
:root{color-scheme:dark;--bg:#0a111e;--card:#111b2d;--card2:#15213a;--line:#1f2d48;--line2:#2a3b5c;--text:#e9effb;--muted:#8d9bb8;--accent:#3b82f6;--accent2:#2563eb;--ok:#34d399;--warn:#f6c445;--warn-bg:rgba(246,196,69,.1);--warn-line:rgba(246,196,69,.4)}
*{box-sizing:border-box}
html,body{margin:0}
body{background:radial-gradient(1200px 600px at 50% -200px,#16264a,var(--bg)) fixed,var(--bg);color:var(--text);font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--accent)}
.wrap{max-width:760px;margin:0 auto;padding:40px 20px 80px}
.brand{display:flex;flex-direction:column;align-items:center;text-align:center;gap:10px;margin-bottom:10px}
.brand .logo{width:92px;height:92px;border-radius:24px;display:grid;place-items:center;font-size:48px;background:linear-gradient(135deg,var(--card2),var(--card));border:1px solid var(--line2);box-shadow:0 12px 40px rgba(0,0,0,.45)}
h1{font-size:30px;margin:14px 0 4px;text-align:center}
.sub{color:var(--muted);text-align:center;margin:0 auto 6px;max-width:48ch}
.unofficial{display:inline-block;margin:10px auto 0;font-size:12px;color:var(--muted);border:1px solid var(--line2);border-radius:999px;padding:5px 12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:22px 24px;margin:22px 0}
.card h2{margin:0 0 12px;font-size:20px;display:flex;align-items:center;gap:10px}
.feat{list-style:none;padding:0;margin:0;display:grid;gap:10px}
.feat li{display:flex;gap:10px;align-items:flex-start}
.feat b{color:var(--text)}
.warn{background:var(--warn-bg);border:1px solid var(--warn-line);border-radius:16px;padding:18px 22px;margin:22px 0}
.warn h2{color:var(--warn)}
.warn p{margin:8px 0 0;color:#f2e4bd}
.step{display:flex;gap:16px;align-items:flex-start;padding:16px 0;border-bottom:1px solid var(--line)}
.step:last-child{border-bottom:0}
.num{flex:none;width:34px;height:34px;border-radius:50%;background:var(--card2);border:1px solid var(--line2);display:grid;place-items:center;font-weight:800}
.step h3{margin:0 0 4px;font-size:17px}
.step p{margin:0;color:var(--muted);font-size:15px}
.btn{display:inline-flex;align-items:center;gap:10px;font:inherit;font-weight:700;font-size:17px;padding:14px 26px;border-radius:14px;cursor:pointer;text-decoration:none;border:1px solid transparent}
.btn.primary{background:linear-gradient(90deg,var(--accent2),var(--accent));color:#fff;box-shadow:0 10px 30px rgba(37,99,235,.35)}
.btn.primary:hover{filter:brightness(1.06)}
.btn.ghost{background:transparent;border-color:var(--line2);color:var(--text);font-size:15px;padding:11px 18px}
.btn.ghost:hover{border-color:var(--accent)}
.cta{display:flex;flex-direction:column;align-items:center;gap:10px;margin-top:8px}
.cta .hint{color:var(--muted);font-size:13px}
details{margin-top:10px;border-top:1px solid var(--line);padding-top:14px}
summary{cursor:pointer;font-weight:600}
details ul{color:var(--muted);font-size:15px}
code{background:var(--card2);border:1px solid var(--line);border-radius:6px;padding:1px 6px;font-size:14px}
.foot{text-align:center;color:var(--muted);font-size:13px;margin-top:30px}
`;

export function renderScriptPage(): string {
  const install = `/${Object.keys(USERSCRIPTS)[0]}`;
  const claude = `/assistente-claude.user.js`;
  return `<!doctype html><html lang="pt-BR"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Assistente de Construção — DC Vinipetter</title>
<meta name="description" content="Assistente de Construção: ferramenta independente para copiar quartos no Habblet. Site DC Vinipetter.">
<meta name="robots" content="noindex">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Ctext y='.9em' font-size='90'%3E%F0%9F%A7%B1%3C/text%3E%3C/svg%3E">
<style>${CSS}</style></head><body><main class="wrap">
<div class="brand"><div class="logo" aria-hidden="true">🧱</div>
<h1>Assistente de Construção</h1>
<p class="sub">Copie quartos, wired e pisos no Habblet. Site <b>DC Vinipetter</b>.</p>
<span class="unofficial">Ferramenta independente — sem ligação com o Habblet oficial</span></div>

<div class="card"><h2>🧱 O que ele faz</h2>
<ul class="feat">
<li>🏠 <span><b>Copiar quarto:</b> lê os mobis de um quarto (nome, posição, altura e giro), compra o que falta e coloca tudo no lugar.</span></li>
<li>⚡ <span><b>Wired:</b> guia, sistemas prontos e leitura dos wired de um quarto.</span></li>
<li>🟦 <span><b>Piso:</b> lajotas andáveis para criar áreas caminháveis.</span></li>
<li>🛍️ <span><b>Catálogo:</b> os mobis do catálogo com o preço.</span></li>
<li>💾 <span><b>Construções:</b> guarda uma construção sua e coloca de novo onde quiser.</span></li>
</ul></div>

<div class="warn"><h2>⚠️ Antes de usar</h2>
<p>Copiar quartos pode ir contra as regras do Habblet, e quem usar pode ser punido ou banido pelo próprio Habblet. Use por sua conta e risco. Quartos marcados como autorais (© ou <code>#autoral</code> no nome ou na descrição) não são copiados.</p></div>

<div class="card"><h2>⬇️ Como instalar</h2>
<div class="step"><div class="num">1</div><div><h3>Instale o Tampermonkey</h3>
<p>É uma extensão gratuita do navegador (Chrome, Edge ou Firefox) que roda o script. <a href="https://www.tampermonkey.net/" target="_blank" rel="noopener noreferrer">tampermonkey.net</a></p></div></div>
<div class="step"><div class="num">2</div><div><h3>Instale o script</h3>
<p>Clique no botão abaixo. O Tampermonkey mostra a tela do script — clique em <b>Instalar</b>.</p>
<div class="cta" style="align-items:flex-start;margin-top:12px"><a class="btn primary" href="${install}">⬇️ Instalar a Assistente de Construção</a><span class="hint">Precisa do Tampermonkey já instalado.</span></div></div></div>
<div class="step"><div class="num">3</div><div><h3>Abra o Habblet</h3>
<p>Abra (ou recarregue com F5) o Habblet no navegador do computador. O botão do assistente aparece no canto da tela.</p></div></div>
<p style="color:var(--muted);font-size:14px;margin:14px 0 0">As atualizações chegam sozinhas pelo Tampermonkey.</p>

<details><summary>Não apareceu no jogo?</summary>
<ul>
<li><b>Chrome/Edge:</b> abra <code>chrome://extensions</code> (no Edge, <code>edge://extensions</code>), clique em <b>Detalhes</b> no Tampermonkey e ligue <b>Permitir scripts do usuário</b>. Em versões antigas do Chrome, ligue o <b>Modo do desenvolvedor</b>.</li>
<li>Clique no ícone do Tampermonkey e veja se a <b>Assistente de Construção</b> está ligada (verde).</li>
<li>Recarregue o hotel (F5) depois de instalar.</li>
<li>Só funciona no navegador do computador, não no app do Habblet nem no celular.</li>
</ul></details></div>

<div class="card"><h2>🤖 Opcional: ajudante do Claude (wired por IA)</h2>
<p style="color:var(--muted);margin:0 0 14px">Na aba <b>Wired</b>, dá para pedir sistemas prontos ao Claude. Precisa de uma chave da API da Anthropic (cobrada à parte) e deste segundo script. A chave fica só no seu Tampermonkey — nunca a cole em conversas nem no script.</p>
<a class="btn ghost" href="${claude}">Instalar o ajudante do Claude</a></div>

<p class="foot">DC Vinipetter · ferramenta independente, não oficial e sem vínculo com o Habblet.</p>
</main></body></html>`;
}
