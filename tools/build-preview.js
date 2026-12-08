// Arma una vista previa estática de la tienda en ./preview, sin servidor.
// Usa los productos y ajustes reales del servidor local (GET /api/store) y
// simula los pedidos en el navegador. Uso: npm start (en otra terminal) y luego npm run preview.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pub = path.join(root, 'public');
const out = path.join(root, 'preview');
const base = process.env.PREVIEW_FROM || 'http://localhost:3000';

const rel = s => s.replace(/(["'(])\/(fotos\/|icon\.svg|styles\.css|app\.js|manifest\.webmanifest)/g, '$1$2');

(async () => {
  const data = await (await fetch(`${base}/api/store`)).json();
  data.products.forEach(p => { if (p.image) p.image = p.image.replace(/^\//, ''); });

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'fotos'), { recursive: true });
  // Los videos subidos desde el panel se copian a ./videos para que la vista previa los muestre.
  for (const p of data.products) {
    if (!p.video) continue;
    const buf = Buffer.from(await (await fetch(base + p.video)).arrayBuffer());
    const name = `videos/${p.video.split('/').pop().replace(/\.mp4$/, '')}.mp4`;
    fs.mkdirSync(path.join(out, 'videos'), { recursive: true });
    fs.writeFileSync(path.join(out, name), buf);
    p.video = name;
  }
  for (const f of fs.readdirSync(path.join(pub, 'fotos'))) fs.copyFileSync(path.join(pub, 'fotos', f), path.join(out, 'fotos', f));
  fs.copyFileSync(path.join(pub, 'icon.svg'), path.join(out, 'icon.svg'));
  fs.writeFileSync(path.join(out, 'styles.css'), rel(fs.readFileSync(path.join(pub, 'styles.css'), 'utf8')));

  let js = fs.readFileSync(path.join(pub, 'app.js'), 'utf8');
  js = js.replace(/^if \('serviceWorker'.*$/m, '');
  fs.writeFileSync(path.join(out, 'app.js'), js);

  const shim = `<script>
(() => {
  const STORE = ${JSON.stringify(data)};
  const DELIVERY = { recoger: 'Entrega en persona', envio: 'Envío a domicilio' };
  const PAYMENT = { zelle: 'Zelle' };
  const money = n => Math.round(n * 100) / 100;
  const load = () => { try { return JSON.parse(localStorage.getItem('ma-preview-orders')) || {}; } catch (_) { return {}; } };
  const save = o => { try { localStorage.setItem('ma-preview-orders', JSON.stringify(o)); } catch (_) {} };
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const pub = o => ({ ...o, deliveryLabel: DELIVERY[o.delivery], paymentLabel: PAYMENT[o.payment] });
  const real = window.fetch.bind(window);
  window.fetch = async (url, opt = {}) => {
    const u = String(url);
    if (u === '/api/store') return reply(200, STORE);
    if (u === '/api/orders' && opt.method === 'POST') {
      const b = JSON.parse(opt.body || '{}'), s = STORE.settings;
      if (!DELIVERY[b.delivery]) return reply(400, { error: 'Elige cómo quieres recibir tu pedido.' });
      if (!PAYMENT[b.payment]) return reply(400, { error: 'Elige cómo vas a pagar.' });
      const lines = (b.items || []).map(i => { const p = STORE.products.find(x => x.id === Number(i.id)); return p && { name: p.name, price: p.price, qty: Number(i.qty) }; }).filter(Boolean);
      if (!lines.length && !b.special) return reply(400, { error: 'Tu carrito está vacío.' });
      const qty = lines.reduce((a, l) => a + l.qty, 0), subtotal = money(lines.reduce((a, l) => a + l.price * l.qty, 0));
      const discount = s.discountMin > 0 && s.discountPct > 0 && qty >= s.discountMin ? money(subtotal * s.discountPct / 100) : 0;
      const shipping = b.delivery === 'envio' ? Number(s.shippingCost) || 0 : 0;
      const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let f = 'MA-'; for (let i = 0; i < 6; i++) f += abc[Math.floor(Math.random() * abc.length)];
      const o = { folio: f, status: 'nuevo', name: b.name, phone: b.phone, createdAt: new Date().toISOString(), items: lines, subtotal, discount, shipping,
        total: money(subtotal - discount + shipping), special: b.special || '', delivery: b.delivery, payment: b.payment };
      const all = load(); all[f] = o; save(all);
      return reply(201, { order: pub(o) });
    }
    const m = u.match(/^\\/api\\/orders\\/([^?]+)\\?phone=(\\d+)/);
    if (m) {
      const o = load()[decodeURIComponent(m[1])];
      if (!o || !o.phone.endsWith(m[2])) return reply(404, { error: 'No encontramos ese pedido. Revisa el folio y los últimos 4 dígitos de tu teléfono.' });
      return reply(200, { order: pub(o) });
    }
    return real(url, opt);
  };
})();
</script>
<div style="position:fixed;left:8px;bottom:8px;z-index:9999;background:#222;color:#fff;font:12px/1.3 system-ui;padding:4px 8px;border-radius:6px;opacity:.75;pointer-events:none">Vista previa: los pedidos son de prueba</div>`;

  let html = rel(fs.readFileSync(path.join(pub, 'index.html'), 'utf8'));
  html = html.replace(/<link rel="manifest"[^>]*>\n?/, '');
  if (!/claude:search/.test(html)) html = html.replace(/(<\/title>)/, '$1\n<meta name="claude:search" content="Vista previa de una tienda en línea de llaveros artesanales en miniatura. Se puede ver el catálogo con fotos, agregar al carrito, hacer un pedido de prueba y rastrearlo por folio. Estilo de tienda colorida para celular.">');
  html = html.replace(/<script src="app\.js"/, `${shim}\n<script src="app.js"`);
  fs.writeFileSync(path.join(out, 'index.html'), html);
  console.log(`Vista previa lista en ${out} (${data.products.length} productos)`);
})().catch(e => { console.error('No se pudo armar la vista previa. ¿Está corriendo npm start?', e.message); process.exit(1); });
