'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const IDEAS = ['Concha de chocolate', 'Dona', 'Tamal', 'Taco', 'Elote', 'Cafecito de olla', 'Pan de muerto', 'Rosca de reyes'];
const STATUS_LABEL = { nuevo: 'Recibido', confirmado: 'Confirmado', pagado: 'Pagado', enviado: 'En camino', entregado: 'Entregado', cancelado: 'Cancelado' };
const FLOW = ['nuevo', 'confirmado', 'pagado', 'enviado', 'entregado'];

let S = { settings: {}, products: [] };
let fmt = n => '$' + n;
let step = 'cart';
let lastOrder = null;

/* ---------- Carrito guardado en el navegador ---------- */
const CART_KEY = 'ma-cart-v1', FORM_KEY = 'ma-form-v1';
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (_) { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
let cart = load(CART_KEY, { items: [], special: '' });
const persist = () => save(CART_KEY, cart);

const product = id => S.products.find(p => p.id === id);
function lines() {
  return cart.items.map(i => ({ ...i, p: product(i.id) })).filter(l => l.p);
}
function totals() {
  const ls = lines();
  const qty = ls.reduce((a, l) => a + l.qty, 0);
  const sub = ls.reduce((a, l) => a + l.qty * l.p.price, 0);
  const min = +S.settings.discountMin || 0, pct = +S.settings.discountPct || 0;
  const disc = min > 0 && pct > 0 && qty >= min ? Math.round(sub * pct) / 100 : 0;
  return { qty, sub, disc, tot: sub - disc, count: qty + (cart.special ? 1 : 0) };
}
function maxFor(p) { return p.stock == null ? 99 : p.stock; }
function addToCart(id, n = 1) {
  const p = product(id); if (!p) return;
  const it = cart.items.find(i => i.id === id);
  const cur = it ? it.qty : 0;
  if (cur + n > maxFor(p)) return toast(p.stock ? `Solo quedan ${p.stock} de ${p.name}` : `${p.name} está agotado`);
  if (it) it.qty += n; else cart.items.push({ id, qty: n });
  persist(); renderCart(); bump();
  toast(`Agregado: ${p.name}`);
}
function bump() { const b = $('#cartBtn'); b.animate?.([{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(1)' }], { duration: 300 }); }

/* ---------- Carga ---------- */
async function boot() {
  try {
    const r = await fetch('/api/store');
    if (!r.ok) throw new Error();
    S = await r.json();
  } catch (_) {
    $('#grid').innerHTML = ''; $('#loadErr').hidden = false; return;
  }
  const cur = S.settings.currency || 'USD';
  const whole = new Intl.NumberFormat('en-US', { style: 'currency', currency: cur, minimumFractionDigits: 0, maximumFractionDigits: 0 });
  const cents = new Intl.NumberFormat('en-US', { style: 'currency', currency: cur, minimumFractionDigits: 2, maximumFractionDigits: 2 });
  fmt = n => (Math.round(n * 100) % 100 ? cents : whole).format(n);
  cart.items = cart.items.filter(i => product(i.id));
  persist();
  applySettings(); renderGrid(); renderCart();
}
function applySettings() {
  const st = S.settings;
  document.querySelectorAll('[data-bind]').forEach(el => { if (st[el.dataset.bind]) el.textContent = st[el.dataset.bind]; });
  document.title = `${st.storeName} · Llaveros artesanales`;
  if (st.announcement) { $('#promoText').textContent = st.announcement; $('#promo').hidden = false; }
  const links = [];
  if (st.whatsapp) links.push(`<a href="${waLink('¡Hola! Tengo una pregunta sobre los llaveros.')}" target="_blank" rel="noopener">WhatsApp: ${esc(prettyPhone(st.whatsapp))}</a>`);
  if (st.instagram) links.push(`<a href="https://instagram.com/${esc(st.instagram.replace(/^@/, ''))}" target="_blank" rel="noopener">Instagram: ${esc(st.instagram)}</a>`);
  $('#contactLinks').innerHTML = links.join('');
  const imgs = S.products.filter(p => p.image).slice(0, 3);
  if (imgs.length === 3) $('#heroPics').querySelectorAll('img').forEach((im, i) => { im.src = imgs[[1, 0, 2][i]].image; });
}
const prettyPhone = n => { const d = String(n).replace(/\D/g, ''); const l = d.slice(-10); return `(${l.slice(0, 3)}) ${l.slice(3, 6)}-${l.slice(6)}`; };
function waLink(text) {
  const n = String(S.settings.whatsapp || '').replace(/\D/g, '');
  return `https://wa.me/${n}?text=${encodeURIComponent(text)}`;
}

/* ---------- Catálogo ---------- */
function stockBadge(p) {
  if (p.stock == null) return '';
  if (p.stock === 0) return '<span class="stock out">Agotado</span>';
  if (p.stock <= 3) return `<span class="stock low">¡Quedan ${p.stock}!</span>`;
  return '';
}
function renderGrid() {
  const g = $('#grid');
  if (!S.products.length) { g.innerHTML = '<p style="color:var(--muted)">Pronto tendremos llaveros nuevos. Escríbenos por WhatsApp.</p>'; return; }
  g.innerHTML = S.products.map(p => `
    <article class="item">
      <button class="ph" type="button" data-view="${p.id}" aria-label="Ver ${esc(p.name)} en grande">
        ${p.image ? `<img src="${esc(p.image)}" alt="Llavero ${esc(p.name)}" loading="lazy" width="400" height="500">` : ''}
        ${stockBadge(p)}
        ${p.video ? '<span class="vid-tag"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>Video</span>' : ''}
      </button>
      <div class="info">
        <h3>${esc(p.name)}</h3>
        <p class="desc">${esc(p.description)}</p>
        <div class="row"><span class="price">${fmt(p.price)}</span>
          <button class="add" type="button" data-add="${p.id}" ${p.stock === 0 ? 'disabled' : ''}>${p.stock === 0 ? 'Agotado' : 'Agregar'}</button></div>
      </div>
    </article>`).join('');
}
$('#grid').addEventListener('click', e => {
  const a = e.target.closest('[data-add]'); if (a) return addToCart(+a.dataset.add);
  const v = e.target.closest('[data-view]'); if (v) openView(+v.dataset.view);
});

/* ---------- Vista de producto ---------- */
const pv = $('#pv');
function openView(id) {
  const p = product(id); if (!p) return;
  const photo = p.image ? `<img src="${esc(p.image)}" alt="Llavero ${esc(p.name)}">` : '<div></div>';
  $('#pvIn').innerHTML = `
    ${p.video ? `<div class="pv-media">
        <video src="${esc(p.video)}" ${p.image ? `poster="${esc(p.image)}"` : ''} autoplay muted loop playsinline preload="metadata" aria-label="Video del llavero ${esc(p.name)}"></video>
        ${photo}
        <div class="pv-tabs" role="group" aria-label="Ver"><button type="button" data-pvm="video" aria-pressed="true">Video</button>${p.image ? '<button type="button" data-pvm="foto" aria-pressed="false">Foto</button>' : ''}</div>
        <button type="button" class="pv-sound" data-pvs aria-label="Activar sonido">Activar sonido</button>
      </div>` : photo}
    <div class="pv-info">
      <span class="eyebrow">Hecho a mano</span>
      <h2>${esc(p.name)}</h2>
      <div class="price">${fmt(p.price)}</div>
      <p class="desc">${esc(p.description)}</p>
      <p class="desc">Arcilla polimérica con barniz brillante y argolla metálica. Cada pieza es única.</p>
      ${p.stock != null && p.stock > 0 && p.stock <= 3 ? `<p class="err">¡Solo quedan ${p.stock}!</p>` : ''}
      <div class="qty" style="margin-top:6px"><button type="button" data-pvq="-1" aria-label="Menos">−</button><span id="pvQty">1</span><button type="button" data-pvq="1" aria-label="Más">+</button></div>
      <button class="btn btn-main" type="button" id="pvAdd" ${p.stock === 0 ? 'disabled' : ''}>${p.stock === 0 ? 'Agotado' : 'Agregar al carrito'}</button>
    </div>`;
  let q = 1;
  $('#pvIn').onclick = e => {
    const b = e.target.closest('[data-pvq]');
    if (b) { q = Math.max(1, Math.min(maxFor(p), q + +b.dataset.pvq)); $('#pvQty').textContent = q; }
    if (e.target.closest('#pvAdd')) { addToCart(p.id, q); pv.close(); }
    const media = $('#pvIn .pv-media'), vid = media && media.querySelector('video');
    const m = e.target.closest('[data-pvm]');
    if (m && vid) {
      const showVideo = m.dataset.pvm === 'video';
      media.classList.toggle('foto', !showVideo);
      media.querySelectorAll('[data-pvm]').forEach(x => x.setAttribute('aria-pressed', String(x === m)));
      if (showVideo) vid.play().catch(() => {}); else vid.pause();
    }
    const s = e.target.closest('[data-pvs]');
    if (s && vid) {
      vid.muted = !vid.muted; if (!vid.muted) vid.play().catch(() => {});
      s.textContent = vid.muted ? 'Activar sonido' : 'Silenciar'; s.setAttribute('aria-label', s.textContent);
    }
    if (vid && e.target === vid) { if (vid.paused) vid.play().catch(() => {}); else vid.pause(); }
  };
  pv.showModal();
}
$('#pvClose').onclick = () => pv.close();
pv.addEventListener('click', e => { if (e.target === pv) pv.close(); });
pv.addEventListener('close', () => { const v = $('#pvIn video'); if (v) v.pause(); });

/* ---------- Pedidos especiales ---------- */
const sText = $('#sText');
$('#ideas').innerHTML = IDEAS.map(i => `<button class="idea" type="button">${esc(i)}</button>`).join('');
$('#ideas').addEventListener('click', e => {
  const b = e.target.closest('.idea'); if (!b) return;
  sText.value = sText.value.trim() ? `${sText.value.trim()}, ${b.textContent}` : b.textContent;
  sText.focus();
});
$('#sAdd').addEventListener('click', () => {
  const v = sText.value.trim();
  if (!v) { toast('Escribe qué llavero quieres'); sText.focus(); return; }
  cart.special = cart.special ? `${cart.special}; ${v}` : v;
  sText.value = ''; persist(); renderCart(); bump();
  toast('Pedido especial agregado');
});

/* ---------- Carrito / pago ---------- */
const drawer = $('#drawer'), scrim = $('#scrim');
function openCart(s = 'cart') {
  if (s) step = s;
  $('#toast').hidden = true;
  renderCart();
  drawer.classList.add('open'); scrim.classList.add('open'); drawer.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  setTimeout(() => $('#closeDrawer').focus(), 50);
}
function closeCart() {
  drawer.classList.remove('open'); scrim.classList.remove('open'); drawer.setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
  if (step === 'done') step = 'cart';
}
$('#cartBtn').onclick = () => openCart('cart');
$('#floatBtn').onclick = e => { e.preventDefault(); openCart('cart'); };
$('#closeDrawer').onclick = closeCart;
scrim.onclick = closeCart;
document.addEventListener('keydown', e => { if (e.key === 'Escape' && drawer.classList.contains('open')) closeCart(); });

function renderCart() {
  const t = totals();
  $('#cartCount').hidden = !t.count; $('#cartCount').textContent = t.count;
  $('#floatBtn').hidden = !t.count || drawer.classList.contains('open');
  $('#floatTotal').textContent = t.qty ? fmt(t.tot) : 'pedido especial';
  document.querySelectorAll('#stepsMini span').forEach(s => s.classList.toggle('on', s.dataset.s === step));
  $('#drawerTitle').textContent = { cart: 'Tu carrito', checkout: 'Tus datos', done: '¡Pedido recibido!' }[step];
  if (step === 'done') return renderDone();
  if (!t.count) step = 'cart';
  if (step === 'checkout') return renderCheckout(t);

  const body = $('#drawerBody'), foot = $('#drawerFoot');
  if (!t.count) {
    body.innerHTML = `<div class="empty"><svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M6 7h12l-1.2 10.2a2 2 0 0 1-2 1.8H9.2a2 2 0 0 1-2-1.8L6 7Z"/><path d="M9 7a3 3 0 0 1 6 0"/></svg><p>Tu carrito está vacío.</p><button class="btn btn-main" type="button" id="goShop">Ver llaveros</button></div>`;
    foot.innerHTML = ''; foot.hidden = true;
    $('#goShop').onclick = () => { closeCart(); location.hash = 'catalogo'; };
    return;
  }
  foot.hidden = false;
  const min = +S.settings.discountMin || 0, pct = +S.settings.discountPct || 0;
  const missing = min - t.qty;
  body.innerHTML = `
    ${min && pct ? `<div class="progress">${missing > 0 ? `Agrega ${missing} llavero${missing > 1 ? 's' : ''} más y ahorra ${pct}%` : `¡Listo! Tienes ${pct}% de descuento 🎉`}
      <div class="bar"><i style="width:${Math.min(100, t.qty / min * 100)}%"></i></div></div>` : ''}
    ${lines().map(l => `
      <div class="line">
        ${l.p.image ? `<img src="${esc(l.p.image)}" alt="">` : '<div class="ph-mini">🔑</div>'}
        <div class="nm">${esc(l.p.name)}<small>${fmt(l.p.price)} c/u</small>
          <div class="qty"><button type="button" data-q="${l.id}" data-d="-1" aria-label="Quitar uno">−</button><span>${l.qty}</span><button type="button" data-q="${l.id}" data-d="1" aria-label="Agregar uno">+</button></div>
        </div>
        <div class="sub">${fmt(l.qty * l.p.price)}<br><button class="rm" type="button" data-rm="${l.id}">Quitar</button></div>
      </div>`).join('')}
    ${cart.special ? `
      <div class="line">
        <div class="ph-mini">✨</div>
        <div class="nm">Pedido especial<small>${esc(cart.special)}</small></div>
        <div class="sub">A cotizar<br><button class="rm" type="button" data-rm="special">Quitar</button></div>
      </div>` : ''}`;
  foot.innerHTML = `
    <div class="totals">
      <div><span>Subtotal</span><span>${fmt(t.sub)}</span></div>
      ${t.disc ? `<div class="disc"><span>Descuento ${pct}%</span><span>−${fmt(t.disc)}</span></div>` : ''}
      <div class="tot"><span>Total</span><span>${fmt(t.tot)}</span></div>
      ${cart.special ? '<small style="color:var(--muted)">+ pedido especial (te decimos el precio)</small>' : ''}
    </div>
    <button class="btn btn-main btn-block" type="button" id="toCheckout" ${S.settings.acceptingOrders === false ? 'disabled' : ''}>Continuar</button>
    ${S.settings.acceptingOrders === false ? '<p class="err">Por ahora no recibimos pedidos en línea. Escríbenos por WhatsApp.</p>' : ''}`;
  $('#toCheckout').onclick = () => { step = 'checkout'; renderCart(); };
}
$('#drawerBody').addEventListener('click', e => {
  const q = e.target.closest('[data-q]');
  if (q) {
    const it = cart.items.find(i => i.id === +q.dataset.q), p = product(+q.dataset.q);
    const n = it.qty + +q.dataset.d;
    if (n > maxFor(p)) return toast(`Solo quedan ${p.stock}`);
    if (n <= 0) cart.items = cart.items.filter(i => i !== it); else it.qty = n;
    persist(); renderCart(); return;
  }
  const r = e.target.closest('[data-rm]');
  if (r) {
    if (r.dataset.rm === 'special') cart.special = ''; else cart.items = cart.items.filter(i => i.id !== +r.dataset.rm);
    persist(); renderCart();
  }
});

function renderCheckout(t) {
  const f = load(FORM_KEY, {});
  const st = S.settings;
  const ship = +st.shippingCost || 0;
  $('#drawerBody').innerHTML = `
    <form id="coForm" class="stack" novalidate>
      <div class="field"><label class="lbl" for="fName">Nombre</label><input type="text" id="fName" autocomplete="name" maxlength="80" value="${esc(f.name || '')}" required></div>
      <div class="field"><label class="lbl" for="fPhone">WhatsApp o teléfono (10 dígitos)</label><input type="tel" id="fPhone" autocomplete="tel" inputmode="tel" maxlength="16" value="${esc(f.phone || '')}" required></div>
      <div class="field"><span class="lbl">¿Cómo lo recibes?</span>
        <div class="choice">
          <label><input type="radio" name="delivery" value="recoger" ${f.delivery !== 'envio' ? 'checked' : ''}><span><b>Entrega en persona</b><small>${esc(st.pickupInfo || '')}</small></span></label>
          <label><input type="radio" name="delivery" value="envio" ${f.delivery === 'envio' ? 'checked' : ''}><span><b>Envío a domicilio</b><small>${ship ? `Costo de envío: ${fmt(ship)}` : 'Te confirmamos el costo por WhatsApp'}</small></span></label>
        </div></div>
      <div class="field" id="addrField" ${f.delivery === 'envio' ? '' : 'hidden'}><label class="lbl" for="fAddr">Dirección completa</label><textarea id="fAddr" autocomplete="street-address" maxlength="300" placeholder="Calle, número, colonia, ciudad y código postal">${esc(f.address || '')}</textarea></div>
      <div class="field"><span class="lbl">¿Cómo pagas?</span>
        <div class="choice">
          <label><input type="radio" name="payment" value="zelle" checked><span><b>Zelle</b><small>Te mandamos los datos al confirmar</small></span></label>
        </div></div>
      <div class="field"><label class="lbl" for="fNotes">Notas (opcional)</label><textarea id="fNotes" maxlength="500" placeholder="Colores, para cuándo lo necesitas, etc."></textarea></div>
      <p class="err" id="coErr" hidden></p>
    </form>`;
  const foot = $('#drawerFoot'); foot.hidden = false;
  const shipNow = () => document.querySelector('input[name=delivery]:checked')?.value === 'envio' ? ship : 0;
  const paint = () => {
    foot.innerHTML = `
      <div class="totals">
        ${t.disc ? `<div class="disc"><span>Descuento</span><span>−${fmt(t.disc)}</span></div>` : ''}
        ${shipNow() ? `<div><span>Envío</span><span>${fmt(shipNow())}</span></div>` : ''}
        <div class="tot"><span>Total</span><span>${fmt(t.tot + shipNow())}</span></div>
      </div>
      <button class="btn btn-main btn-block" type="submit" form="coForm" id="placeBtn">Hacer pedido</button>
      <button class="btn btn-ghost btn-block" type="button" id="backCart">Volver al carrito</button>`;
    $('#backCart').onclick = () => { step = 'cart'; renderCart(); };
  };
  paint();
  const form = $('#coForm');
  form.addEventListener('change', e => {
    remember();
    // Solo el tipo de entrega cambia el total. Volver a dibujar el pie en otros cambios
    // reemplazaba el botón justo cuando el cliente lo tocaba al salir de un campo.
    if (e.target.name !== 'delivery') return;
    $('#addrField').hidden = form.delivery.value !== 'envio';
    paint();
  });
  form.addEventListener('input', remember);
  function remember() {
    save(FORM_KEY, { name: $('#fName').value, phone: $('#fPhone').value, delivery: form.delivery.value, payment: form.payment.value, address: $('#fAddr').value });
  }
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('#coErr'); err.hidden = true;
    const phone = $('#fPhone').value.replace(/\D/g, '');
    const fail = (m, el) => { err.textContent = m; err.hidden = false; el?.focus(); };
    if ($('#fName').value.trim().length < 2) return fail('Escribe tu nombre.', $('#fName'));
    if (phone.length < 10) return fail('Escribe tu teléfono a 10 dígitos.', $('#fPhone'));
    if (form.delivery.value === 'envio' && $('#fAddr').value.trim().length < 8) return fail('Escribe tu dirección completa para el envío.', $('#fAddr'));
    const btn = $('#placeBtn'); btn.disabled = true; btn.textContent = 'Enviando pedido…';
    try {
      const r = await fetch('/api/orders', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: $('#fName').value, phone, delivery: form.delivery.value, payment: form.payment.value,
          address: $('#fAddr').value, notes: $('#fNotes').value, special: cart.special, items: cart.items
        })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || 'No se pudo enviar tu pedido. Intenta de nuevo.');
      lastOrder = data.order;
      try { localStorage.setItem('ma-last-order', JSON.stringify({ folio: lastOrder.folio, phone: phone.slice(-4) })); } catch (_) {}
      cart = { items: [], special: '' }; persist();
      step = 'done'; renderCart();
      boot();
    } catch (ex) {
      fail(ex.message);
      btn.disabled = false; btn.textContent = 'Hacer pedido';
    }
  });
}

function orderText(o) {
  let m = `¡Hola! Acabo de hacer el pedido *${o.folio}*:\n`;
  o.items.forEach(i => { m += `• ${i.qty} x ${i.name} (${fmt(i.qty * i.price)})\n`; });
  if (o.special) m += `• Pedido especial: ${o.special}\n`;
  if (o.discount) m += `Descuento: −${fmt(o.discount)}\n`;
  if (o.shipping) m += `Envío: ${fmt(o.shipping)}\n`;
  m += `Total: ${fmt(o.total)}${o.special ? ' + especial a cotizar' : ''}\nEntrega: ${o.deliveryLabel}\nPago: ${o.paymentLabel}\nNombre: ${o.name}`;
  return m;
}
function renderDone() {
  const o = lastOrder; if (!o) { step = 'cart'; return renderCart(); }
  const st = S.settings;
  $('#drawerBody').innerHTML = `
    <div class="done">
      <div class="check"><svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="m5 12 5 5L20 7"/></svg></div>
      <p>Gracias, ${esc(o.name)}. Tu folio es:</p>
      <div class="folio">${esc(o.folio)}</div>
      <p style="color:var(--muted)">Guárdalo para rastrear tu pedido. Total: <b>${fmt(o.total)}</b>${o.special ? ' + especial a cotizar' : ''}</p>
      <div class="box"><b>Siguiente paso:</b> mándanos tu pedido por WhatsApp para confirmarlo.
${esc(st.paymentInstructions || '')}</div>
    </div>`;
  $('#drawerFoot').hidden = false;
  $('#drawerFoot').innerHTML = `
    ${st.whatsapp ? `<a class="btn btn-wa btn-block" href="${waLink(orderText(o))}" target="_blank" rel="noopener">Confirmar por WhatsApp</a>` : ''}
    <button class="btn btn-ghost btn-block" type="button" id="doneClose">Seguir viendo</button>`;
  $('#doneClose').onclick = closeCart;
}

/* ---------- Rastreo ---------- */
try {
  const lo = JSON.parse(localStorage.getItem('ma-last-order'));
  if (lo) { $('#tFolio').value = lo.folio; $('#tPhone').value = lo.phone; }
} catch (_) {}
$('#trackForm').addEventListener('submit', async e => {
  e.preventDefault();
  const out = $('#trackResult');
  const folio = $('#tFolio').value.trim().toUpperCase(), ph = $('#tPhone').value.replace(/\D/g, '');
  if (!folio || ph.length !== 4) { out.innerHTML = '<p class="err">Escribe el folio y 4 dígitos.</p>'; return; }
  out.innerHTML = '<p>Buscando…</p>';
  try {
    const r = await fetch(`/api/orders/${encodeURIComponent(folio)}?phone=${ph}`);
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    const o = d.order, idx = FLOW.indexOf(o.status);
    out.innerHTML = `<div class="box" style="white-space:normal">
      <b>${esc(o.folio)}</b> · ${new Date(o.createdAt).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' })}<br>
      Estado: <b>${STATUS_LABEL[o.status] || o.status}</b> · Total ${fmt(o.total)}
      ${o.status === 'cancelado' ? '' : `<div class="timeline">${FLOW.map((s, i) => `<span class="${i <= idx ? 'on' : ''}">${STATUS_LABEL[s]}</span>`).join('')}</div>`}
    </div>`;
  } catch (ex) { out.innerHTML = `<p class="err">${esc(ex.message || 'No se pudo buscar. Intenta de nuevo.')}</p>`; }
});

/* ---------- Varios ---------- */
let tt;
function toast(msg) { const el = $('#toast'); el.textContent = msg; el.hidden = false; clearTimeout(tt); tt = setTimeout(() => { el.hidden = true; }, 2000); }
addEventListener('scroll', () => $('#top').classList.toggle('scrolled', scrollY > 10), { passive: true });

let deferred;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; $('#installBtn').hidden = false; });
$('#installBtn').onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('#installBtn').hidden = true; };
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));

boot();
