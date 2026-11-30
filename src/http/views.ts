import { escapeHtml as e } from '../lib/format.js';
import { SETTINGS, type SettingDef, type Settings } from '../settings.js';

export interface DirectoryData {
  channels: { id: string; name: string; type: 'text' | 'category' }[];
  roles: { id: string; name: string }[];
}

const CSS = `
:root{color-scheme:light dark;--bg:#f6f5f1;--panel:#fff;--text:#1f1d18;--muted:#6a665c;--line:#ddd9ce;--accent:#8a6d0f;--accent-text:#fff;--error:#b3261e;--ok:#1b6e3c;--field:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#16150f;--panel:#201f18;--text:#ece9df;--muted:#a5a193;--line:#38362b;--accent:#d4af37;--accent-text:#1a1708;--error:#ff8a80;--ok:#6fd49a;--field:#16150f}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 20px;background:var(--panel);border-bottom:1px solid var(--line);position:sticky;top:0;z-index:2}
.top strong{font-size:16px}
.layout{display:grid;grid-template-columns:190px minmax(0,1fr);gap:28px;max-width:1040px;margin:0 auto;padding:24px 20px 96px}
nav.side{position:sticky;top:76px;align-self:start;display:flex;flex-direction:column;gap:2px}
nav.side a{color:var(--muted);text-decoration:none;padding:6px 10px;border-radius:6px}
nav.side a:hover,nav.side a:focus-visible{background:var(--line);color:var(--text)}
[id^=f-]{scroll-margin-top:110px}
section{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:20px;margin:0 0 20px;scroll-margin-top:76px}
h2{margin:0 0 16px;font-size:18px}
.field{margin:0 0 18px}.field:last-child{margin-bottom:0}
label,.label{display:block;font-weight:600;margin:0 0 4px}
.help{color:var(--muted);font-size:13px;margin:0 0 6px}
input[type=text],input[type=url],input[type=password],input[type=number],select,textarea{width:100%;padding:9px 10px;font:inherit;color:var(--text);background:var(--field);border:1px solid var(--line);border-radius:6px}
textarea{min-height:120px;resize:vertical}
label.toggle{display:flex;gap:8px;align-items:center;font-weight:600}
label.toggle input{width:18px;height:18px}
input[type=color]{width:56px;height:36px;padding:2px;background:var(--field);border:1px solid var(--line);border-radius:6px}
:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.roles{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:4px 12px;border:1px solid var(--line);border-radius:6px;padding:10px;max-height:190px;overflow:auto}
.roles label{font-weight:400;display:flex;gap:6px;align-items:baseline;margin:0;overflow-wrap:anywhere}
.err{color:var(--error);font-size:13px;margin:4px 0 0}
.banner{padding:10px 14px;border-radius:8px;margin:0 0 20px;border:1px solid currentColor}
.banner.ok{color:var(--ok)}.banner.bad{color:var(--error)}.banner a{color:inherit}
button{font:inherit;font-weight:600;padding:9px 16px;border-radius:6px;cursor:pointer;border:1px solid var(--line);background:var(--panel);color:var(--text)}
button.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-text)}
.bar{position:fixed;left:0;right:0;bottom:0;background:var(--panel);border-top:1px solid var(--line);padding:12px 20px;display:flex;justify-content:center}
.bar div{width:100%;max-width:1000px;display:flex;justify-content:flex-end;gap:10px}
.login{max-width:380px;margin:12vh auto;padding:0 16px}
.login h1{font-size:22px;margin:0 0 16px}
.login button{width:100%;margin-top:12px}
@media (max-width:720px){.layout{grid-template-columns:minmax(0,1fr);padding:16px 16px 96px;gap:12px}nav.side{position:static;flex-direction:row;overflow-x:auto}nav.side a{white-space:nowrap}.top{padding:12px 16px}}
`;

function page(title: string, body: string): string {
  return `<!doctype html><html lang="pt"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)}</title><style>${CSS}</style></head><body>${body}</body></html>`;
}

export function renderLogin(error?: string): string {
  return page('Painel do bot', `<main class="login"><section>
<h1>Painel do bot do Império Habblet</h1>
${error ? `<p class="banner bad" role="alert">${e(error)}</p>` : ''}
<form method="post" action="/admin/login">
<label for="password">Palavra-passe</label>
<input id="password" type="password" name="password" autocomplete="current-password" required autofocus>
<button class="primary" type="submit">Entrar</button>
</form></section></main>`);
}

function slug(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

function options(list: { id: string; name: string }[], current: string, prefix = ''): string {
  const known = list.some((o) => o.id === current);
  return [
    '<option value="">— Sem configuração —</option>',
    ...(current && !known ? [`<option value="${e(current)}" selected>(já não existe: ${e(current)})</option>`] : []),
    ...list.map((o) => `<option value="${e(o.id)}"${o.id === current ? ' selected' : ''}>${e(prefix + o.name)}</option>`),
  ].join('');
}

function renderField(def: SettingDef, value: string, directory: DirectoryData, error?: string): string {
  const id = `f-${def.key}`;
  const help = def.help ? `<p class="help" id="${id}-help">${e(def.help)}</p>` : '';
  const err = error ? `<p class="err" role="alert">${e(error)}</p>` : '';
  const max = def.max ? ` maxlength="${def.max}"` : '';
  const describe = def.help ? ` aria-describedby="${id}-help"` : '';
  let control: string;
  switch (def.kind) {
    case 'channel':
      control = `<select id="${id}" name="${def.key}"${describe}>${options(directory.channels.filter((c) => c.type === 'text'), value, '# ')}</select>`;
      break;
    case 'category':
      control = `<select id="${id}" name="${def.key}"${describe}>${options(directory.channels.filter((c) => c.type === 'category'), value)}</select>`;
      break;
    case 'role':
      control = `<select id="${id}" name="${def.key}"${describe}>${options(directory.roles, value, '@')}</select>`;
      break;
    case 'roles': {
      const selected = new Set(value.split(',').filter(Boolean));
      const boxes = directory.roles.map((r) => `<label><input type="checkbox" name="${def.key}" value="${e(r.id)}"${selected.has(r.id) ? ' checked' : ''}> ${e(r.name)}</label>`).join('');
      return `<div class="field" role="group" aria-labelledby="${id}"><span class="label" id="${id}">${e(def.label)}</span>${help}<div class="roles">${boxes || '<span class="help">Sem cargos disponíveis.</span>'}</div>${err}</div>`;
    }
    case 'channels': {
      const selected = new Set(value.split(',').filter(Boolean));
      const boxes = directory.channels.filter((c) => c.type === 'text').map((c) => `<label><input type="checkbox" name="${def.key}" value="${e(c.id)}"${selected.has(c.id) ? ' checked' : ''}> # ${e(c.name)}</label>`).join('');
      return `<div class="field" role="group" aria-labelledby="${id}"><span class="label" id="${id}">${e(def.label)}</span>${help}<div class="roles">${boxes || '<span class="help">Sem canais.</span>'}</div>${err}</div>`;
    }
    case 'categories': {
      const selected = new Set(value.split(',').filter(Boolean));
      const boxes = directory.channels.filter((c) => c.type === 'category').map((c) => `<label><input type="checkbox" name="${def.key}" value="${e(c.id)}"${selected.has(c.id) ? ' checked' : ''}> ${e(c.name)}</label>`).join('');
      return `<div class="field" role="group" aria-labelledby="${id}"><span class="label" id="${id}">${e(def.label)}</span>${help}<div class="roles">${boxes || '<span class="help">Sem categorias.</span>'}</div>${err}</div>`;
    }
    case 'textarea':
      control = `<textarea id="${id}" name="${def.key}"${max}${describe}>${e(value)}</textarea>`;
      break;
    case 'url':
      control = `<input id="${id}" type="url" name="${def.key}" value="${e(value)}" placeholder="https://"${describe}>`;
      break;
    case 'color':
      control = `<input id="${id}" type="color" name="${def.key}" value="${e(value)}"${describe}>`;
      break;
    case 'toggle':
      return `<div class="field"><label class="toggle" for="${id}"><input id="${id}" type="checkbox" name="${def.key}" value="1"${value === '1' ? ' checked' : ''}${describe}> ${e(def.label)}</label>${help}${err}</div>`;
    case 'number':
      control = `<input id="${id}" type="number" inputmode="numeric" name="${def.key}" value="${e(value)}" min="${def.min ?? 0}"${def.max !== undefined ? ` max="${def.max}"` : ''}${describe}>`;
      break;
    default:
      control = `<input id="${id}" type="text" name="${def.key}" value="${e(value)}"${max}${describe}>`;
  }
  return `<div class="field"><label for="${id}">${e(def.label)}</label>${help}${control}${err}</div>`;
}

export interface SettingsView {
  settings: Settings;
  directory: DirectoryData;
  csrf: string;
  saved?: boolean;
  panelsSynced?: boolean;
  loadError?: boolean;
  errors?: Record<string, string>;
  draft?: Record<string, string>;
}

export function renderSettings(view: SettingsView): string {
  const { settings, directory, csrf, errors = {}, draft } = view;
  const groups = [...new Set(SETTINGS.map((s) => s.group))];
  const header = `<header class="top"><strong>Bot do Império Habblet</strong>
<form method="post" action="/admin/logout"><input type="hidden" name="csrf" value="${e(csrf)}"><button type="submit">Sair</button></form></header>`;

  if (view.loadError) {
    return page('Painel do bot', `${header}<main class="login"><p class="banner bad" role="alert">O bot não conseguiu ler os canais e cargos do Discord. Confirma se está ligado e tenta novamente.</p></main>`);
  }

  const banners = [
    view.saved ? '<p class="banner ok" role="status">Configuração guardada.</p>' : '',
    view.panelsSynced ? '<p class="banner ok" role="status">Mensagens fixas atualizadas.</p>' : '',
    Object.keys(errors).length ? `<div class="banner bad" role="alert">Nada foi guardado. Corrige: ${SETTINGS.filter((s) => errors[s.key]).map((s) => `<a href="#f-${s.key}">${e(s.group)} · ${e(s.label)}</a>`).join(', ')}.</div>` : '',
  ].join('');
  const sections = groups.map((group) => {
    const fields = SETTINGS.filter((s) => s.group === group)
      .map((def) => renderField(def, draft?.[def.key] ?? settings.get(def.key), directory, errors[def.key]))
      .join('');
    return `<section id="${slug(group)}"><h2>${e(group)}</h2>${fields}</section>`;
  }).join('');

  return page('Painel do bot', `${header}
<div class="layout">
<nav class="side" aria-label="Secções">${groups.map((g) => `<a href="#${slug(g)}">${e(g)}</a>`).join('')}<a href="#mensagens-fixas">Mensagens fixas</a></nav>
<main>${banners}
<form id="settings" method="post" action="/admin/settings"><input type="hidden" name="csrf" value="${e(csrf)}">${sections}</form>
<section id="mensagens-fixas"><h2>Mensagens fixas</h2>
<p class="help">Volta a publicar as mensagens de Verificação e da Central de Atendimento, caso tenham sido apagadas. Guarda primeiro as alterações, porque as que estiverem por guardar perdem-se.</p>
<form method="post" action="/admin/panels/sync"><input type="hidden" name="csrf" value="${e(csrf)}"><button type="submit">Republicar mensagens fixas</button></form>
</section>
</main></div>
<div class="bar"><div><button class="primary" type="submit" form="settings">Guardar alterações</button></div></div>`);
}
