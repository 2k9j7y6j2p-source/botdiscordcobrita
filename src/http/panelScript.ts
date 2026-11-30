/**
 * JavaScript do painel, servido pelo próprio bot em /admin/painel.js (a política de segurança só deixa
 * correr scripts do mesmo endereço). Sem ele o painel continua a funcionar: mostra todas as secções juntas.
 */

/** Corre no <head>: aplica o tema escolhido antes de desenhar, para não piscar. */
export const THEME_SCRIPT = `try{var t=localStorage.getItem('painel-tema');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t;}catch(e){}`;

export const PANEL_SCRIPT = String.raw`(function () {
  'use strict';
  var root = document.documentElement;
  root.classList.add('js');

  // --- Tema claro / escuro ---
  var themeButtons = document.querySelectorAll('[data-theme-set]');
  function currentTheme() {
    return root.dataset.theme || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  }
  function paintTheme() {
    themeButtons.forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.themeSet === currentTheme())); });
  }
  themeButtons.forEach(function (b) {
    b.addEventListener('click', function () {
      root.dataset.theme = b.dataset.themeSet;
      try { localStorage.setItem('painel-tema', b.dataset.themeSet); } catch (e) {}
      paintTheme();
    });
  });
  paintTheme();

  // --- Abas ---
  var links = document.querySelectorAll('[data-tab-link]');
  var panes = document.querySelectorAll('[data-tabs]');
  var content = document.querySelector('[data-content]');
  var ids = Array.prototype.map.call(links, function (a) { return a.dataset.tabLink; });
  function show(tab, scrollTo) {
    if (ids.indexOf(tab) < 0) tab = ids[0];
    links.forEach(function (a) {
      var on = a.dataset.tabLink === tab;
      a.classList.toggle('on', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    var preview = false;
    panes.forEach(function (p) {
      var on = p.dataset.tabs.split(' ').indexOf(tab) >= 0;
      p.classList.toggle('on', on);
      if (on && p.classList.contains('preview')) preview = true;
    });
    if (content) content.classList.toggle('with-preview', preview);
    if (scrollTo) { scrollTo.scrollIntoView({ block: 'center' }); if (scrollTo.focus) scrollTo.focus({ preventScroll: true }); }
    else window.scrollTo(0, 0);
  }
  function fromHash() {
    var h = decodeURIComponent(location.hash.slice(1));
    if (ids.indexOf(h) >= 0) return show(h);
    // Link para um campo (por exemplo, nos erros): abre a aba onde ele está.
    var el = h && document.getElementById(h);
    var pane = el && el.closest('[data-tabs]');
    if (pane) return show(pane.dataset.tabs.split(' ')[0], el);
    show(ids[0]);
  }
  window.addEventListener('hashchange', fromHash);
  fromHash();

  var form = document.getElementById('settings');
  if (!form) return;
  var bar = document.querySelector('[data-bar]');
  var barText = document.querySelector('[data-bar-text]');
  var dirty = false;
  function setDirty(v) {
    dirty = v;
    if (bar) bar.classList.toggle('dirty', v);
    if (barText) barText.textContent = v ? 'Existem alterações por guardar' : 'Tudo guardado.';
  }
  form.addEventListener('submit', function () { dirty = false; });
  window.addEventListener('beforeunload', function (ev) { if (dirty) { ev.preventDefault(); ev.returnValue = ''; } });

  // --- Estado "Configurado" ao mudar um canal ou cargo ---
  function updatePill(sel) {
    if (sel.tagName !== 'SELECT') return;
    sel.classList.toggle('empty', !sel.value);
    var row = sel.closest('[data-field]');
    var p = row && row.querySelector('[data-pill]');
    if (!p) return;
    p.className = 'pill ' + (sel.value ? 'ok' : 'none');
    p.textContent = sel.value ? 'Configurado' : '';
  }
  form.addEventListener('change', function (ev) { updatePill(ev.target); setDirty(true); preview(); });
  form.addEventListener('input', function () { setDirty(true); preview(); });

  // --- Imagens: o arquivo é enviado logo e o campo guarda o endereço ---
  var csrf = form.dataset.csrf;
  function setImage(field, url) {
    var hidden = field.querySelector('input[type=hidden]');
    var box = field.querySelector('[data-image-box]');
    var remove = field.querySelector('[data-image-remove]');
    hidden.value = url;
    box.textContent = '';
    if (url) { var img = new Image(); img.alt = ''; img.src = url; box.appendChild(img); } else box.textContent = 'Sem imagem';
    remove.hidden = !url;
    var label = field.querySelector('.file-btn');
    if (label && label.firstChild && label.childNodes[1]) label.childNodes[1].nodeValue = url ? ' Trocar imagem' : ' Enviar imagem';
  }
  document.querySelectorAll('[data-image]').forEach(function (field) {
    var file = field.querySelector('input[type=file]');
    var msg = field.querySelector('[data-image-msg]');
    function say(text, bad) { msg.textContent = text; msg.classList.toggle('bad', !!bad); }
    file.addEventListener('change', function (ev) {
      ev.stopPropagation();
      var f = file.files && file.files[0];
      file.value = '';
      if (!f) return;
      if (f.size > 8 * 1024 * 1024) return say('A imagem passa de 8 MB.', true);
      say('A enviar…');
      fetch('/admin/upload', { method: 'POST', headers: { 'content-type': f.type || 'application/octet-stream', 'x-csrf': csrf }, body: f, credentials: 'same-origin' })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
        .then(function (res) {
          if (!res.ok || !res.j.url) return say(res.j.error || 'Não foi possível enviar.', true);
          setImage(field, res.j.url);
          say('Imagem enviada. Clique em Guardar alterações.');
          setDirty(true); preview();
        })
        .catch(function () { say('Não foi possível enviar. Tente de novo.', true); });
    });
    field.querySelector('[data-image-remove]').addEventListener('click', function () {
      setImage(field, ''); say('Imagem removida. Clique em Guardar alterações.'); setDirty(true); preview();
    });
  });

  // --- Restaurar: volta ao que está guardado ---
  var restore = document.querySelector('[data-restore]');
  if (restore) restore.addEventListener('click', function () {
    form.reset();
    document.querySelectorAll('[data-image]').forEach(function (field) {
      setImage(field, field.querySelector('input[type=hidden]').dataset.original || '');
      field.querySelector('[data-image-msg]').textContent = 'PNG, JPG, GIF ou WEBP, até 8 MB.';
    });
    form.querySelectorAll('select').forEach(updatePill);
    setDirty(false); preview();
  });

  // --- Pré-visualização das boas-vindas ---
  var box = document.querySelector('[data-preview]');
  var vars = {};
  try { vars = JSON.parse(box ? box.dataset.vars : '{}'); } catch (e) {}
  function esc(t) { return t.replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function val(name) { var el = form.elements[name]; return el ? el.value : ''; }
  function rich(t) {
    return esc(t)
      .replace(/\{(user|verificationChannel)\}/g, function (_m, n) { return '<span class="mention">' + esc(vars[n] || '') + '</span>'; })
      .replace(/\{(\w+)\}/g, function (m, n) { return n in vars ? esc(vars[n]) : m; })
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\n/g, '<br>');
  }
  function preview() {
    if (!box) return;
    var title = box.querySelector('[data-p-title]');
    var desc = box.querySelector('[data-p-desc]');
    var image = box.querySelector('[data-p-image]');
    var embed = box.querySelector('[data-p-embed]');
    var foot = box.querySelector('[data-p-foot]');
    title.textContent = val('welcome_title').replace(/\{(\w+)\}/g, function (m, n) { return n in vars ? vars[n] : m; });
    desc.innerHTML = rich(val('welcome_message'));
    var color = val('embed_color'); if (/^#[0-9a-fA-F]{6}$/.test(color)) embed.style.borderLeftColor = color;
    var url = val('welcome_image_url');
    var logo = (document.querySelector('.brand img') || {}).getAttribute ? document.querySelector('.brand img').getAttribute('src') : '';
    var hasImg = image.classList.contains('ph') ? null : image.querySelector('img');
    if (url && (!hasImg || hasImg.getAttribute('src') !== url)) {
      image.className = 'eimg'; image.textContent = ''; var img = new Image(); img.alt = ''; img.src = url; image.appendChild(img);
    } else if (!url && !image.classList.contains('ph')) {
      image.className = 'eimg ph';
      image.innerHTML = '<div><img src="' + esc(logo) + '" alt=""><b>Império</b><span>HABBLET</span></div>';
    }
    var icon = val('embed_footer_icon_url');
    foot.innerHTML = (icon ? '<img src="' + esc(icon) + '" alt="">' : '') + '<span>' + esc(val('embed_footer')) + '</span>';
  }
})();
`;
