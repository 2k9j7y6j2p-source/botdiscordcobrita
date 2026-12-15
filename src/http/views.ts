import { createHash } from 'node:crypto';
import { escapeHtml as e } from '../lib/format.js';
import { PANEL_SCRIPT, THEME_SCRIPT } from './panelScript.js';
import type { PanelAnnouncement, PanelAnnouncementResult } from '../features/announcements.js';
import { SETTINGS, type SettingDef, type Settings } from '../settings.js';

/** Canais de texto onde o painel pode publicar anúncios (sem os bloqueados nem os das categorias bloqueadas). */
/**
 * Canais de texto onde o painel pode publicar. O painel é só de administradores, que podem publicar
 * também nos canais reservados do /anuncio (por exemplo 📋┇regras); esses vêm marcados como `reserved`
 * para o "Marcar todos" não os escolher por engano.
 */
export function announceableChannels(directory: DirectoryData, settings: Settings): (DirectoryData['channels'][number] & { reserved: boolean })[] {
  const blocked = new Set(settings.ids('announcement_blocked_channel_ids'));
  const blockedCats = new Set(settings.ids('announcement_blocked_category_ids'));
  return directory.channels
    .filter((c) => c.type === 'text')
    .map((c) => ({ ...c, reserved: blocked.has(c.id) || Boolean(c.parentId && blockedCats.has(c.parentId)) }));
}

export interface DirectoryData {
  guild?: { name: string; memberCount: number };
  channels: { id: string; name: string; type: 'text' | 'category' | 'voice'; parentId?: string | null }[];
  roles: { id: string; name: string }[];
}

/* Cores do painel: escuro por omissão (como o Discord), claro pelo botão do topo ou pelo sistema. */
const CSS = `
:root{color-scheme:dark;--bg:#0a111e;--side:#0d1626;--card:#111b2d;--card2:#15213a;--line:#1f2d48;--line2:#2a3b5c;--text:#e9effb;--muted:#8d9bb8;--accent:#3b82f6;--accent2:#2563eb;--accent-soft:rgba(59,130,246,.16);--ok:#34d399;--ok-bg:rgba(52,211,153,.12);--ok-line:rgba(52,211,153,.35);--err:#f87171;--field:#0c1524;--shadow:0 10px 30px rgba(0,0,0,.35)}
:root[data-theme=light]{color-scheme:light;--bg:#eef2f8;--side:#ffffff;--card:#ffffff;--card2:#f4f7fc;--line:#dde4f0;--line2:#cbd5e6;--text:#0f1a2e;--muted:#5a6a86;--accent:#2563eb;--accent2:#1d4ed8;--accent-soft:rgba(37,99,235,.1);--ok:#15803d;--ok-bg:rgba(21,128,61,.09);--ok-line:rgba(21,128,61,.3);--err:#b91c1c;--field:#ffffff;--shadow:0 8px 24px rgba(15,26,46,.08)}
@media (prefers-color-scheme:light){:root:not([data-theme]){color-scheme:light;--bg:#eef2f8;--side:#ffffff;--card:#ffffff;--card2:#f4f7fc;--line:#dde4f0;--line2:#cbd5e6;--text:#0f1a2e;--muted:#5a6a86;--accent:#2563eb;--accent2:#1d4ed8;--accent-soft:rgba(37,99,235,.1);--ok:#15803d;--ok-bg:rgba(21,128,61,.09);--ok-line:rgba(21,128,61,.3);--err:#b91c1c;--field:#ffffff;--shadow:0 8px 24px rgba(15,26,46,.08)}}
*{box-sizing:border-box}
html,body{margin:0}
body{background:var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--accent)}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.app{display:grid;grid-template-columns:250px minmax(0,1fr);min-height:100vh}
/* Barra lateral */
.side{background:var(--side);border-right:1px solid var(--line);padding:24px 16px;display:flex;flex-direction:column;gap:22px;position:sticky;top:0;height:100vh;overflow:auto}
.brand{display:flex;flex-direction:column;align-items:center;text-align:center;gap:6px;padding:4px 0 6px}
.brand img{width:76px;height:76px;border-radius:20px;object-fit:cover;box-shadow:var(--shadow)}
.brand b{font-size:26px;letter-spacing:.2px;line-height:1.1}
.brand span{font-size:12px;letter-spacing:6px;color:var(--accent);font-weight:700;margin-left:6px}
.nav{display:flex;flex-direction:column;gap:4px}
.nav a{display:flex;align-items:center;gap:12px;padding:11px 14px;border-radius:12px;color:var(--muted);text-decoration:none;font-weight:600}
.nav a svg{width:20px;height:20px;flex:none}
.nav a:hover{background:var(--card2);color:var(--text)}
.nav a.on{background:linear-gradient(90deg,var(--accent2),var(--accent));color:#fff;box-shadow:0 6px 18px rgba(37,99,235,.35)}
.status{margin-top:auto;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px}
.status b{display:flex;align-items:center;gap:8px;color:var(--ok)}
.status.off b{color:var(--err)}
.status p{margin:4px 0 0;color:var(--muted);font-size:13px}
.dot{width:10px;height:10px;border-radius:50%;background:currentColor;box-shadow:0 0 0 4px var(--ok-bg)}
/* Topo */
.main{padding:22px 28px 120px;min-width:0}
.top{display:flex;align-items:center;gap:16px;padding-bottom:18px;border-bottom:1px solid var(--line);margin-bottom:22px}
.top img.logo{width:52px;height:52px;border-radius:14px;object-fit:cover}
.top .title{border-left:1px solid var(--line);padding-left:16px;min-width:0}
.top h1{margin:0;font-size:21px;display:flex;align-items:center;gap:8px}
.top h1 svg{width:20px;height:20px;color:var(--accent);flex:none}
.top p{margin:2px 0 0;color:var(--muted);font-size:14px}
.top .right{margin-left:auto;display:flex;align-items:center;gap:14px}
.theme{display:flex;background:var(--card);border:1px solid var(--line);border-radius:999px;padding:4px}
.theme button{border:0;background:transparent;color:var(--muted);width:36px;height:32px;border-radius:999px;cursor:pointer;display:grid;place-items:center;padding:0}
.theme button svg{width:18px;height:18px}
.theme button[aria-pressed=true]{background:var(--accent-soft);color:var(--accent)}
.guild{display:flex;align-items:center;gap:10px;font-weight:600;border-left:1px solid var(--line);padding-left:14px}
.guild svg{width:24px;height:24px;color:var(--text)}
.guild img{width:40px;height:40px;border-radius:50%;object-fit:cover;border:2px solid var(--line2)}
.ghost{font:inherit;font-weight:600;font-size:13px;background:transparent;color:var(--muted);border:1px solid var(--line);border-radius:10px;padding:7px 12px;cursor:pointer}
.ghost:hover{color:var(--text);border-color:var(--line2)}
/* Cartões de resumo */
.stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr)) minmax(0,1.4fr);gap:16px;margin-bottom:22px}
.stat{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px 20px;display:flex;align-items:center;gap:16px;min-width:0}
.stat .ico{width:46px;height:46px;flex:none;display:grid;place-items:center;color:var(--accent)}
.stat .ico svg{width:38px;height:38px}
.stat b{display:block;font-size:26px;line-height:1.1}
.stat span{color:var(--muted);font-size:13px}
.stat.ok b{color:var(--ok);font-size:20px}
.stat.off b{color:var(--err);font-size:20px}
.stat .pulse{width:38px;height:38px;border-radius:50%;background:var(--ok);display:grid;place-items:center}
.stat .pulse i{width:12px;height:12px;border-radius:50%;background:var(--card)}
.stat.off .pulse{background:var(--err)}
.hero{position:relative;overflow:hidden;background:linear-gradient(135deg,var(--card2),var(--card))}
.hero::after{content:"";position:absolute;right:-30px;top:-20px;width:160px;height:200px;background:repeating-linear-gradient(120deg,transparent 0 22px,rgba(59,130,246,.22) 22px 30px);transform:skewX(-10deg);pointer-events:none}
.hero img{width:64px;height:64px;border-radius:16px;object-fit:cover;flex:none}
.hero b{font-size:19px}
/* Conteúdo */
.content{display:grid;grid-template-columns:minmax(0,1fr);gap:22px;align-items:start}
.content.with-preview{grid-template-columns:minmax(0,1fr) 360px}
.card{background:var(--card);border:1px solid var(--line);border-radius:18px;margin:0 0 22px;overflow:hidden}
.card-head{display:flex;align-items:center;gap:16px;padding:18px 22px;border-bottom:1px solid var(--line)}
.card-head .big{width:52px;height:52px;border-radius:50%;background:var(--card2);border:1px solid var(--line);display:grid;place-items:center;font-size:24px;font-weight:800;flex:none}
.card-head h2{margin:0;font-size:19px}
.card-head p{margin:2px 0 0;color:var(--muted);font-size:14px}
.row{display:grid;grid-template-columns:52px minmax(0,1fr) minmax(220px,250px) 128px;align-items:center;gap:14px;padding:14px 22px;border-bottom:1px solid var(--line)}
.row:last-child{border-bottom:0}
.row.noicon{grid-template-columns:minmax(0,1fr) minmax(220px,250px) 128px}
.row.wide{grid-template-columns:minmax(0,1fr)}
.row.wide.withicon{grid-template-columns:52px minmax(0,1fr)}
.row .emo{width:44px;height:44px;border-radius:12px;background:var(--card2);display:grid;place-items:center;font-size:22px}
.row .txt{min-width:0}
.row .txt b,.row .txt label{display:block;font-weight:700;font-size:15px}
.row .help{margin:2px 0 0;color:var(--muted);font-size:13px}
.row .below{margin-top:10px}
.pill{justify-self:end;display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600;padding:6px 12px;border-radius:999px;white-space:nowrap}
.pill.ok{color:var(--ok);background:var(--ok-bg);border:1px solid var(--ok-line)}
.pill.none{color:var(--muted);background:transparent;border:0;padding:6px 4px}
.pill.none::before{content:"!";width:20px;height:20px;border-radius:50%;background:var(--line2);color:var(--card);display:grid;place-items:center;font-weight:800;font-size:13px}
.pill.ok::before{content:"✓";font-weight:800}
select,input[type=text],input[type=number],input[type=password],input[type=url],textarea{width:100%;font:inherit;color:var(--text);background:var(--field);border:1px solid var(--line2);border-radius:12px;padding:10px 14px}
select{appearance:none;-webkit-appearance:none;padding-right:38px;background-image:linear-gradient(45deg,transparent 50%,var(--muted) 50%),linear-gradient(135deg,var(--muted) 50%,transparent 50%);background-position:calc(100% - 20px) 50%,calc(100% - 14px) 50%;background-size:6px 6px;background-repeat:no-repeat;cursor:pointer;text-overflow:ellipsis}
select.empty{color:var(--muted)}
textarea{min-height:130px;resize:vertical;line-height:1.45}
input[type=color]{width:64px;height:42px;padding:3px;background:var(--field);border:1px solid var(--line2);border-radius:12px;cursor:pointer}
.checks{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:4px 14px;background:var(--field);border:1px solid var(--line2);border-radius:12px;padding:10px 14px;max-height:200px;overflow:auto}
.checks label{display:flex;gap:8px;align-items:center;font-weight:500;font-size:14px;overflow-wrap:anywhere;margin:0}
.checks input,.switch input{accent-color:var(--accent);width:17px;height:17px;flex:none}
.switch{display:flex;align-items:center;gap:10px;font-weight:700;cursor:pointer}
.err{color:var(--err);font-size:13px;margin:6px 0 0;font-weight:600}
/* Imagens */
.img-field{display:flex;gap:16px;align-items:center;flex-wrap:wrap}
.img-box{width:180px;height:100px;border-radius:12px;border:1px dashed var(--line2);background:var(--field);display:grid;place-items:center;overflow:hidden;color:var(--muted);font-size:13px;flex:none}
.img-box img{width:100%;height:100%;object-fit:cover;display:block}
.img-actions{display:flex;flex-direction:column;gap:8px;align-items:flex-start}
.img-actions .msg{font-size:13px;color:var(--muted);min-height:1em}
.img-actions .msg.bad{color:var(--err)}
.file-btn{position:relative;overflow:hidden}
.file-btn input{position:absolute;inset:0;opacity:0;cursor:pointer}
.btn{font:inherit;font-weight:700;border-radius:12px;padding:10px 18px;cursor:pointer;border:1px solid var(--line2);background:var(--card2);color:var(--text);display:inline-flex;align-items:center;gap:8px}
.btn svg{width:18px;height:18px}
.btn:hover{border-color:var(--accent)}
.btn.primary{background:linear-gradient(90deg,var(--accent2),var(--accent));border-color:transparent;color:#fff;box-shadow:0 6px 18px rgba(37,99,235,.3)}
.btn.outline{background:transparent;border-color:var(--accent);color:var(--text)}
.btn.small{padding:7px 12px;font-size:13px;border-radius:10px}
/* Pré-visualização (como no Discord) */
.preview{position:sticky;top:22px}
.preview .card-head .big{font-size:20px}
.msg-discord{padding:18px 20px;display:flex;gap:14px}
.msg-discord>img{width:44px;height:44px;border-radius:50%;object-fit:cover;flex:none}
.msg-discord .who{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-weight:700}
.app-tag{background:#5865f2;color:#fff;font-size:10px;font-weight:800;padding:1px 5px;border-radius:4px}
.when{color:var(--muted);font-size:12px;font-weight:500}
.embed{margin-top:8px;border-left:4px solid var(--accent);background:var(--card2);border-radius:6px;padding:12px 14px;max-width:100%;overflow:hidden}
.embed h3{margin:0 0 6px;font-size:16px}
.embed .desc{font-size:14px;color:var(--text);overflow-wrap:anywhere}
.embed .desc .mention{background:rgba(88,101,242,.3);color:#c9cdfb;border-radius:4px;padding:0 3px}
:root[data-theme=light] .embed .desc .mention{color:#3c46c4;background:rgba(88,101,242,.15)}
.embed .eimg{margin-top:12px;border-radius:8px;overflow:hidden;background:var(--field)}
.embed .eimg img{width:100%;display:block;max-height:220px;object-fit:cover}
.embed .eimg.ph{height:150px;display:grid;place-items:center;background:linear-gradient(135deg,#0e1a33,#16264a);color:#fff}
.embed .eimg.ph div{text-align:center}
.embed .eimg.ph img{width:60px;height:60px;border-radius:14px;margin:0 auto 6px}
.embed .eimg.ph b{display:block;font-size:22px}
.embed .eimg.ph span{font-size:11px;letter-spacing:5px;color:#7fb0ff;font-weight:700}
.embed .foot{display:flex;align-items:center;gap:6px;margin-top:10px;color:var(--muted);font-size:12px}
.embed .foot img{width:18px;height:18px;border-radius:50%;object-fit:cover}
.tip{margin:0 20px 20px;padding:12px 14px;border-radius:12px;background:var(--card2);color:var(--muted);font-size:13px;display:flex;gap:10px}
.tip b{color:var(--text)}
/* Barra de guardar */
.bar[hidden]{display:none}
.bar{position:fixed;left:250px;right:0;bottom:0;padding:14px 28px;background:linear-gradient(180deg,transparent,var(--bg) 30%);z-index:5}
.bar>div{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:12px 14px 12px 20px;display:flex;align-items:center;gap:14px;box-shadow:var(--shadow)}
.bar .info{display:flex;align-items:center;gap:12px;font-weight:600;color:var(--muted)}
.bar .info i{width:24px;height:24px;border-radius:50%;background:var(--line2);color:var(--card);display:grid;place-items:center;font-style:normal;font-weight:800;font-size:14px;flex:none}
.bar.dirty .info{color:var(--text)}
.bar.dirty .info i{background:var(--accent);color:#fff}
.bar .actions{margin-left:auto;display:flex;gap:10px}
.banner{padding:12px 16px;border-radius:14px;margin:0 0 18px;font-weight:600;border:1px solid}
.banner.ok{color:var(--ok);background:var(--ok-bg);border-color:var(--ok-line)}
.banner.bad{color:var(--err);border-color:currentColor;background:transparent}
.banner a{color:inherit}
.fixas{padding:18px 22px}
.chgroup{border:0;margin:0 0 8px;padding:0;grid-column:1/-1;display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:4px 14px}
.chgroup legend{font-size:12px;font-weight:700;letter-spacing:.4px;color:var(--muted);text-transform:uppercase;padding:6px 0 4px}
.chlist{max-height:340px;display:block}
.chactions{display:flex;gap:8px;align-items:center;margin-bottom:8px;flex-wrap:wrap}
.embed .afield{margin-top:10px}.embed .afield b{display:block;font-size:13px}.embed .afield span{font-size:14px;white-space:pre-wrap}
.fixas p{margin:0 0 14px;color:var(--muted)}
[id^=f-]{scroll-margin-top:120px}
/* Abas: com JavaScript, só a aba escolhida aparece */
.js [data-tabs]:not(.on){display:none}
/* Entrada */
.login{min-height:100vh;display:grid;place-items:center;padding:24px 16px}
.login .card{width:100%;max-width:400px;padding:30px 28px;margin:0}
.login .brand{margin-bottom:18px}
.login label{display:block;font-weight:700;margin:0 0 6px}
.login .btn{width:100%;justify-content:center;margin-top:14px}
@media (max-width:1180px){.stats{grid-template-columns:repeat(2,minmax(0,1fr))}.content.with-preview{grid-template-columns:minmax(0,1fr)}.preview{position:static}}
@media (max-width:860px){.app{grid-template-columns:minmax(0,1fr)}.side{position:static;height:auto;padding:16px;gap:14px}.brand{flex-direction:row;justify-content:center}.brand img{width:44px;height:44px;border-radius:12px}.brand b{font-size:20px}.nav{flex-direction:row;overflow-x:auto;padding-bottom:4px}.nav a{white-space:nowrap;padding:9px 12px}.status{display:none}.main{padding:16px 16px 140px}.bar{left:0;padding:12px 16px}.row,.row.noicon{grid-template-columns:minmax(0,1fr) auto;padding:14px 16px}.row .emo{display:none}.row .ctl{grid-column:1/-1;grid-row:2}.row .pill{grid-row:1;grid-column:2}.row.wide.withicon{grid-template-columns:minmax(0,1fr)}.top{flex-wrap:wrap}.top img.logo{display:none}.top .title{border:0;padding:0}.top .right{margin-left:0;width:100%;justify-content:space-between}.guild{border:0;padding:0}.stats{grid-template-columns:minmax(0,1fr)}.bar>div{flex-wrap:wrap}.bar .actions{margin-left:0;width:100%}.bar .actions .btn{flex:1;justify-content:center}}
`;

/* Ícones (SVG no próprio HTML: nada é carregado de links externos). */
const ICON = {
  home: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3 2.5 11.2l1.3 1.5L5 11.7V20a1 1 0 0 0 1 1h4.5v-6h3v6H18a1 1 0 0 0 1-1v-8.3l1.2 1 1.3-1.5Z"/></svg>',
  hash: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M10.6 3 9.9 8H14l.7-5h2l-.7 5H20v2h-4.3l-.6 4H19v2h-4.2l-.7 5h-2l.7-5H8.7L8 21H6l.7-5H3v-2h4l.6-4H4V8h3.9l.7-5Zm-.9 7-.6 4h4.1l.6-4Z"/></svg>',
  users: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm7.5 0a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM9 13c-3.9 0-7 2.2-7 5v2h14v-2c0-2.8-3.1-5-7-5Zm7.5 0c-.9 0-1.7.1-2.4.4 1.5 1.1 2.4 2.7 2.4 4.6v2H22v-2c0-2.8-2.5-5-5.5-5Z"/></svg>',
  hand: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 11V5.5a1.5 1.5 0 0 1 3 0V10h1V3.5a1.5 1.5 0 0 1 3 0V10h1V5.5a1.5 1.5 0 0 1 3 0V14a8 8 0 0 1-14.6 4.5L2.6 14a1.6 1.6 0 0 1 2.6-1.8L8 15Z"/></svg>',
  shield: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5Zm-1.2 14.2-3.5-3.5 1.4-1.4 2.1 2.1 4.9-4.9 1.4 1.4Z"/></svg>',
  ticket: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v3a3 3 0 0 0 0 6v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a3 3 0 0 0 0-6Zm11 1v2h2V7Zm0 4v2h2v-2Zm0 4v2h2v-2Z"/></svg>',
  chart: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 20V10h3.5v10Zm6.2 0V4h3.6v16Zm6.3 0v-7H20v7Z"/></svg>',
  palette: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0 0 20c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1.1.9-2 2-2h2.4A4.6 4.6 0 0 0 22 10.8C22 5.9 17.5 2 12 2ZM6.5 13a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm3-4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm5 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm3 4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Z"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m12 2.5 2.9 6 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.2 1.3-6.6-4.9-4.6 6.6-.8Z"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m19.4 13 .1-1-.1-1 2.1-1.6-2-3.5-2.5 1a7.6 7.6 0 0 0-1.7-1L15 3.3h-4l-.4 2.6a7.6 7.6 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11l-.1 1 .1 1-2.1 1.6 2 3.5 2.5-1c.5.4 1.1.7 1.7 1l.4 2.6h4l.4-2.6c.6-.3 1.2-.6 1.7-1l2.5 1 2-3.5ZM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z" transform="translate(-1 0)"/></svg>',
  eye: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 5C6.5 5 2.7 9.2 1.5 12c1.2 2.8 5 7 10.5 7s9.3-4.2 10.5-7C21.3 9.2 17.5 5 12 5Zm0 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8Zm0-2a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 1.5 14.6 3l3-.2 1 2.8 2.5 1.7-.8 2.9.8 2.9-2.5 1.7-1 2.8-3-.2L12 18.9 9.4 17.4l-3 .2-1-2.8L3 13.1l.8-2.9L3 7.3l2.5-1.7 1-2.8 3 .2Zm-1.2 11.8-2.4-2.4-1.4 1.4 3.8 3.8 6.4-6.4-1.4-1.4Z" transform="translate(0 2)"/></svg>',
  sun: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm-1-6h2v3h-2Zm0 19h2v3h-2ZM1 11h3v2H1Zm19 0h3v2h-3ZM4.2 2.8l2.1 2.1-1.4 1.4-2.1-2.1Zm14.9 14.9 2.1 2.1-1.4 1.4-2.1-2.1ZM2.8 19.8l2.1-2.1 1.4 1.4-2.1 2.1ZM17.7 4.9l2.1-2.1 1.4 1.4-2.1 2.1Z"/></svg>',
  moon: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.7 14.7A8.5 8.5 0 0 1 9.3 3.3 9 9 0 1 0 20.7 14.7Z"/></svg>',
  discord: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19.6 5.3A17 17 0 0 0 15.4 4l-.5 1.1a15.7 15.7 0 0 0-5.8 0L8.6 4a17 17 0 0 0-4.2 1.3C1.7 9.3 1 13.2 1.3 17a17 17 0 0 0 5.2 2.6l1.1-1.8c-.6-.2-1.2-.5-1.8-.9l.4-.3a12.2 12.2 0 0 0 11.6 0l.4.3c-.6.4-1.2.7-1.8.9l1.1 1.8a17 17 0 0 0 5.2-2.6c.4-4.4-.7-8.3-3.1-11.7ZM8.5 14.7c-1 0-1.9-1-1.9-2.1s.8-2.1 1.9-2.1 1.9 1 1.9 2.1-.8 2.1-1.9 2.1Zm7 0c-1 0-1.9-1-1.9-2.1s.8-2.1 1.9-2.1 1.9 1 1.9 2.1-.8 2.1-1.9 2.1Z"/></svg>',
  save: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm2 2v4h8V5Zm5 8a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z"/></svg>',
  undo: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 4a8 8 0 1 1-7.7 10h2.1A6 6 0 1 0 12 6c-1.7 0-3.2.7-4.3 1.8L10 10H4V4l2.3 2.3A8 8 0 0 1 12 4Z"/></svg>',
  megaphone: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19 4 9 8H5a2 2 0 0 0-2 2v3a2 2 0 0 0 2 2h1l1.5 5h2.6L8.6 15H9l10 4ZM21 9.5v4a2 2 0 0 0 0-4Z"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m16 3 5 5-2 1-3.5 3.5L16 17l-1.5 1.5-4-4L5 20l-1-1 5.5-5.5-4-4L7 8l4.5.5L15 5Z"/></svg>',
  upload: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M11 16V7.8L8.4 10.4 7 9l5-5 5 5-1.4 1.4L13 7.8V16Zm-6 4v-5h2v3h10v-3h2v5Z"/></svg>',
} as const;

/** Ícone de cada configuração na lista (só para dar cara às linhas, como no Discord). */
const EMOJI: Record<string, string> = {
  welcome_channel_id: '👋', verification_channel_id: '🛡️', news_channel_id: '📰', x_news_channel_ids: '🐦', possible_rares_channel_id: '⭐',
  logs_channel_id: '🔒', transcripts_channel_id: '📄', tickets_panel_channel_id: '🎧', tickets_category_id: '🗂️', verification_category_id: '🗂️',
  ranking_channel_id: '🏆', team_ranking_channel_id: '🥇', room_reader_channel_id: '📸', evaluation_channel_id: '💰', member_log_channel_id: '🚪',
  announcement_blocked_category_ids: '🚫', announcement_blocked_channel_ids: '📋', verified_role_ids: '✅', staff_role_ids: '🛠️', verification_staff_role_ids: '🛡️', ticket_staff_role_ids: '🎫', mediator_role_ids: '🤝',
  announcement_role_ids: '📣', team_role_ids: '👥', team_points_role_ids: '➕', ranking_reset_role_ids: '♻️', trust_role_id: '🤝', trades_for_trust: '🔢',
  possible_rares_mention_role_id: '🔔',
};

interface Tab { id: string; label: string; icon: string; groups: string[]; preview?: boolean; stats?: boolean }
const TABS: Tab[] = [
  { id: 'inicio', label: 'Painel Inicial', icon: ICON.home, groups: ['Canais'], preview: true, stats: true },
  { id: 'cargos', label: 'Cargos', icon: ICON.users, groups: ['Cargos'] },
  { id: 'boas-vindas', label: 'Boas-vindas', icon: ICON.hand, groups: ['Boas-vindas'], preview: true },
  { id: 'verificacao', label: 'Verificação', icon: ICON.shield, groups: ['Verificação'] },
  { id: 'tickets', label: 'Tickets', icon: ICON.ticket, groups: ['Tickets'] },
  { id: 'rankings', label: 'Rankings', icon: ICON.chart, groups: ['Rankings'] },
  { id: 'aparencia', label: 'Aparência', icon: ICON.palette, groups: ['Aparência'], preview: true },
  { id: 'chat-app', label: 'Chat čøbřǎ ťööłs', icon: ICON.discord, groups: ['Chat čøbřǎ ťööłs'] },
  { id: 'anuncio', label: 'Anúncio geral', icon: ICON.megaphone, groups: [] },
  { id: 'fixas', label: 'Mensagens Fixas', icon: ICON.pin, groups: [] },
];
const GROUP_INFO: Record<string, { icon: string; sub: string }> = {
  Canais: { icon: '#', sub: 'Configure os canais onde o bot irá atuar.' },
  'Chat čøbřǎ ťööłs': { icon: '💬', sub: 'O chat de quem usa o čøbřǎ ťööłs: quem está bloqueado, a voz, o /meunick e os avisos de atualização.' },
  Cargos: { icon: '👥', sub: 'Quem é staff, quem recebe cargos e quem pode usar cada comando.' },
  'Boas-vindas': { icon: '👋', sub: 'A mensagem que os novos membros recebem ao entrar.' },
  Verificação: { icon: '🛡️', sub: 'Como os novos membros provam que são donos da conta do Habblet.' },
  Tickets: { icon: '🎫', sub: 'A Central de Atendimento e os tickets privados com a staff.' },
  Rankings: { icon: '📊', sub: 'Os painéis de ranking do site e da equipe.' },
  Aparência: { icon: '🎨', sub: 'Cor e rodapé de todas as mensagens do bot.' },
};

/*
 * Versão nos endereços do script e do logótipo: o Cloudflare da ShardCloud guarda arquivos .js/.jpg em cache
 * durante horas, até páginas de erro de quando o bot está a reiniciar. Um endereço novo a cada versão evita isso.
 */
const V = createHash('sha256').update(PANEL_SCRIPT + THEME_SCRIPT + CSS).digest('hex').slice(0, 10);
const LOGO_URL = `/admin/logo.jpg?v=${V}`;
const SCRIPT = `<script src="/admin/painel.js?v=${V}" defer></script>`;
// Aplica o tema guardado antes de desenhar a página (evita o "piscar" claro/escuro).
const THEME_BOOT = `<script src="/admin/tema.js?v=${V}"></script>`;

function page(title: string, body: string, icone = `<link rel="icon" href="${LOGO_URL}">`): string {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)}</title>${icone}${THEME_BOOT}<style>${CSS}</style></head><body>${body}${SCRIPT}</body></html>`;
}

function brand(nome = 'Império Habblet'): string {
  const [a, ...resto] = nome.trim().split(/\s+/);
  return `<div class="brand"><img src="${LOGO_URL}" alt=""><b>${e(a ?? '')}</b><span>${e(resto.join(' '))}</span></div>`;
}

/** Página de entrada: só o nome Cobrabots, sem logótipo (nem no ícone da aba). O resto do painel usa o "Nome do painel". */
export function renderLogin(error?: string): string {
  return page('Painel do bot · Cobrabots', `<main class="login"><section class="card">
<div class="brand"><b>Cobrabots</b></div>
${error ? `<p class="banner bad" role="alert">${e(error)}</p>` : ''}
<form method="post" action="/admin/login">
<label for="password">Senha do painel</label>
<input id="password" type="password" name="password" autocomplete="current-password" required autofocus>
<button class="btn primary" type="submit">Entrar</button>
</form></section></main>`, '');
}

/** Lista das conversas dos tickets fechados, guardadas no bot (abre cada uma no próprio painel). */
export function renderTranscriptList(files: string[], nome = 'Império Habblet'): string {
  const items = files.map((f) => `<li><a href="/admin/transcripts/${encodeURIComponent(f)}">Ticket #${e(f.replace(/^ticket-|\.html$/g, ''))}</a></li>`).join('');
  return page(`Transcripts · ${nome}`, `<main class="login"><section class="card">
${brand(nome)}
<h2>Transcripts dos tickets</h2>
<p class="help">A conversa de cada ticket fechado. Só abre aqui, com a senha do painel.</p>
${items ? `<ul>${items}</ul>` : '<p class="help">Ainda não há tickets fechados guardados.</p>'}
<p><a href="/admin">← Voltar ao painel</a></p>
</section></main>`);
}

function options(list: { id: string; name: string }[], current: string, prefix = ''): string {
  const known = list.some((o) => o.id === current);
  return [
    '<option value="">— Sem configuração —</option>',
    ...(current && !known ? [`<option value="${e(current)}" selected>(já não existe: ${e(current)})</option>`] : []),
    ...list.map((o) => `<option value="${e(o.id)}"${o.id === current ? ' selected' : ''}>${e(prefix + o.name)}</option>`),
  ].join('');
}

function pill(configured: boolean, text = 'Configurado'): string {
  return configured ? `<span class="pill ok" data-pill>${e(text)}</span>` : '<span class="pill none" data-pill aria-label="Sem configuração"></span>';
}

function checks(def: SettingDef, items: { id: string; name: string }[], value: string, prefix: string, empty: string): string {
  const selected = new Set(value.split(',').filter(Boolean));
  const boxes = items.map((o) => `<label><input type="checkbox" name="${def.key}" value="${e(o.id)}"${selected.has(o.id) ? ' checked' : ''}> ${e(prefix + o.name)}</label>`).join('');
  return `<div class="checks">${boxes || `<span class="help">${e(empty)}</span>`}</div>`;
}

function renderField(def: SettingDef, value: string, directory: DirectoryData, error?: string): string {
  const id = `f-${def.key}`;
  const emoji = EMOJI[def.key];
  const ico = emoji ? `<span class="emo" aria-hidden="true">${emoji}</span>` : '';
  const help = def.help ? `<p class="help" id="${id}-help">${e(def.help)}</p>` : '';
  const err = error ? `<p class="err" role="alert">${e(error)}</p>` : '';
  const describe = def.help ? ` aria-describedby="${id}-help"` : '';
  const max = def.max ? ` maxlength="${def.max}"` : '';
  const text = (labelFor = true) => `<div class="txt">${labelFor ? `<label for="${id}">${e(def.label)}</label>` : `<b id="${id}">${e(def.label)}</b>`}${help}</div>`;
  /* Linha com escolha à direita e estado (Configurado / Sem configuração). */
  const inline = (control: string, configured: boolean) =>
    `<div class="row${ico ? '' : ' noicon'}" data-field>${ico}${text()}<div class="ctl">${control}${err}</div>${pill(configured)}</div>`;
  /* Linha larga, com o campo por baixo do título. */
  const wide = (control: string, labelFor = true) => {
    const label = labelFor ? `<label for="${id}">${e(def.label)}</label>` : `<b id="${id}">${e(def.label)}</b>`;
    return `<div class="row wide${ico ? ' withicon' : ''}" data-field>${ico}<div class="txt">${label}${help}<div class="below">${control}</div>${err}</div></div>`;
  };
  const select = (list: { id: string; name: string }[], prefix: string) =>
    `<select id="${id}" name="${def.key}"${describe}${value ? '' : ' class="empty"'}>${options(list, value, prefix)}</select>`;

  switch (def.kind) {
    case 'channel':
      return inline(select(directory.channels.filter((c) => c.type === 'text'), '# '), Boolean(value));
    case 'category':
      return inline(select(directory.channels.filter((c) => c.type === 'category'), '📁 '), Boolean(value));
    case 'voice':
      return inline(select(directory.channels.filter((c) => c.type === 'voice'), '🔊 '), Boolean(value));
    case 'role':
      return inline(select(directory.roles, '@'), Boolean(value));
    case 'roles':
      return wide(checks(def, directory.roles, value, '@', 'Sem cargos disponíveis.'), false);
    case 'channels':
      return wide(checks(def, directory.channels.filter((c) => c.type === 'text'), value, '# ', 'Sem canais.'), false);
    case 'categories':
      return wide(checks(def, directory.channels.filter((c) => c.type === 'category'), value, '📁 ', 'Sem categorias.'), false);
    case 'textarea':
      return wide(`<textarea id="${id}" name="${def.key}"${max}${describe}>${e(value)}</textarea>`);
    case 'url':
      return wide(`<input id="${id}" type="url" name="${def.key}" value="${e(value)}" placeholder="https://"${describe}>`);
    case 'image': {
      const preview = value ? `<img src="${e(value)}" alt="">` : 'Sem imagem';
      return wide(`<div class="img-field" data-image="${def.key}">
<div class="img-box" data-image-box>${preview}</div>
<div class="img-actions">
<input type="hidden" id="${id}" name="${def.key}" value="${e(value)}" data-original="${e(value)}">
<span class="btn small file-btn">${ICON.upload} ${value ? 'Trocar imagem' : 'Enviar imagem'}<input type="file" accept="image/png,image/jpeg,image/gif,image/webp" aria-label="${e(def.label)}: escolher arquivo"></span>
<button type="button" class="btn small" data-image-remove${value ? '' : ' hidden'}>Remover</button>
<span class="msg" data-image-msg>PNG, JPG, GIF ou WEBP, até 8 MB.</span>
</div></div>`, false);
    }
    case 'color':
      return inline(`<input id="${id}" type="color" name="${def.key}" value="${e(value)}"${describe}>`, true).replace('<span class="pill ok" data-pill>Configurado</span>', `<span class="pill ok">${e(value.toUpperCase())}</span>`);
    case 'toggle':
      return `<div class="row${ico ? '' : ' noicon'}" data-field>${ico}<div class="txt"><label class="switch" for="${id}"><input id="${id}" type="checkbox" name="${def.key}" value="1"${value === '1' ? ' checked' : ''}${describe}> ${e(def.label)}</label>${help}${err}</div><div></div>${pill(value === '1', 'Ligado')}</div>`;
    case 'number':
      return inline(`<input id="${id}" type="number" inputmode="numeric" name="${def.key}" value="${e(value)}" min="${def.min ?? 0}"${def.max !== undefined ? ` max="${def.max}"` : ''}${describe}>`, true);
    default:
      return wide(`<input id="${id}" type="text" name="${def.key}" value="${e(value)}"${max}${describe}>`);
  }
}

/** Texto do Discord para a pré-visualização: **negrito**, quebras de linha e variáveis. */
function discordText(text: string, vars: Record<string, string>): string {
  return e(text)
    .replace(/\{(user|verificationChannel)\}/g, (_m, name: string) => `<span class="mention">${e(vars[name] ?? '')}</span>`)
    .replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? e(vars[name]!) : m))
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br>');
}

export interface SettingsView {
  settings: Settings;
  directory: DirectoryData;
  csrf: string;
  botOnline?: boolean;
  saved?: boolean;
  panelsSynced?: boolean;
  loadError?: boolean;
  errors?: Record<string, string>;
  draft?: Record<string, string>;
  /** Estado do formulário de anúncio geral (erros, rascunho ou resultado da publicação). */
  announce?: { errors?: Record<string, string>; draft?: PanelAnnouncement; results?: PanelAnnouncementResult[] };
  /** Resultado do botão 📢 Enviar aviso de atualização (aba Chat čøbřǎ ťööłs). */
  atualizacao?: { ok: true; url: string } | { ok: false; erro: string };
}

export function renderSettings(view: SettingsView): string {
  const { settings, directory, csrf, errors = {}, draft } = view;
  const online = view.botOnline !== false;
  const get = (key: string) => draft?.[key] ?? settings.get(key);
  const guildName = directory.guild?.name ?? 'Império Habblet';

  const logout = `<form method="post" action="/admin/logout"><input type="hidden" name="csrf" value="${e(csrf)}"><button class="ghost" type="submit">Sair</button></form>`;
  const top = `<header class="top">
<img class="logo" src="${LOGO_URL}" alt="">
<div class="title"><h1>${e(guildName)} ${ICON.check}</h1><p>Gerencie as funcionalidades do seu servidor Discord.</p></div>
<div class="right">
<div class="theme" role="group" aria-label="Tema"><button type="button" data-theme-set="light" aria-pressed="false" title="Tema claro">${ICON.sun}</button><button type="button" data-theme-set="dark" aria-pressed="false" title="Tema escuro">${ICON.moon}</button></div>
<div class="guild">${ICON.discord}<span>${e(guildName)}</span><img src="${LOGO_URL}" alt=""></div>
${logout}
</div></header>`;

  const statusCard = `<div class="status${online ? '' : ' off'}"><b><span class="dot"></span>${online ? 'Bot Online' : 'Bot offline'}</b><p>${online ? 'Tudo a funcionar perfeitamente!' : 'O bot não está ligado ao Discord.'}</p></div>`;
  const nav = `<nav class="nav" aria-label="Secções">${TABS.map((t, i) => `<a href="#${t.id}" data-tab-link="${t.id}"${i === 0 ? ' class="on" aria-current="page"' : ''}>${t.icon}<span>${e(t.label)}</span></a>`).join('')}</nav>`;
  const side = `<aside class="side">${brand(get('panel_name'))}${nav}<p class="help" style="margin:0 12px"><a href="/admin/transcripts">📄 Transcripts dos tickets</a></p>${statusCard}</aside>`;

  if (view.loadError) {
    return page(`Painel do bot · ${get('panel_name')}`, `<div class="app">${side}<main class="main">${top}<p class="banner bad" role="alert">O bot não conseguiu ler os canais e cargos do Discord. Confirme se está ligado e tente novamente.</p></main></div>`);
  }

  const channelKeys = SETTINGS.filter((s) => s.group === 'Canais' && (s.kind === 'channel' || s.kind === 'category'));
  const active = channelKeys.filter((s) => get(s.key)).length;
  const members = directory.guild ? directory.guild.memberCount.toLocaleString('pt-BR') : '—';
  const stats = `<div class="stats" data-tabs="inicio">
<div class="stat"><span class="ico">${ICON.users}</span><div><b>${e(members)}</b><span>Membros no servidor</span></div></div>
<div class="stat"><span class="ico">${ICON.gear}</span><div><b>${active}</b><span>Funcionalidades ativas (de ${channelKeys.length})</span></div></div>
<div class="stat ${online ? 'ok' : 'off'}"><span class="pulse"><i></i></span><div><b>${online ? 'Bot Online' : 'Bot offline'}</b><span>${online ? 'Tudo a funcionar!' : 'Ligue o bot na ShardCloud.'}</span></div></div>
<div class="stat hero"><img src="${LOGO_URL}" alt=""><div><b>${e(guildName)}</b><span>Uma comunidade cada vez maior!</span></div></div>
</div>`;

  const banners = [
    view.saved ? '<p class="banner ok" role="status">✓ Alterações guardadas.</p>' : '',
    view.panelsSynced ? '<p class="banner ok" role="status">✓ Mensagens fixas atualizadas.</p>' : '',
    view.atualizacao?.ok ? `<p class="banner ok" role="status">✓ Aviso de atualização enviado no Discord. <a href="${e(view.atualizacao.url)}" target="_blank" rel="noopener">Ver a mensagem</a></p>` : '',
    view.atualizacao && !view.atualizacao.ok ? `<div class="banner bad" role="alert">O aviso de atualização não foi enviado: ${e(view.atualizacao.erro)}</div>` : '',
    Object.keys(errors).length ? `<div class="banner bad" role="alert">Nada foi guardado. Corrija: ${SETTINGS.filter((s) => errors[s.key]).map((s) => `<a href="#f-${s.key}">${e(s.group)} · ${e(s.label)}</a>`).join(', ')}.</div>` : '',
  ].join('');

  const tabsOf = (group: string) => TABS.filter((t) => t.groups.includes(group)).map((t) => t.id).join(' ');
  const groups = [...new Set(SETTINGS.map((s) => s.group))];
  const sections = groups.map((group) => {
    const info = GROUP_INFO[group] ?? { icon: '⚙️', sub: '' };
    const fields = SETTINGS.filter((s) => s.group === group).map((def) => renderField(def, get(def.key), directory, errors[def.key])).join('');
    return `<section class="card" id="${e(group.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase())}" data-tabs="${tabsOf(group)}"><div class="card-head"><span class="big" aria-hidden="true">${info.icon}</span><div><h2>${e(group)}</h2><p>${e(info.sub)}</p></div></div>${fields}</section>`;
  }).join('');

  const announce = renderAnnouncement(view, csrf);

  const avisoAtualizacao = `<section class="card" data-tabs="chat-app"><div class="card-head"><span class="big" aria-hidden="true">📢</span><div><h2>Aviso de atualização</h2><p>Manda no canal de atualizações a versão nova e os botões para atualizar o čøbřǎ ťööłs e o ajudante do chat.</p></div></div>
<div class="fixas"><form method="post" action="/admin/atualizacao"><input type="hidden" name="csrf" value="${e(csrf)}">
<label style="display:block;margin-bottom:8px"><span style="display:block;font-weight:600;margin-bottom:4px">O que mudou (opcional)</span><textarea name="mensagem" maxlength="1000" rows="3" style="width:100%;box-sizing:border-box" placeholder="Ex.: Voz nova no chat, botão do chat do lado do chat do jogo…"></textarea></label>
<button class="btn primary" type="submit">📢 Enviar aviso de atualização</button></form></div></section>`;
  const fixas = `<section class="card" data-tabs="fixas"><div class="card-head"><span class="big" aria-hidden="true">📌</span><div><h2>Mensagens fixas</h2><p>As mensagens de Verificação e da Central de Atendimento.</p></div></div>
<div class="fixas"><p>Volta a publicar essas mensagens, caso tenham sido apagadas. Guarde primeiro as alterações, porque as que estiverem por guardar perdem-se.</p>
<form method="post" action="/admin/panels/sync"><input type="hidden" name="csrf" value="${e(csrf)}"><button class="btn primary" type="submit">${ICON.pin} Republicar mensagens fixas</button></form></div></section>`;

  // Pré-visualização da mensagem de boas-vindas, atualizada ao escrever (painel.js).
  const verifyChannel = directory.channels.find((c) => c.id === get('verification_channel_id'));
  const vars = { user: '@Novo membro', server: guildName, memberCount: directory.guild ? String(directory.guild.memberCount) : '200', verificationChannel: `#${verifyChannel?.name ?? 'verificação'}` };
  const welcomeImage = get('welcome_image_url');
  const footerIcon = get('embed_footer_icon_url');
  const now = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
  const placeholder = `<div><img src="${LOGO_URL}" alt=""><b>Império</b><span>HABBLET</span></div>`;
  const preview = `<aside class="card preview" data-tabs="${TABS.filter((t) => t.preview).map((t) => t.id).join(' ')}" aria-label="Pré-visualização">
<div class="card-head"><span class="big" aria-hidden="true">${ICON.eye}</span><div><h2>Pré-visualização</h2><p>Boas-vindas no Discord</p></div></div>
<div class="msg-discord" data-preview data-vars="${e(JSON.stringify(vars))}">
<img src="${LOGO_URL}" alt="">
<div style="min-width:0;flex:1"><div class="who">${e(guildName)} <span class="app-tag">APP</span> <span class="when">Hoje às ${e(now)}</span></div>
<div class="embed" data-p-embed style="border-left-color:${e(get('embed_color'))}">
<h3 data-p-title>${e(renderVars(get('welcome_title'), vars))}</h3>
<div class="desc" data-p-desc>${discordText(get('welcome_message'), vars)}</div>
<div class="eimg${welcomeImage ? '' : ' ph'}" data-p-image>${welcomeImage ? `<img src="${e(welcomeImage)}" alt="">` : placeholder}</div>
<div class="foot" data-p-foot>${footerIcon ? `<img src="${e(footerIcon)}" alt="">` : ''}<span>${e(get('embed_footer'))}</span></div>
</div></div></div>
<div class="tip"><span aria-hidden="true">💡</span><span><b>Dica:</b> veja como ficará a mensagem no seu servidor antes de guardar as alterações.</span></div>
</aside>`;

  const startTab = view.announce ? ' data-start-tab="anuncio"' : view.atualizacao ? ' data-start-tab="chat-app"' : '';
  return page(`Painel do bot · ${get('panel_name')}`, `<div class="app"${startTab}>${side}
<main class="main">${top}${banners}${stats}
<div class="content with-preview" data-content>
<div>
<form id="settings" method="post" action="/admin/settings" data-csrf="${e(csrf)}"><input type="hidden" name="csrf" value="${e(csrf)}">${sections}</form>
${announce}
${avisoAtualizacao}
${fixas}
</div>
${preview}
</div>
</main></div>
<div class="bar" data-bar><div>
<span class="info"><i>i</i><span data-bar-text>Tudo guardado.</span></span>
<span class="actions"><button class="btn outline" type="button" data-restore>${ICON.undo} Restaurar</button><button class="btn primary" type="submit" form="settings">${ICON.save} Guardar alterações</button></span>
</div></div>`);
}

function renderVars(text: string, vars: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (m, name: string) => vars[name] ?? m);
}

/** Aba "Anúncio geral": um anúncio publicado de uma vez em vários canais. */
function renderAnnouncement(view: SettingsView, csrf: string): string {
  const { directory, settings } = view;
  const state = view.announce ?? {};
  const errors = state.errors ?? {};
  const d = state.draft;
  const err = (key: string) => (errors[key] ? `<p class="err" role="alert">${e(errors[key]!)}</p>` : '');
  const chosen = new Set(d?.channelIds ?? []);
  const channels = announceableChannels(directory, settings);
  const categories = new Map(directory.channels.filter((c) => c.type === 'category').map((c) => [c.id, c.name]));
  // Canais agrupados pela categoria, como no Discord.
  const groups = new Map<string, typeof channels>();
  for (const c of channels) {
    const cat = (c.parentId && categories.get(c.parentId)) || 'Sem categoria';
    groups.set(cat, [...(groups.get(cat) ?? []), c]);
  }
  const boxes = [...groups].map(([cat, list]) => `<fieldset class="chgroup"><legend>${e(cat)}</legend>${list.map((c) =>
    `<label><input type="checkbox" name="a_channels" value="${e(c.id)}"${c.reserved ? ' data-reserved' : ''}${chosen.has(c.id) ? ' checked' : ''}> # ${e(c.name)}${c.reserved ? ' <span class="help" title="Canal reservado: o Marcar todos não o escolhe">🔒</span>' : ''}</label>`).join('')}</fieldset>`).join('');
  const mention = d?.mention ?? '';
  const roleOptions = directory.roles.map((r) => `<option value="${e(r.id)}"${mention === r.id ? ' selected' : ''}>@${e(r.name)}</option>`).join('');
  const image = d?.imageUrl ?? '';
  const results = state.results ?? [];
  const okCount = results.filter((r) => r.ok).length;
  const name = (id: string) => directory.channels.find((c) => c.id === id)?.name ?? id;
  const banner = results.length
    ? `<div class="banner ${okCount === results.length ? 'ok' : 'bad'}" role="status">${okCount === results.length
      ? `✓ Anúncio publicado em ${okCount} ${okCount === 1 ? 'canal' : 'canais'}.`
      : `Publicado em ${okCount} de ${results.length} canais. Falhou: ${results.filter((r) => !r.ok).map((r) => `#${e(name(r.channelId))} (${e(r.error ?? 'erro')})`).join(', ')}.`}</div>`
    : Object.keys(errors).length ? '<div class="banner bad" role="alert">Nada foi publicado. Corrija os campos marcados.</div>' : '';
  const blockedNote = settings.ids('announcement_blocked_channel_ids').length || settings.ids('announcement_blocked_category_ids').length
    ? '<p class="help">Os canais reservados (por exemplo 📋┇regras) têm 🔒: pode publicar neles, mas o Marcar todos não os escolhe.</p>' : '';

  return `<section class="card" data-tabs="anuncio" id="anuncio-geral"><div class="card-head"><span class="big" aria-hidden="true">📣</span><div><h2>Anúncio geral</h2><p>Escreva uma vez e publique em todos os canais selecionados.</p></div></div>
${banner ? `<div style="padding:16px 22px 0">${banner}</div>` : ''}
<form method="post" action="/admin/announce" data-announce data-csrf="${e(csrf)}"><input type="hidden" name="csrf" value="${e(csrf)}">
<div class="row wide" data-field><div class="txt"><label for="a_title">Título</label><div class="below"><input id="a_title" type="text" name="a_title" maxlength="256" required value="${e(d?.title ?? '')}"></div>${err('a_title')}</div></div>
<div class="row wide" data-field><div class="txt"><label for="a_body">Mensagem</label><p class="help">Aceita a formatação do Discord: **negrito**, *itálico*, listas e links.</p><div class="below"><textarea id="a_body" name="a_body" maxlength="4000" required>${e(d?.body ?? '')}</textarea></div>${err('a_body')}</div></div>
<div class="row wide" data-field><div class="txt"><label for="a_quantity">Quantidade</label><p class="help">Opcional, quando aplicável (por exemplo, num sorteio).</p><div class="below"><input id="a_quantity" type="text" name="a_quantity" maxlength="100" value="${e(d?.quantity ?? '')}"></div>${err('a_quantity')}</div></div>
<div class="row wide" data-field><div class="txt"><label for="a_extra">Outras informações</label><p class="help">Opcional. Aparece num campo à parte, por baixo da mensagem.</p><div class="below"><textarea id="a_extra" name="a_extra" maxlength="1024" style="min-height:80px">${e(d?.extra ?? '')}</textarea></div>${err('a_extra')}</div></div>
<div class="row wide" data-field><div class="txt"><b>Imagem</b><p class="help">Opcional. Aparece grande no anúncio.</p><div class="below"><div class="img-field" data-image="a_image">
<div class="img-box" data-image-box>${image ? `<img src="${e(image)}" alt="">` : 'Sem imagem'}</div>
<div class="img-actions">
<input type="hidden" name="a_image" value="${e(image)}" data-original="">
<span class="btn small file-btn">${ICON.upload} ${image ? 'Trocar imagem' : 'Enviar imagem'}<input type="file" accept="image/png,image/jpeg,image/gif,image/webp" aria-label="Imagem do anúncio: escolher arquivo"></span>
<button type="button" class="btn small" data-image-remove${image ? '' : ' hidden'}>Remover</button>
<span class="msg" data-image-msg>PNG, JPG, GIF ou WEBP, até 8 MB.</span>
</div></div></div>${err('a_image')}</div></div>
<div class="row noicon" data-field><div class="txt"><label for="a_mention">Mencionar</label><p class="help">Quem recebe a notificação do anúncio.</p></div><div class="ctl"><select id="a_mention" name="a_mention"${mention ? '' : ' class="empty"'}><option value="">— Ninguém —</option><option value="everyone"${mention === 'everyone' ? ' selected' : ''}>@everyone (todos)</option><option value="here"${mention === 'here' ? ' selected' : ''}>@here (quem está online)</option>${roleOptions}</select>${err('a_mention')}</div><span></span></div>
<div class="row wide" data-field><div class="txt"><b id="a_channels">Canais</b>${blockedNote}<div class="below"><div class="chactions"><button type="button" class="btn small" data-check-all>Marcar todos</button><button type="button" class="btn small" data-check-none>Desmarcar</button><span class="help" data-check-count></span></div><div class="checks chlist">${boxes || '<span class="help">Sem canais disponíveis.</span>'}</div></div>${err('a_channels')}</div></div>
<div class="row wide"><div class="txt"><b>Pré-visualização</b><div class="below"><div class="msg-discord" style="padding:0">
<img src="${LOGO_URL}" alt="">
<div style="min-width:0;flex:1"><div class="who">Bot Imperio Habblet <span class="app-tag">APP</span> <span class="when">agora</span></div>
<div class="desc" data-ap-mention style="margin-top:4px"></div>
<div class="embed" style="border-left-color:${e(settings.get('embed_color'))}">
<h3 data-ap-title></h3><div class="desc" data-ap-body></div>
<div data-ap-fields></div>
<div class="eimg" data-ap-image hidden></div>
<div class="foot"><span>${e(settings.get('announcement_footer') || settings.get('embed_footer'))}</span></div>
</div></div></div></div></div></div>
<div class="fixas" style="display:flex;justify-content:flex-end;gap:10px"><button class="btn primary" type="submit" data-announce-submit>${ICON.megaphone} Publicar anúncio</button></div>
</form></section>`;
}
