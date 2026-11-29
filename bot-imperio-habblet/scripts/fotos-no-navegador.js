/**
 * Gera as fotos dos raros como aparecem no jogo "Qual o mais caro?".
 *
 * Como usar:
 * 1. Abre https://imperiohabblet.com/valores no navegador.
 * 2. Cola este ficheiro na consola (F12 → Consola) e carrega em Enter.
 * 3. Espera pelo download de "fotos-raros-jogo.json", que demora cerca de um minuto.
 * 4. No terminal, corre:
 *      node scripts/importar-fotos.mjs ~/Downloads/fotos-raros-jogo.json
 *
 * Cada raro é desenhado a partir do seu ficheiro .nitro do Habblet: as camadas a 64 px, na direção 4
 * (ou na 2), com a cor da variante (`rare_fan*8` = cor 8). A imagem final é ampliada 2 vezes,
 * sem ficar desfocada.
 */
(async () => {
  const BASE = 'https://images.habblet.city/habblet-asset-bundles/libraries/furniture/';

  /** Um .nitro é uma lista de ficheiros comprimidos com zlib: [nome, tamanho, dados]. */
  async function nitro(name) {
    const r = await fetch(BASE + encodeURIComponent(name) + '.nitro');
    if (!r.ok) throw new Error('status ' + r.status);
    const buf = new DataView(await r.arrayBuffer());
    let o = 0;
    const n = buf.getUint16(o); o += 2;
    const files = {};
    for (let k = 0; k < n; k++) {
      const nl = buf.getUint16(o); o += 2;
      const fname = new TextDecoder().decode(new Uint8Array(buf.buffer, o, nl)); o += nl;
      const len = buf.getUint32(o); o += 4;
      const comp = new Uint8Array(buf.buffer, o, len); o += len;
      files[fname] = new Uint8Array(await new Response(new Blob([comp]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    }
    return files;
  }

  async function render(codigo, scale = 2) {
    const [name, colorStr] = codigo.split('*');
    const files = await nitro(name);
    const j = JSON.parse(new TextDecoder().decode(files[Object.keys(files).find((k) => k.endsWith('.json'))]));
    const sheet = await createImageBitmap(new Blob([files[Object.keys(files).find((k) => k.endsWith('.png'))]], { type: 'image/png' }));
    const vis = (j.visualizations || []).find((v) => v.size === 64);
    if (!vis) throw new Error('sem 64');
    const dirs = Object.keys(vis.directions || {}).map(Number);
    const dir = [4, 2, 0, 6, ...dirs].find((d) => dirs.includes(d)) ?? 0;
    const frames = j.spritesheet?.frames || {};
    const color = colorStr != null ? vis.colors?.[colorStr]?.layers : null;
    const parts = [];
    for (let i = 0; i < vis.layerCount; i++) {
      const own = `${name}_64_${String.fromCharCode(97 + i)}_${dir}_0`;
      const asset = j.assets?.[own];
      if (!asset) continue;
      const src = asset.source || own;
      const fr = frames[`${name}_${src}.png`] || frames[src + '.png'] || frames[`${name}_${src}`] || frames[src];
      if (!fr) continue;
      const L = { ...(vis.layers?.[i] || {}), ...(vis.directions?.[dir]?.layers?.[i] || {}) };
      const w = fr.frame.w, h = fr.frame.h;
      parts.push({
        i, fr: fr.frame, w, h, flip: !!asset.flipH,
        x: asset.flipH ? asset.x - w : -asset.x, y: -asset.y,
        z: L.z ?? 0, alpha: L.alpha != null ? L.alpha / 255 : 1, ink: L.ink, tint: color?.[i]?.color,
      });
    }
    if (!parts.length) throw new Error('sem camadas');
    parts.sort((a, b) => a.z - b.z || a.i - b.i);
    const minX = Math.min(...parts.map((p) => p.x)), minY = Math.min(...parts.map((p) => p.y));
    const W = Math.max(...parts.map((p) => p.x + p.w)) - minX, H = Math.max(...parts.map((p) => p.y + p.h)) - minY;
    const c = new OffscreenCanvas(W * scale, H * scale);
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.scale(scale, scale);
    for (const p of parts) {
      const t = new OffscreenCanvas(p.w, p.h);
      const tg = t.getContext('2d');
      const draw = () => {
        tg.setTransform(1, 0, 0, 1, 0, 0);
        if (p.flip) { tg.translate(p.w, 0); tg.scale(-1, 1); }
        tg.drawImage(sheet, p.fr.x, p.fr.y, p.w, p.h, 0, 0, p.w, p.h);
      };
      draw();
      if (p.tint != null) {
        tg.setTransform(1, 0, 0, 1, 0, 0);
        tg.globalCompositeOperation = 'multiply';
        tg.fillStyle = '#' + Number(p.tint).toString(16).padStart(6, '0');
        tg.fillRect(0, 0, p.w, p.h);
        tg.globalCompositeOperation = 'destination-in';
        draw();
      }
      g.globalAlpha = p.alpha;
      g.globalCompositeOperation = p.ink === 'ADD' ? 'lighter' : 'source-over';
      g.drawImage(t, p.x - minX, p.y - minY);
    }
    return c.convertToBlob({ type: 'image/png' });
  }

  const html = await (await fetch('/valores')).text();
  const codes = [...new Set([...html.matchAll(/\\?"classname\\?":\\?"([^"\\]+)/g)].map((m) => m[1]))];
  const dados = {};
  const falhas = [];
  let i = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (i < codes.length) {
      const cod = codes[i++];
      try {
        const b = await render(cod);
        dados[cod] = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result.split(',')[1]); fr.readAsDataURL(b); });
      } catch (e) {
        falhas.push(`${cod}: ${e.message}`);
      }
    }
  }));
  console.log(`Fotos: ${Object.keys(dados).length} de ${codes.length}`, falhas);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(dados)], { type: 'application/json' }));
  a.download = 'fotos-raros-jogo.json';
  a.click();
})();
