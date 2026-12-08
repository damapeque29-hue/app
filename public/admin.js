'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nfWhole = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0 });
const nfCents = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt = n => (Math.round((n || 0) * 100) % 100 ? nfCents : nfWhole).format(n || 0);
const LABEL = { nuevo: 'Nuevo', confirmado: 'Confirmado', pagado: 'Pagado', enviado: 'Enviado', entregado: 'Entregado', cancelado: 'Cancelado' };
const when = d => new Date(d).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

let tab = 'resumen', orders = [], meta = {}, filter = 'activos', query = '', products = [], editing = null;

async function api(url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401) { showLogin(); throw new Error(d.error || 'Inicia sesión.'); }
  if (!r.ok) throw new Error(d.error || 'Algo falló. Intenta de nuevo.');
  return d;
}
let tt;
function toast(m) { const el = $('#toast'); el.textContent = m; el.hidden = false; clearTimeout(tt); tt = setTimeout(() => { el.hidden = true; }, 2200); }

/* ---------- Sesión ---------- */
function showLogin() { $('#appView').hidden = true; $('#loginView').hidden = false; setTimeout(() => $('#pw').focus(), 30); }
async function showApp() { $('#loginView').hidden = true; $('#appView').hidden = false; await refreshOrders(); render(); }
$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('#loginErr'); err.hidden = true;
  try { await api('/api/admin/login', { method: 'POST', body: { password: $('#pw').value } }); $('#pw').value = ''; showApp(); }
  catch (ex) { if ($('#loginView').hidden) showLogin(); err.textContent = ex.message; err.hidden = false; }
});
$('#logout').onclick = async () => { await fetch('/api/admin/logout', { method: 'POST' }); showLogin(); };

/* ---------- Pestañas ---------- */
document.querySelector('.tabs').addEventListener('click', e => {
  const b = e.target.closest('[data-tab]'); if (!b) return;
  tab = b.dataset.tab; editing = null;
  document.querySelectorAll('.tabs [data-tab]').forEach(x => x.setAttribute('aria-selected', x === b));
  render();
});
async function refreshOrders() {
  const d = await api('/api/admin/orders');
  const prevNew = orders.filter(o => o.status === 'nuevo').length;
  orders = d.orders; meta = d;
  const pend = orders.filter(o => o.status === 'nuevo').length;
  $('#pendBadge').hidden = !pend; $('#pendBadge').textContent = pend;
  document.title = pend ? `(${pend}) Panel de ventas` : 'Panel de ventas';
  return pend > prevNew && prevNew >= 0;
}
setInterval(async () => {
  if ($('#appView').hidden) return;
  try {
    const before = orders.length;
    await refreshOrders();
    if (orders.length > before) { toast('¡Llegó un pedido nuevo!'); if (tab === 'pedidos' || tab === 'resumen') render(); }
  } catch (_) {}
}, 30000);

function render() {
  ({ resumen: renderResumen, pedidos: renderPedidos, productos: renderProductos, ajustes: renderAjustes })[tab]();
}

/* ---------- Resumen ---------- */
async function renderResumen() {
  const v = $('#view');
  v.innerHTML = '<p class="muted">Cargando…</p>';
  const s = await api('/api/admin/stats');
  const max = Math.max(1, ...s.series.map(x => x.total));
  v.innerHTML = `
    <div class="kpis">
      <div class="kpi ${s.pending ? 'alert' : ''}"><small>Por atender</small><b>${s.pending}</b><span>pedidos nuevos o por confirmar</span></div>
      <div class="kpi"><small>Hoy</small><b>${fmt(s.today.total)}</b><span>${s.today.count} pedido${s.today.count === 1 ? '' : 's'}</span></div>
      <div class="kpi"><small>Últimos 7 días</small><b>${fmt(s.week.total)}</b><span>${s.week.count} pedidos</span></div>
      <div class="kpi"><small>Últimos 30 días</small><b>${fmt(s.month.total)}</b><span>${s.month.count} pedidos</span></div>
    </div>
    <div class="two">
      <div class="panel"><h3>Ventas de las últimas 2 semanas</h3>
        <div class="chart" role="img" aria-label="Ventas por día">
          ${s.series.map(d => `<div class="col ${d.total ? '' : 'zero'}" title="${d.date}: ${fmt(d.total)} (${d.count} pedidos)">
            <div class="b" style="height:${(d.total / max) * 100}%"></div><small>${Number(d.date.slice(8))}</small></div>`).join('')}
        </div>
        <p class="muted" style="font-size:.85rem;margin-top:8px">No cuenta pedidos cancelados.</p>
      </div>
      <div class="panel"><h3>Lo más vendido</h3>
        ${s.top.length ? `<ul class="list">${s.top.map(t => `<li><span>${esc(t.name)}</span><b>${t.qty}</b></li>`).join('')}</ul>` : '<p class="muted">Aún no hay ventas.</p>'}
        <h3 style="margin-top:20px">Pedidos por estado</h3>
        <ul class="list">${s.byStatus.map(b => `<li><span>${LABEL[b.status]}</span><b>${b.count}</b></li>`).join('')}</ul>
      </div>
    </div>`;
}

/* ---------- Pedidos ---------- */
function renderPedidos() {
  const v = $('#view');
  const FILTERS = { activos: 'Por atender', todos: 'Todos', ...LABEL };
  const list = orders.filter(o => {
    if (filter === 'activos' && !['nuevo', 'confirmado', 'pagado', 'enviado'].includes(o.status)) return false;
    if (filter !== 'activos' && filter !== 'todos' && o.status !== filter) return false;
    if (query) { const q = query.toLowerCase(); return (o.folio + ' ' + o.name + ' ' + o.phone).toLowerCase().includes(q); }
    return true;
  });
  v.innerHTML = `
    <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center">
      <div class="chips">${Object.entries(FILTERS).map(([k, l]) => `<button class="chip" type="button" data-f="${k}" aria-pressed="${k === filter}">${l}</button>`).join('')}</div>
      <input type="text" class="search" id="q" placeholder="Buscar folio, nombre o teléfono" value="${esc(query)}">
    </div>
    <div class="orders">${list.length ? list.map(orderCard).join('') : '<p class="muted">No hay pedidos aquí.</p>'}</div>`;
  v.querySelector('.chips').onclick = e => { const b = e.target.closest('[data-f]'); if (b) { filter = b.dataset.f; renderPedidos(); } };
  const q = $('#q');
  q.oninput = () => { query = q.value; const pos = q.selectionStart; renderPedidos(); const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); };
}
function waFor(o) {
  const phone = o.phone.length === 10 ? '1' + o.phone : o.phone;
  const msg = `¡Hola ${o.name}! Te escribo de la tienda por tu pedido ${o.folio} por ${fmt(o.total)}.`;
  return `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`;
}
function orderCard(o) {
  return `<article class="order" data-s="${o.status}" data-id="${o.id}">
    <div class="o-head"><div><b>${esc(o.folio)}</b> <span class="pill">${LABEL[o.status]}</span></div><span class="o-meta">${when(o.createdAt)}</span></div>
    <div><b>${esc(o.name)}</b> · <span class="o-meta">${esc(o.phone)}</span><br>
      <span class="o-meta">${esc(meta.delivery?.[o.delivery] || o.delivery)} · ${esc(meta.payment?.[o.payment] || o.payment)}</span>
      ${o.address ? `<br><span class="o-meta">📍 ${esc(o.address)}</span>` : ''}</div>
    <ul class="o-items">
      ${o.items.map(i => `<li>${i.qty} × ${esc(i.name)} — ${fmt(i.qty * i.price)}</li>`).join('')}
      ${o.special ? `<li><b>Especial:</b> ${esc(o.special)}</li>` : ''}
    </ul>
    ${o.notes ? `<div class="o-meta">📝 ${esc(o.notes)}</div>` : ''}
    <div><b>Total ${fmt(o.total)}</b>${o.discount ? ` <span class="o-meta">(descuento ${fmt(o.discount)})</span>` : ''}${o.shipping ? ` <span class="o-meta">+ envío ${fmt(o.shipping)}</span>` : ''}</div>
    <div class="o-actions">
      <select data-status aria-label="Estado del pedido">${(meta.statuses || []).map(s => `<option value="${s}" ${s === o.status ? 'selected' : ''}>${LABEL[s]}</option>`).join('')}</select>
      <a class="btn btn-sm btn-wa" href="${waFor(o)}" target="_blank" rel="noopener">WhatsApp</a>
      ${o.special ? `<button class="btn btn-sm btn-ghost" type="button" data-total>Ajustar total</button>` : ''}
      <button class="btn btn-sm btn-ghost" type="button" data-note>${o.adminNote ? 'Editar nota' : 'Agregar nota'}</button>
    </div>
    ${o.adminNote ? `<div class="o-meta">🔒 ${esc(o.adminNote)}</div>` : ''}
    <div data-edit hidden></div>
  </article>`;
}
$('#view').addEventListener('change', async e => {
  const sel = e.target.closest('[data-status]'); if (!sel) return;
  const id = +sel.closest('.order').dataset.id;
  try { await api(`/api/admin/orders/${id}`, { method: 'PATCH', body: { status: sel.value } }); toast(`Pedido marcado como ${LABEL[sel.value].toLowerCase()}`); await refreshOrders(); renderPedidos(); }
  catch (ex) { toast(ex.message); }
});
$('#view').addEventListener('click', async e => {
  const card = e.target.closest('.order');
  if (card && (e.target.closest('[data-note]') || e.target.closest('[data-total]'))) {
    const o = orders.find(x => x.id === +card.dataset.id), isTotal = !!e.target.closest('[data-total]');
    const box = card.querySelector('[data-edit]'); box.hidden = false;
    box.innerHTML = isTotal
      ? `<div class="o-actions"><input type="number" min="0" step="0.5" value="${o.total}" style="width:140px" aria-label="Nuevo total"><button class="btn btn-sm btn-main" data-save="total" type="button">Guardar total</button></div>`
      : `<div class="stack"><textarea maxlength="500" aria-label="Nota interna">${esc(o.adminNote)}</textarea><button class="btn btn-sm btn-main" data-save="note" type="button">Guardar nota</button></div>`;
    box.querySelector('input,textarea').focus();
    return;
  }
  const sv = e.target.closest('[data-save]');
  if (sv && card) {
    const box = card.querySelector('[data-edit]'), val = box.querySelector('input,textarea').value;
    try {
      await api(`/api/admin/orders/${card.dataset.id}`, { method: 'PATCH', body: sv.dataset.save === 'total' ? { total: val } : { adminNote: val } });
      toast('Guardado'); await refreshOrders(); renderPedidos();
    } catch (ex) { toast(ex.message); }
  }
});

/* ---------- Productos ---------- */
async function renderProductos() {
  const v = $('#view');
  if (editing) return renderEditor();
  v.innerHTML = '<p class="muted">Cargando…</p>';
  products = (await api('/api/admin/products')).products;
  v.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
      <h2>Productos</h2><button class="btn btn-main" type="button" id="newProd">+ Nuevo producto</button>
    </div>
    <div class="prods">${products.map(p => `
      <div class="prod">
        ${p.image ? `<img src="${esc(p.image)}" alt="">` : '<div class="ph0"></div>'}
        <div class="nm"><b>${esc(p.name)}</b> ${p.active ? '' : '<span class="pill">Oculto</span>'} ${p.video ? '<span class="pill">Video</span>' : ''}
          <small>${fmt(p.price)} · ${p.stock == null ? 'Sin límite de existencias' : p.stock === 0 ? 'Agotado' : `${p.stock} en existencia`}</small></div>
        <button class="btn btn-sm btn-ghost" type="button" data-edit-p="${p.id}">Editar</button>
      </div>`).join('') || '<p class="muted">Aún no tienes productos.</p>'}</div>`;
  $('#newProd').onclick = () => { editing = { name: '', description: '', price: '', stock: '', image: '', active: true, sort: products.length + 1 }; renderEditor(); };
  v.querySelectorAll('[data-edit-p]').forEach(b => b.onclick = () => { editing = { ...products.find(p => p.id === +b.dataset.editP) }; renderEditor(); });
}
function renderEditor() {
  const p = editing, v = $('#view');
  v.innerHTML = `
    <div><button class="btn btn-sm btn-ghost" type="button" id="back">← Productos</button></div>
    <form class="panel stack" id="pForm" novalidate>
      <h2>${p.id ? 'Editar producto' : 'Nuevo producto'}</h2>
      <div class="img-pick">
        <span id="imgPrev">${p.image ? `<img src="${esc(p.image)}" alt="">` : '<div class="ph0"></div>'}</span>
        <div class="stack"><label class="btn btn-sm btn-ghost" for="pImg" style="cursor:pointer">Subir foto</label>
          <input type="file" id="pImg" accept="image/*" class="sr"><small class="muted">Se ajusta sola. Usa fotos verticales.</small></div>
      </div>
      <div class="img-pick">
        <span id="vidPrev">${vidPreview(p.video)}</span>
        <div class="stack"><div class="o-actions" style="margin:0"><label class="btn btn-sm btn-ghost" for="pVid" style="cursor:pointer">${p.video ? 'Cambiar video' : 'Subir video'}</label>
          ${p.video ? '<button class="btn btn-sm btn-ghost" type="button" id="vidDel">Quitar video</button>' : ''}</div>
          <input type="file" id="pVid" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov" class="sr">
          <small class="muted">Opcional. Un video corto (5 a 15 segundos), MP4 o MOV, de hasta 25 MB. Se ve al abrir el llavero en grande.</small></div>
      </div>
      <div class="form-grid">
        <div class="field full"><label class="lbl" for="pName">Nombre</label><input type="text" id="pName" maxlength="80" value="${esc(p.name)}" required></div>
        <div class="field full"><label class="lbl" for="pDesc">Descripción</label><textarea id="pDesc" maxlength="400">${esc(p.description)}</textarea></div>
        <div class="field"><label class="lbl" for="pPrice">Precio (USD)</label><input type="number" id="pPrice" min="0" step="0.5" value="${p.price}" required></div>
        <div class="field"><label class="lbl" for="pStock">Existencias</label><input type="number" id="pStock" min="0" step="1" value="${p.stock ?? ''}" placeholder="Vacío = sin límite"></div>
        <div class="field"><label class="lbl" for="pSort">Orden en el catálogo</label><input type="number" id="pSort" step="1" value="${p.sort || 0}"></div>
        <label class="switch"><input type="checkbox" id="pActive" ${p.active ? 'checked' : ''}> Visible en la tienda</label>
      </div>
      <p class="err" id="pErr" hidden></p>
      <div class="o-actions">
        <button class="btn btn-main" type="submit">Guardar</button>
        ${p.id ? '<button class="btn btn-ghost" type="button" id="del">Eliminar</button><span id="delConfirm" hidden><span class="err">¿Seguro? </span><button class="btn btn-sm btn-main" type="button" id="delYes">Sí, eliminar</button></span>' : ''}
      </div>
    </form>`;
  $('#back').onclick = () => { editing = null; renderProductos(); };
  $('#pImg').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    $('#imgPrev').innerHTML = '<div class="ph0" style="display:grid;place-items:center">…</div>';
    try {
      const data = await resize(f);
      const r = await api('/api/admin/images', { method: 'POST', body: { data } });
      editing.image = r.url; $('#imgPrev').innerHTML = `<img src="${r.url}" alt="">`; toast('Foto subida');
    } catch (ex) { toast(ex.message); $('#imgPrev').innerHTML = editing.image ? `<img src="${esc(editing.image)}" alt="">` : '<div class="ph0"></div>'; }
  };
  $('#pVid').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    const type = f.type || (/\.mov$/i.test(f.name) ? 'video/quicktime' : 'video/mp4');
    if (f.size > 25 * 1024 * 1024) { toast('El video pesa más de 25 MB. Recórtalo a unos 15 segundos.'); e.target.value = ''; return; }
    $('#vidPrev').innerHTML = '<div class="ph0" style="display:grid;place-items:center;font-size:.8rem">Subiendo…</div>';
    try {
      const r = await fetch('/api/admin/videos', { method: 'POST', headers: { 'Content-Type': type }, body: f });
      const d = await r.json().catch(() => ({}));
      if (r.status === 413) throw new Error('El video pesa más de 25 MB. Recórtalo a unos 15 segundos.');
      if (!r.ok) throw new Error(d.error || 'No se pudo subir el video.');
      editing.video = d.url; toast('Video subido. Dale Guardar para que salga en la tienda.');
    } catch (ex) { toast(ex.message); }
    renderEditorKeep();
  };
  if ($('#vidDel')) $('#vidDel').onclick = () => { editing.video = ''; renderEditorKeep(); };
  $('#pForm').onsubmit = async e => {
    e.preventDefault();
    const body = { name: $('#pName').value, description: $('#pDesc').value, price: $('#pPrice').value, stock: $('#pStock').value, sort: $('#pSort').value, active: $('#pActive').checked, image: editing.image, video: editing.video || '' };
    try {
      await api(p.id ? `/api/admin/products/${p.id}` : '/api/admin/products', { method: p.id ? 'PUT' : 'POST', body });
      toast('Producto guardado'); editing = null; renderProductos();
    } catch (ex) { $('#pErr').textContent = ex.message; $('#pErr').hidden = false; }
  };
  if (p.id) {
    $('#del').onclick = () => { $('#delConfirm').hidden = false; };
    $('#delYes').onclick = async () => { try { await api(`/api/admin/products/${p.id}`, { method: 'DELETE' }); toast('Producto eliminado'); editing = null; renderProductos(); } catch (ex) { toast(ex.message); } };
  }
}
function vidPreview(url) {
  return url ? `<video src="${esc(url)}" muted loop autoplay playsinline style="width:96px;height:120px;object-fit:cover;border-radius:14px;background:var(--photo)"></video>` : '<div class="ph0" style="display:grid;place-items:center;font-size:.8rem;color:var(--muted)">Sin video</div>';
}
// Vuelve a dibujar el editor sin perder lo que ya se escribió.
function renderEditorKeep() {
  Object.assign(editing, { name: $('#pName').value, description: $('#pDesc').value, price: $('#pPrice').value, stock: $('#pStock').value, sort: $('#pSort').value, active: $('#pActive').checked });
  renderEditor();
}
function resize(file) {
  return new Promise((ok, bad) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const max = 1100, k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      let d = c.toDataURL('image/webp', 0.85);
      if (!d.startsWith('data:image/webp')) d = c.toDataURL('image/jpeg', 0.85);
      ok(d);
    };
    img.onerror = () => bad(new Error('No se pudo leer la imagen.'));
    img.src = url;
  });
}

/* ---------- Ajustes ---------- */
async function renderAjustes() {
  const v = $('#view');
  v.innerHTML = '<p class="muted">Cargando…</p>';
  const s = (await api('/api/admin/settings')).settings;
  v.innerHTML = `
    <form class="panel stack" id="sForm" novalidate>
      <h2>Ajustes de la tienda</h2>
      <div class="form-grid">
        <div class="field"><label class="lbl" for="sName">Nombre de la tienda</label><input type="text" id="sName" value="${esc(s.storeName)}" maxlength="60"></div>
        <div class="field"><label class="lbl" for="sWa">WhatsApp (con código de país)</label><input type="tel" id="sWa" value="${esc(s.whatsapp)}" placeholder="15551234567"></div>
        <div class="field full"><label class="lbl" for="sTag">Frase de la portada</label><input type="text" id="sTag" value="${esc(s.tagline)}" maxlength="200"></div>
        <div class="field"><label class="lbl" for="sIg">Instagram</label><input type="text" id="sIg" value="${esc(s.instagram)}" placeholder="@tutienda"></div>
        <div class="field"><label class="lbl" for="sAnn">Aviso de promoción (franja de arriba)</label><input type="text" id="sAnn" value="${esc(s.announcement)}" maxlength="200" placeholder="Vacío = sin aviso"></div>
        <div class="field"><label class="lbl" for="sMin">Descuento desde (piezas)</label><input type="number" id="sMin" min="0" value="${s.discountMin}"></div>
        <div class="field"><label class="lbl" for="sPct">Descuento (%)</label><input type="number" id="sPct" min="0" max="90" value="${s.discountPct}"></div>
        <div class="field"><label class="lbl" for="sShip">Costo de envío (0 = se acuerda por WhatsApp)</label><input type="number" id="sShip" min="0" step="1" value="${s.shippingCost}"></div>
        <div class="field"><label class="lbl" for="sPick">Texto de entrega en persona</label><input type="text" id="sPick" value="${esc(s.pickupInfo)}" maxlength="200"></div>
        <div class="field full"><label class="lbl" for="sPay">Datos de Zelle (se muestran al terminar un pedido)</label><textarea id="sPay" maxlength="800" placeholder="Nombre y teléfono o correo registrado en Zelle">${esc(s.paymentInstructions)}</textarea></div>
        <label class="switch full"><input type="checkbox" id="sOpen" ${s.acceptingOrders ? 'checked' : ''}> Recibir pedidos en línea</label>
      </div>
      <p class="err" id="sErr" hidden></p>
      <div><button class="btn btn-main" type="submit">Guardar ajustes</button></div>
    </form>`;
  $('#sForm').onsubmit = async e => {
    e.preventDefault();
    try {
      await api('/api/admin/settings', { method: 'PUT', body: {
        storeName: $('#sName').value, whatsapp: $('#sWa').value, tagline: $('#sTag').value, instagram: $('#sIg').value,
        announcement: $('#sAnn').value, discountMin: $('#sMin').value, discountPct: $('#sPct').value, shippingCost: $('#sShip').value,
        pickupInfo: $('#sPick').value, paymentInstructions: $('#sPay').value, acceptingOrders: $('#sOpen').checked
      } });
      $('#sErr').hidden = true; toast('Ajustes guardados');
    } catch (ex) { $('#sErr').textContent = ex.message; $('#sErr').hidden = false; }
  };
}

/* ---------- Inicio ---------- */
fetch('/api/admin/me').then(r => (r.ok ? showApp() : showLogin())).catch(showLogin);
