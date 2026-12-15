'use strict';
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const { createStore } = require('./db');

const PORT = process.env.PORT || 3000;
const PROD = process.env.NODE_ENV === 'production';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || (PROD ? '' : 'admin');
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const TZ = process.env.STORE_TZ || 'America/Mexico_City';

const STATUSES = ['nuevo', 'confirmado', 'pagado', 'enviado', 'entregado', 'cancelado'];
const DELIVERY = { recoger: 'Entrega en persona', envio: 'Envío a domicilio' };
// Formas de pago que se ofrecen ahora; las demás quedan solo para mostrar pedidos viejos.
const PAYMENT = { zelle: 'Zelle' };
const PAYMENT_LABEL = { ...PAYMENT, transferencia: 'Transferencia', efectivo: 'Efectivo al entregar' };

const DEFAULT_SETTINGS = {
  storeName: process.env.STORE_NAME || 'Mini Antojos',
  tagline: 'Antojitos mexicanos en miniatura, modelados a mano para tus llaves.',
  whatsapp: process.env.STORE_WHATSAPP || '',
  instagram: process.env.STORE_INSTAGRAM || '',
  currency: 'USD',
  discountMin: 3,
  discountPct: 15,
  shippingCost: 0,
  pickupInfo: 'Acordamos el punto de entrega por WhatsApp.',
  paymentInstructions: 'Al confirmar tu pedido por WhatsApp te mandamos los datos para pagar por Zelle.',
  announcement: 'Especial Navidad: lleva 3 o más y ahorra 15%',
  acceptingOrders: true
};
const SEED = [
  { name: 'Concha rosa', description: 'La clásica de fresa, con su costra rayadita y todo.', price: 7, image: '/fotos/concha-rosa.webp', stock: null, active: true, sort: 1 },
  { name: 'Concha de vainilla', description: 'Amarilla y doradita, como recién salida del horno.', price: 7, image: '/fotos/concha-vainilla.webp', video: '/videos/concha-vainilla.mp4', stock: null, active: true, sort: 2 },
  { name: 'Molcajete', description: 'Con su tejolote y textura de piedra volcánica.', price: 7, image: '/fotos/molcajete.webp', video: '/videos/molcajete.mp4', stock: null, active: true, sort: 3 }
];

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const money = n => Math.round(n * 100) / 100;
const CURRENCY = 'USD'; // La tienda vende en Estados Unidos.
const VIDEO_MAX = 25 * 1024 * 1024; // 25 MB: unos 15 segundos de video del celular.
const digits = s => String(s || '').replace(/\D/g, '');

/* ---------- Límite de solicitudes simple ---------- */
const hits = new Map();
function rateLimit(name, max, windowMs) {
  return (req, res, next) => {
    const key = name + ':' + req.ip, now = Date.now();
    let h = hits.get(key);
    if (!h || h.reset < now) { h = { count: 0, reset: now + windowMs }; hits.set(key, h); }
    if (++h.count > max) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos y vuelve a intentar.' });
    next();
  };
}
setInterval(() => { const now = Date.now(); for (const [k, h] of hits) if (h.reset < now) hits.delete(k); }, 600000).unref();

/* ---------- Sesión de administración ---------- */
const sign = v => crypto.createHmac('sha256', SECRET).update(v).digest('base64url');
const makeToken = () => { const exp = String(Date.now() + 7 * 864e5); return exp + '.' + sign(exp); };
function validToken(t) {
  if (!t) return false;
  const [exp, sig] = t.split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const good = sign(exp);
  return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good));
}
function cookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(c => {
    const i = c.indexOf('='); if (i > 0) out[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim());
  });
  return out;
}
const requireAdmin = (req, res, next) => (validToken(cookies(req).adm) ? next() : res.status(401).json({ error: 'Inicia sesión para continuar.' }));
const sameSecret = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(), crypto.createHash('sha256').update(b).digest());

/* ---------- Lógica de pedidos ---------- */
function makeFolio(settings) {
  const prefix = (settings.storeName || 'P').replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase() || 'PD';
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = ''; for (const b of crypto.randomBytes(6)) s += abc[b % abc.length];
  return `${prefix}-${s}`;
}
function quote(settings, lines) {
  const qty = lines.reduce((a, l) => a + l.qty, 0);
  const subtotal = money(lines.reduce((a, l) => a + l.price * l.qty, 0));
  const min = Number(settings.discountMin) || 0, pct = Number(settings.discountPct) || 0;
  const discount = min > 0 && pct > 0 && qty >= min ? money(subtotal * pct / 100) : 0;
  return { qty, subtotal, discount };
}
const publicOrder = o => ({
  folio: o.folio, status: o.status, name: o.name, createdAt: o.createdAt, items: o.items.map(({ name, price, qty }) => ({ name, price, qty })),
  subtotal: o.subtotal, discount: o.discount, shipping: o.shipping, total: o.total, special: o.special,
  delivery: o.delivery, deliveryLabel: DELIVERY[o.delivery], payment: o.payment, paymentLabel: PAYMENT_LABEL[o.payment] || o.payment
});

function cleanProduct(b) {
  const name = str(b.name, 80);
  if (!name) throw new HttpError(400, 'El producto necesita un nombre.');
  const price = Number(b.price);
  if (!Number.isFinite(price) || price < 0 || price > 1e6) throw new HttpError(400, 'Escribe un precio válido.');
  let stock = b.stock === '' || b.stock == null ? null : Number(b.stock);
  if (stock != null && (!Number.isInteger(stock) || stock < 0)) throw new HttpError(400, 'Las existencias deben ser un número entero o quedar vacías.');
  const image = str(b.image, 300);
  if (image && !image.startsWith('/')) throw new HttpError(400, 'Sube la foto desde el panel.');
  const video = str(b.video, 300);
  if (video && !/^\/(vid\/[a-f0-9]{24}|videos\/[a-z0-9-]+\.mp4)$/.test(video)) throw new HttpError(400, 'Sube el video desde el panel.');
  return { name, description: str(b.description, 400), price: money(price), image, video, stock, active: b.active !== false, sort: Number.parseInt(b.sort, 10) || 0 };
}
function cleanSettings(b, prev) {
  const s = { ...prev };
  for (const k of ['storeName', 'tagline', 'instagram', 'pickupInfo', 'paymentInstructions', 'announcement']) if (k in b) s[k] = str(b[k], k === 'paymentInstructions' ? 800 : 300);
  if ('whatsapp' in b) s.whatsapp = digits(b.whatsapp).slice(0, 15);
  for (const k of ['discountMin', 'discountPct', 'shippingCost']) if (k in b) {
    const v = Number(b[k]); if (!Number.isFinite(v) || v < 0) throw new HttpError(400, 'Revisa los números de descuento y envío.'); s[k] = v;
  }
  if (s.discountPct > 90) throw new HttpError(400, 'El descuento no puede ser mayor a 90%.');
  if ('acceptingOrders' in b) s.acceptingOrders = !!b.acceptingOrders;
  if (!s.storeName) throw new HttpError(400, 'La tienda necesita un nombre.');
  return s;
}

/* ---------- App ---------- */
async function main() {
  const store = await createStore(DEFAULT_SETTINGS, SEED);
  // Pone los videos de la concha de vainilla y del molcajete en las tiendas que ya existían, una sola vez:
  // si después se quita o se cambia desde el panel, se respeta.
  await store.runOnce('video-concha-vainilla', async () => {
    for (const p of await store.listProducts(true)) {
      if (p.image === '/fotos/concha-vainilla.webp' && !p.video) await store.saveProduct({ ...p, video: '/videos/concha-vainilla.mp4' });
    }
  });
  await store.runOnce('video-molcajete', async () => {
    for (const p of await store.listProducts(true)) {
      if (p.image === '/fotos/molcajete.webp' && !p.video) await store.saveProduct({ ...p, video: '/videos/molcajete.mp4' });
    }
  });
  // Los ajustes guardados antes pueden traer MXN; la moneda siempre es la de la tienda.
  const getSettings = async () => {
    const s = await store.getSettings();
    return { ...s, whatsapp: s.whatsapp || DEFAULT_SETTINGS.whatsapp, currency: CURRENCY };
  };
  // El WhatsApp de la tienda es de Estados Unidos: si quedó guardado con el código de México (52 + 10 dígitos),
  // se cambia una sola vez a 1 + los mismos 10 dígitos. Después se respeta lo que se ponga en Ajustes.
  await store.runOnce('whatsapp-codigo-1', async () => {
    const s = await store.getSettings();
    const d = String(s.whatsapp || '').replace(/\D/g, '');
    if (d.length === 12 && d.startsWith('52')) await store.saveSettings({ ...s, whatsapp: '1' + d.slice(2) });
  });
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'SAMEORIGIN' });
    next();
  });
  app.use(express.json({ limit: '8mb' }));

  app.get('/api/health', (req, res) => res.json({ ok: true, store: store.kind }));

  app.get('/api/store', wrap(async (req, res) => {
    const [settings, products] = await Promise.all([getSettings(), store.listProducts(false)]);
    res.set('Cache-Control', 'no-store');
    res.json({ settings, products });
  }));

  app.post('/api/orders', rateLimit('order', 15, 3600e3), wrap(async (req, res) => {
    const settings = await getSettings();
    if (!settings.acceptingOrders) throw new HttpError(409, 'Por ahora no estamos recibiendo pedidos en línea. Escríbenos por WhatsApp.');
    const b = req.body || {};
    const name = str(b.name, 80), phone = digits(b.phone).slice(0, 15);
    const delivery = DELIVERY[b.delivery] ? b.delivery : null, payment = PAYMENT[b.payment] ? b.payment : null;
    const address = str(b.address, 300), notes = str(b.notes, 500), special = str(b.special, 500);
    if (name.length < 2) throw new HttpError(400, 'Escribe tu nombre.');
    if (phone.length < 10) throw new HttpError(400, 'Escribe tu teléfono a 10 dígitos.');
    if (!delivery) throw new HttpError(400, 'Elige cómo quieres recibir tu pedido.');
    if (!payment) throw new HttpError(400, 'Elige cómo vas a pagar.');
    if (delivery === 'envio' && address.length < 8) throw new HttpError(400, 'Escribe tu dirección completa para el envío.');

    const merged = new Map();
    for (const it of Array.isArray(b.items) ? b.items.slice(0, 40) : []) {
      const id = Number.parseInt(it && it.id, 10), qty = Number.parseInt(it && it.qty, 10);
      if (id > 0 && qty > 0) merged.set(id, Math.min(99, (merged.get(id) || 0) + qty));
    }
    const items = [...merged].map(([id, qty]) => ({ id, qty }));
    if (!items.length && !special) throw new HttpError(400, 'Tu carrito está vacío.');

    const order = await store.placeOrder(items.map(i => i.id), products => {
      const lines = items.map(i => {
        const p = products.find(x => x.id === i.id);
        if (!p || !p.active) throw new HttpError(409, 'Un producto de tu carrito ya no está disponible. Actualiza la página.');
        if (p.stock != null && p.stock < i.qty) throw new HttpError(409, p.stock > 0 ? `Solo quedan ${p.stock} de “${p.name}”. Ajusta la cantidad.` : `“${p.name}” se agotó. Quítalo del carrito.`);
        return { id: p.id, name: p.name, price: p.price, qty: i.qty };
      });
      const { subtotal, discount } = quote(settings, lines);
      const shipping = delivery === 'envio' ? Number(settings.shippingCost) || 0 : 0;
      return {
        folio: makeFolio(settings), name, phone, delivery, address: delivery === 'envio' ? address : '', payment, notes, special,
        items: lines, subtotal, discount, shipping, total: money(subtotal - discount + shipping), status: 'nuevo'
      };
    });
    res.status(201).json({ order: publicOrder(order) });
  }));

  app.get('/api/orders/:folio', rateLimit('track', 40, 600e3), wrap(async (req, res) => {
    const o = await store.getOrderByFolio(str(req.params.folio, 20).toUpperCase());
    const last4 = digits(req.query.phone).slice(-4);
    if (!o || last4.length < 4 || !o.phone.endsWith(last4)) throw new HttpError(404, 'No encontramos ese pedido. Revisa el folio y los últimos 4 dígitos de tu teléfono.');
    res.json({ order: publicOrder(o) });
  }));

  app.get('/img/:id', wrap(async (req, res) => {
    const img = /^[a-f0-9]{24}$/.test(req.params.id) ? await store.getImage(req.params.id) : null;
    if (!img || !img.mime.startsWith('image/')) return res.status(404).end();
    res.set({ 'Content-Type': img.mime, 'Cache-Control': 'public, max-age=31536000, immutable' }).send(img.data);
  }));

  /* ----- Administración ----- */
  app.post('/api/admin/login', rateLimit('login', 10, 900e3), (req, res) => {
    const pw = str(req.body && req.body.password, 200);
    if (!ADMIN_PASSWORD) return res.status(503).json({ error: 'Falta configurar ADMIN_PASSWORD en el servidor.' });
    if (!pw || !sameSecret(pw, ADMIN_PASSWORD)) return res.status(401).json({ error: 'Contraseña incorrecta.' });
    res.cookie('adm', makeToken(), { httpOnly: true, secure: PROD, sameSite: 'strict', maxAge: 7 * 864e5, path: '/' });
    res.json({ ok: true });
  });
  app.post('/api/admin/logout', (req, res) => { res.clearCookie('adm', { path: '/' }); res.json({ ok: true }); });
  app.get('/api/admin/me', requireAdmin, (req, res) => res.json({ ok: true }));

  app.get('/api/admin/orders', requireAdmin, wrap(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ orders: await store.listOrders(), statuses: STATUSES, delivery: DELIVERY, payment: PAYMENT_LABEL });
  }));
  app.patch('/api/admin/orders/:id', requireAdmin, wrap(async (req, res) => {
    const b = req.body || {};
    const status = b.status == null ? undefined : String(b.status);
    if (status && !STATUSES.includes(status)) throw new HttpError(400, 'Estado no válido.');
    let total;
    if (b.total != null && b.total !== '') { total = Number(b.total); if (!Number.isFinite(total) || total < 0) throw new HttpError(400, 'Total no válido.'); total = money(total); }
    const o = await store.updateOrder(Number(req.params.id), { status, adminNote: b.adminNote == null ? undefined : str(b.adminNote, 500), total });
    if (!o) throw new HttpError(404, 'Pedido no encontrado.');
    res.json({ order: o });
  }));

  app.get('/api/admin/stats', requireAdmin, wrap(async (req, res) => {
    const orders = await store.listOrders();
    const day = d => new Date(d).toLocaleDateString('en-CA', { timeZone: TZ });
    const today = day(Date.now());
    const since = days => day(Date.now() - days * 864e5);
    const valid = orders.filter(o => o.status !== 'cancelado');
    const sum = list => money(list.reduce((a, o) => a + o.total, 0));
    const top = {};
    valid.forEach(o => o.items.forEach(i => { top[i.name] = (top[i.name] || 0) + i.qty; }));
    const series = [];
    for (let i = 13; i >= 0; i--) {
      const d = since(i);
      series.push({ date: d, total: sum(valid.filter(o => day(o.createdAt) === d)), count: valid.filter(o => day(o.createdAt) === d).length });
    }
    res.json({
      today: { total: sum(valid.filter(o => day(o.createdAt) === today)), count: valid.filter(o => day(o.createdAt) === today).length },
      week: { total: sum(valid.filter(o => day(o.createdAt) > since(7))), count: valid.filter(o => day(o.createdAt) > since(7)).length },
      month: { total: sum(valid.filter(o => day(o.createdAt) > since(30))), count: valid.filter(o => day(o.createdAt) > since(30)).length },
      pending: orders.filter(o => ['nuevo', 'confirmado'].includes(o.status)).length,
      byStatus: STATUSES.map(s => ({ status: s, count: orders.filter(o => o.status === s).length })),
      top: Object.entries(top).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, qty]) => ({ name, qty })),
      series
    });
  }));

  // Videos de producto: se suben como archivo (sin base64) y se sirven por partes,
  // porque Safari en iPhone solo reproduce videos que se pueden pedir por rangos.
  const VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'];
  app.post('/api/admin/videos', requireAdmin, express.raw({ type: VIDEO_TYPES, limit: VIDEO_MAX }), wrap(async (req, res) => {
    const mime = String(req.headers['content-type'] || '').split(';')[0];
    if (!VIDEO_TYPES.includes(mime) || !Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, 'Sube un video MP4 o MOV.');
    const id = crypto.randomBytes(12).toString('hex');
    await store.saveImage(id, mime, req.body);
    res.status(201).json({ url: `/vid/${id}` });
  }));
  app.get('/vid/:id', wrap(async (req, res) => {
    const v = /^[a-f0-9]{24}$/.test(req.params.id) ? await store.getImage(req.params.id) : null;
    if (!v || !v.mime.startsWith('video/')) return res.status(404).end();
    const size = v.data.length;
    res.set({ 'Content-Type': v.mime === 'video/quicktime' ? 'video/mp4' : v.mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=31536000, immutable' });
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (!m || (m[1] === '' && m[2] === '')) return res.set('Content-Length', size).send(v.data);
    let start = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1]);
    let end = m[1] !== '' && m[2] !== '' ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size || start > end) return res.status(416).set('Content-Range', `bytes */${size}`).end();
    res.status(206).set({ 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 }).send(v.data.subarray(start, end + 1));
  }));

  app.get('/api/admin/products', requireAdmin, wrap(async (req, res) => res.json({ products: await store.listProducts(true) })));
  app.post('/api/admin/products', requireAdmin, wrap(async (req, res) => res.status(201).json({ product: await store.saveProduct(cleanProduct(req.body || {})) })));
  app.put('/api/admin/products/:id', requireAdmin, wrap(async (req, res) => {
    const p = await store.saveProduct({ ...cleanProduct(req.body || {}), id: Number(req.params.id) });
    if (!p) throw new HttpError(404, 'Producto no encontrado.');
    res.json({ product: p });
  }));
  app.delete('/api/admin/products/:id', requireAdmin, wrap(async (req, res) => { await store.deleteProduct(Number(req.params.id)); res.json({ ok: true }); }));

  app.post('/api/admin/images', requireAdmin, wrap(async (req, res) => {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String((req.body && req.body.data) || ''));
    if (!m) throw new HttpError(400, 'Sube una imagen JPG, PNG o WEBP.');
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 4 * 1024 * 1024) throw new HttpError(400, 'La imagen pesa más de 4 MB.');
    const id = crypto.randomBytes(12).toString('hex');
    await store.saveImage(id, m[1], buf);
    res.status(201).json({ url: `/img/${id}` });
  }));

  app.get('/api/admin/settings', requireAdmin, wrap(async (req, res) => res.json({ settings: await getSettings() })));
  app.put('/api/admin/settings', requireAdmin, wrap(async (req, res) => {
    const prev = await getSettings();
    res.json({ settings: await store.saveSettings(cleanSettings(req.body || {}, prev)) });
  }));

  /* ----- Archivos ----- */
  const pub = path.join(__dirname, 'public');
  app.get('/admin', (req, res) => res.sendFile(path.join(pub, 'admin.html')));
  app.get('/sw.js', (req, res) => { res.set('Cache-Control', 'no-cache'); res.sendFile(path.join(pub, 'sw.js')); });
  app.use(express.static(pub, { maxAge: '1h', index: 'index.html' }));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Ruta no encontrada.' }));
  app.use((req, res) => res.status(404).sendFile(path.join(pub, 'index.html')));

  app.use((err, req, res, next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'El archivo es demasiado grande.' });
    console.error(err);
    res.status(500).json({ error: 'Algo falló en el servidor. Intenta de nuevo.' });
  });

  app.listen(PORT, () => console.log(`Tienda lista en el puerto ${PORT} (${store.kind})`));
}

main().catch(err => { console.error('No se pudo iniciar:', err); process.exit(1); });
