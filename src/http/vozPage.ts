/** 🎙 Janelinha de voz do chat do app: abre a partir do jogo com um ingresso de uso único em #t=... */
export const VOZ_HTML = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Voz · Chat čøbřǎ ťööłs</title>
<style>
  :root { --bg:#1c1f2e; --side:#161927; --dark:#11131d; --tx:#e4e6ef; --mute:#8d93ab; --line:#343a55; --gold:#f5c542; --ok:#3ecf7a; --bad:#f28b82; }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100vh; background:linear-gradient(#1e2233,#11131d); color:var(--tx); font:14px/1.45 Ubuntu,"Noto Sans",Helvetica,Arial,sans-serif; }
  header { display:flex; align-items:center; gap:8px; padding:8px 12px; border-bottom:1px solid var(--line); background:linear-gradient(90deg,#2a2f4a,#1c1f2e 70%); }
  header b { color:var(--gold); font-size:15px; }
  header span { color:var(--mute); font-size:12px; margin-left:auto; }
  main { padding:10px 12px; }
  .st { padding:10px 12px; border-radius:10px; background:var(--side); border:1px solid var(--line); color:var(--mute); margin-bottom:12px; }
  .st.erro { color:var(--bad); border-color:#6b3b3d; background:#2a1d22; }
  ul { list-style:none; margin:0; padding:0; display:grid; gap:8px; }
  li { display:flex; align-items:center; gap:8px; padding:6px 8px; border-radius:12px; background:var(--side); border:1px solid var(--line); }
  .av { width:30px; height:30px; border-radius:11px; display:flex; align-items:center; justify-content:center; font-weight:800; color:#fff; flex:none; transition:box-shadow .1s; }
  li.fala .av { box-shadow:0 0 0 3px var(--ok), 0 0 12px rgba(62,207,122,.7); }
  .nm { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-weight:700; }
  .tag { font-size:11px; color:var(--mute); }
  .bar { display:flex; gap:6px; margin-top:12px; position:sticky; bottom:0; }
  button { flex:1; padding:9px; border:0; border-radius:12px; font:inherit; font-weight:800; cursor:pointer; }
  #mudo { background:linear-gradient(#ffd24a,#f5b400); color:#231a00; box-shadow:0 2px 0 #b88300; }
  #mudo.on { background:#4e5058; color:#fff; box-shadow:none; }
  #sair { background:#3b2a2b; color:var(--bad); border:1px solid #6b3b3d; }
  .dica { margin-top:10px; color:var(--mute); font-size:11px; }
  ul { max-height:calc(100vh - 190px); overflow:auto; }
</style></head>
<body>
<header><b>🎙 Voz do Chat čøbřǎ ťööłs</b><span id="sala"></span></header>
<main>
  <div class="st" id="st">Conectando…</div>
  <ul id="lista"></ul>
  <div class="bar"><button id="mudo" hidden>🎤 Microfone ligado</button><button id="sair" hidden>Sair da voz</button></div>
  <div class="dica">Deixe esta janelinha aberta enquanto conversa. O som vai direto entre quem está na sala; nada passa pelo Discord.</div>
</main>
<script src="/voz.js"></script>
</body></html>`;

export const VOZ_JS = `(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const st = (t, erro) => { const e = $('#st'); e.textContent = t; e.className = 'st' + (erro ? ' erro' : ''); };
  const CORES = ['#f23f43', '#f0b232', '#23a55a', '#5865f2', '#eb459e', '#00a8fc', '#9b59b6', '#e67e22'];
  const cor = (n) => { let h = 0; for (const c of n.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0; return CORES[h % CORES.length]; };
  const api = async (metodo, caminho, corpo) => {
    const r = await fetch(caminho, { method: metodo, headers: corpo ? { 'content-type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined, cache: 'no-store' });
    let j = null; try { j = await r.json(); } catch (_) {}
    return { status: r.status, json: j };
  };
  const ticket = new URLSearchParams(location.hash.slice(1)).get('t');
  history.replaceState(null, '', location.pathname);
  let S = null; let local = null; let ice = []; let ac = null;
  const peers = new Map(); // pid -> { pc, nick, el, nivel }
  const eu = { nick: '', nivel: null };

  function linha(pid, nick, souEu) {
    let li = document.getElementById('p-' + pid);
    if (!li) {
      li = document.createElement('li'); li.id = 'p-' + pid;
      const av = document.createElement('div'); av.className = 'av'; av.style.background = cor(nick); av.textContent = nick.slice(0, 1).toUpperCase();
      const nm = document.createElement('div'); nm.className = 'nm'; nm.textContent = nick;
      const tg = document.createElement('div'); tg.className = 'tag'; tg.textContent = souEu ? 'você' : 'conectando…';
      li.append(av, nm, tg); $('#lista').append(li);
    }
    return li;
  }
  function medidor(stream, li) {
    try {
      ac = ac || new AudioContext();
      const src = ac.createMediaStreamSource(stream); const an = ac.createAnalyser(); an.fftSize = 512; src.connect(an);
      const buf = new Uint8Array(an.fftSize);
      const passo = () => { if (!li.isConnected) return; an.getByteTimeDomainData(buf); let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v - 128)); li.classList.toggle('fala', m > 10); requestAnimationFrame(passo); };
      passo();
    } catch (_) {}
  }
  function novoPeer(pid, nick) {
    let p = peers.get(pid);
    if (p) return p;
    const pc = new RTCPeerConnection({ iceServers: ice });
    for (const t of local.getTracks()) pc.addTrack(t, local);
    const el = new Audio(); el.autoplay = true;
    p = { pc, nick, el };
    peers.set(pid, p);
    const li = linha(pid, nick, false);
    pc.onicecandidate = (e) => { if (e.candidate) api('POST', '/voz-api/sinal', { sessao: S.sessao, para: pid, tipo: 'ice', dados: JSON.stringify(e.candidate) }); };
    pc.ontrack = (e) => { el.srcObject = e.streams[0]; el.play().catch(() => {}); medidor(e.streams[0], li); };
    pc.onconnectionstatechange = () => {
      const tg = li.querySelector('.tag');
      tg.textContent = { connected: 'na voz', connecting: 'conectando…', failed: 'não conectou (rede bloqueada?)', disconnected: 'caiu, tentando…' }[pc.connectionState] || tg.textContent;
    };
    return p;
  }
  function tirarPeer(pid) {
    const p = peers.get(pid); if (!p) return;
    try { p.pc.close(); } catch (_) {}
    p.el.srcObject = null; peers.delete(pid);
    const li = document.getElementById('p-' + pid); if (li) li.remove();
  }
  async function oferecer(pid, nick) {
    const p = novoPeer(pid, nick);
    const of = await p.pc.createOffer();
    await p.pc.setLocalDescription(of);
    await api('POST', '/voz-api/sinal', { sessao: S.sessao, para: pid, tipo: 'offer', dados: JSON.stringify(p.pc.localDescription) });
  }
  async function tratar(s, nicks) {
    const nick = nicks.get(s.de) || '?';
    try {
      const dados = JSON.parse(s.dados);
      if (s.tipo === 'offer') {
        const p = novoPeer(s.de, nick);
        await p.pc.setRemoteDescription(dados);
        const resp = await p.pc.createAnswer();
        await p.pc.setLocalDescription(resp);
        await api('POST', '/voz-api/sinal', { sessao: S.sessao, para: s.de, tipo: 'answer', dados: JSON.stringify(p.pc.localDescription) });
      } else if (s.tipo === 'answer') {
        const p = peers.get(s.de); if (p) await p.pc.setRemoteDescription(dados);
      } else if (s.tipo === 'ice') {
        const p = peers.get(s.de); if (p) await p.pc.addIceCandidate(dados);
      }
    } catch (_) {}
  }
  async function ciclo() {
    if (!S) return;
    const r = await api('GET', '/voz-api/eventos?s=' + encodeURIComponent(S.sessao)).catch(() => null);
    if (r && r.status === 404) { st('Você saiu da sala (a janela ficou muito tempo parada). Feche e entre de novo pelo jogo.', true); S = null; return; }
    if (r && r.json && Array.isArray(r.json.participantes)) {
      const nicks = new Map(r.json.participantes.map((p) => [p.pid, p.nick]));
      for (const pid of [...peers.keys()]) if (!nicks.has(pid)) tirarPeer(pid);
      for (const s of r.json.sinais || []) await tratar(s, nicks);
      const n = r.json.participantes.length;
      st(n ? 'Na voz com ' + n + (n === 1 ? ' pessoa.' : ' pessoas.') : 'Você está na sala. Espere alguém entrar…');
    }
    setTimeout(ciclo, 700);
  }
  async function iniciar() {
    if (!ticket) { st('Abra a voz pelo botão do 💬 Chat dentro do jogo.', true); return; }
    st('Peça de permissão: autorize o microfone na janelinha do navegador…');
    try {
      local = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (e) {
      st('Sem o microfone não dá para entrar na voz. Autorize o microfone (ícone 🎤 na barra de endereço) e abra de novo pelo jogo.', true); return;
    }
    const r = await api('POST', '/voz-api/entrar', { ticket });
    if (!r.json || !r.json.sessao) {
      st(r.json && r.json.erro === 'cheia' ? 'A sala de voz está cheia (10 pessoas).' : 'O ingresso venceu. Feche esta janela e clique de novo em Entrar na voz no jogo.', true);
      local.getTracks().forEach((t) => t.stop()); return;
    }
    S = r.json; ice = r.json.ice || [];
    eu.nick = S.nick;
    $('#sala').textContent = S.nomeSala || '';
    document.title = '🎙 ' + (S.nomeSala || 'Voz') + ' · Chat čøbřǎ ťööłs';
    const meu = linha(S.pid, S.nick, true); medidor(local, meu);
    for (const p of S.participantes) await oferecer(p.pid, p.nick);
    $('#mudo').hidden = false; $('#sair').hidden = false;
    ciclo();
  }
  $('#mudo').onclick = () => {
    const on = local.getAudioTracks().every((t) => t.enabled);
    local.getAudioTracks().forEach((t) => { t.enabled = !on; });
    $('#mudo').classList.toggle('on', on);
    $('#mudo').textContent = on ? '🔇 Microfone desligado' : '🎤 Microfone ligado';
  };
  const sair = () => { if (S) navigator.sendBeacon('/voz-api/sair', new Blob([JSON.stringify({ sessao: S.sessao })], { type: 'application/json' })); };
  $('#sair').onclick = () => { sair(); S = null; for (const pid of [...peers.keys()]) tirarPeer(pid); if (local) local.getTracks().forEach((t) => t.stop()); st('Você saiu da voz. Pode fechar esta janela.'); $('#mudo').hidden = true; $('#sair').hidden = true; };
  addEventListener('pagehide', sair);
  iniciar();
})();`;
