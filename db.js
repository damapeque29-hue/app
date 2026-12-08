'use strict';
// Almacenamiento: PostgreSQL si hay DATABASE_URL; si no, un archivo JSON local (solo para pruebas).
const fs = require('fs');
const path = require('path');

const num = v => (v == null ? null : Number(v));

function normProduct(r) {
  return {
    id: Number(r.id), name: r.name, description: r.description || '', price: num(r.price),
    image: r.image || '', video: r.video || '', stock: r.stock == null ? null : Number(r.stock), active: !!r.active, sort: Number(r.sort || 0)
  };
}
function normOrder(r) {
  return {
    id: Number(r.id), folio: r.folio, name: r.customer_name ?? r.name, phone: r.phone,
    delivery: r.delivery_method ?? r.delivery, address: r.address || '', payment: r.payment_method ?? r.payment,
    notes: r.notes || '', special: r.special || '', items: typeof r.items === 'string' ? JSON.parse(r.items) : r.items,
    subtotal: num(r.subtotal), discount: num(r.discount), shipping: num(r.shipping), total: num(r.total),
    status: r.status, adminNote: r.admin_note ?? r.adminNote ?? '',
    createdAt: new Date(r.created_at ?? r.createdAt).toISOString(), updatedAt: new Date(r.updated_at ?? r.updatedAt).toISOString()
  };
}

/* ---------- PostgreSQL ---------- */
async function pgStore(url, defaults, seed) {
  const { Pool } = require('pg');
  const ssl = /\.render\.com|sslmode=require/.test(url) ? { rejectUnauthorized: false } : false;
  const pool = new Pool({ connectionString: url, ssl, max: 5 });

  await pool.query(`
    CREATE TABLE IF NOT EXISTS products (
      id SERIAL PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
      price NUMERIC(10,2) NOT NULL DEFAULT 0, image TEXT NOT NULL DEFAULT '', stock INTEGER,
      active BOOLEAN NOT NULL DEFAULT TRUE, sort INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS orders (
      id SERIAL PRIMARY KEY, folio TEXT UNIQUE NOT NULL, customer_name TEXT NOT NULL, phone TEXT NOT NULL,
      delivery_method TEXT NOT NULL, address TEXT NOT NULL DEFAULT '', payment_method TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '', special TEXT NOT NULL DEFAULT '', items JSONB NOT NULL,
      subtotal NUMERIC(10,2) NOT NULL, discount NUMERIC(10,2) NOT NULL, shipping NUMERIC(10,2) NOT NULL,
      total NUMERIC(10,2) NOT NULL, status TEXT NOT NULL, admin_note TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value JSONB NOT NULL);
    CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data BYTEA NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now());
    ALTER TABLE products ADD COLUMN IF NOT EXISTS video TEXT NOT NULL DEFAULT '';
    CREATE TABLE IF NOT EXISTS migrations (key TEXT PRIMARY KEY, ran_at TIMESTAMPTZ NOT NULL DEFAULT now());
  `);
  const { rows: [{ n }] } = await pool.query('SELECT count(*)::int AS n FROM products');
  if (n === 0) {
    for (const p of seed) {
      await pool.query('INSERT INTO products (name, description, price, image, stock, active, sort, video) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [p.name, p.description, p.price, p.image, p.stock, p.active, p.sort, p.video || '']);
    }
  }

  async function tx(fn) {
    const c = await pool.connect();
    try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
    catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
    finally { c.release(); }
  }
  async function adjustStock(c, items, sign) {
    for (const it of items) {
      if (!it.id) continue;
      await c.query('UPDATE products SET stock = GREATEST(stock + $1, 0) WHERE id = $2 AND stock IS NOT NULL', [sign * it.qty, it.id]);
    }
  }

  return {
    kind: 'postgres',
    // Corre un ajuste de datos una sola vez (aunque el servidor se reinicie).
    async runOnce(key, fn) {
      const { rowCount } = await pool.query('INSERT INTO migrations (key) VALUES ($1) ON CONFLICT DO NOTHING', [key]);
      if (rowCount) await fn();
    },
    async getSettings() {
      const { rows } = await pool.query("SELECT value FROM settings WHERE key = 'store'");
      return { ...defaults, ...(rows[0] ? rows[0].value : {}) };
    },
    async saveSettings(s) {
      await pool.query("INSERT INTO settings (key, value) VALUES ('store', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(s)]);
      return this.getSettings();
    },
    async listProducts(all) {
      const { rows } = await pool.query(`SELECT * FROM products ${all ? '' : 'WHERE active'} ORDER BY sort, id`);
      return rows.map(normProduct);
    },
    async saveProduct(p) {
      const vals = [p.name, p.description, p.price, p.image, p.stock, p.active, p.sort, p.video || ''];
      const { rows } = p.id
        ? await pool.query('UPDATE products SET name=$1, description=$2, price=$3, image=$4, stock=$5, active=$6, sort=$7, video=$8 WHERE id=$9 RETURNING *', [...vals, p.id])
        : await pool.query('INSERT INTO products (name, description, price, image, stock, active, sort, video) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *', vals);
      return rows[0] ? normProduct(rows[0]) : null;
    },
    async deleteProduct(id) { await pool.query('DELETE FROM products WHERE id = $1', [id]); },
    async placeOrder(ids, build) {
      return tx(async c => {
        const { rows } = await c.query('SELECT * FROM products WHERE id = ANY($1::int[]) FOR UPDATE', [ids]);
        const o = build(rows.map(normProduct));
        await adjustStock(c, o.items, -1);
        const r = await c.query(`INSERT INTO orders (folio, customer_name, phone, delivery_method, address, payment_method, notes, special, items, subtotal, discount, shipping, total, status)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
          [o.folio, o.name, o.phone, o.delivery, o.address, o.payment, o.notes, o.special, JSON.stringify(o.items), o.subtotal, o.discount, o.shipping, o.total, o.status]);
        return normOrder(r.rows[0]);
      });
    },
    async listOrders() {
      const { rows } = await pool.query('SELECT * FROM orders ORDER BY created_at DESC LIMIT 2000');
      return rows.map(normOrder);
    },
    async getOrderByFolio(folio) {
      const { rows } = await pool.query('SELECT * FROM orders WHERE folio = $1', [folio]);
      return rows[0] ? normOrder(rows[0]) : null;
    },
    async updateOrder(id, { status, adminNote, total }) {
      return tx(async c => {
        const { rows } = await c.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [id]);
        if (!rows[0]) return null;
        const prev = normOrder(rows[0]);
        if (status && status !== prev.status) {
          if (status === 'cancelado') await adjustStock(c, prev.items, +1);
          else if (prev.status === 'cancelado') await adjustStock(c, prev.items, -1);
        }
        const r = await c.query('UPDATE orders SET status=$1, admin_note=$2, total=$3, updated_at=now() WHERE id=$4 RETURNING *',
          [status || prev.status, adminNote ?? prev.adminNote, total ?? prev.total, id]);
        return normOrder(r.rows[0]);
      });
    },
    async saveImage(id, mime, buf) { await pool.query('INSERT INTO images (id, mime, data) VALUES ($1,$2,$3)', [id, mime, buf]); },
    async getImage(id) {
      const { rows } = await pool.query('SELECT mime, data FROM images WHERE id = $1', [id]);
      return rows[0] || null;
    }
  };
}

/* ---------- Archivo JSON (desarrollo local) ---------- */
function jsonStore(defaults, seed) {
  const file = process.env.DATA_FILE || path.join(__dirname, 'data.json');
  let db = { products: [], orders: [], settings: {}, images: {}, seq: { p: 0, o: 0 } };
  try { db = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) {
    seed.forEach(p => db.products.push({ ...p, id: ++db.seq.p }));
  }
  const save = () => fs.writeFileSync(file, JSON.stringify(db));
  save();
  const adjust = (items, sign) => items.forEach(it => {
    const p = db.products.find(x => x.id === it.id);
    if (p && p.stock != null) p.stock = Math.max(0, p.stock + sign * it.qty);
  });
  const clone = o => JSON.parse(JSON.stringify(o));
  return {
    kind: 'json',
    async runOnce(key, fn) {
      db.migrations = db.migrations || [];
      if (db.migrations.includes(key)) return;
      db.migrations.push(key); save(); await fn();
    },
    async getSettings() { return { ...defaults, ...db.settings }; },
    async saveSettings(s) { db.settings = s; save(); return this.getSettings(); },
    async listProducts(all) {
      return clone(db.products.filter(p => all || p.active).sort((a, b) => a.sort - b.sort || a.id - b.id)).map(normProduct);
    },
    async saveProduct(p) {
      if (p.id) {
        const i = db.products.findIndex(x => x.id === p.id); if (i < 0) return null;
        db.products[i] = { ...p };
      } else { p = { ...p, id: ++db.seq.p }; db.products.push(p); }
      save(); return normProduct(clone(p));
    },
    async deleteProduct(id) { db.products = db.products.filter(p => p.id !== id); save(); },
    async placeOrder(ids, build) {
      const o = build(clone(db.products.filter(p => ids.includes(p.id))).map(normProduct));
      adjust(o.items, -1);
      const now = new Date().toISOString();
      const row = { ...o, id: ++db.seq.o, adminNote: '', createdAt: now, updatedAt: now };
      db.orders.push(row); save(); return normOrder(clone(row));
    },
    async listOrders() { return clone(db.orders).reverse().map(normOrder); },
    async getOrderByFolio(f) { const o = db.orders.find(x => x.folio === f); return o ? normOrder(clone(o)) : null; },
    async updateOrder(id, { status, adminNote, total }) {
      const o = db.orders.find(x => x.id === id); if (!o) return null;
      if (status && status !== o.status) {
        if (status === 'cancelado') adjust(o.items, +1); else if (o.status === 'cancelado') adjust(o.items, -1);
        o.status = status;
      }
      if (adminNote != null) o.adminNote = adminNote;
      if (total != null) o.total = total;
      o.updatedAt = new Date().toISOString(); save(); return normOrder(clone(o));
    },
    async saveImage(id, mime, buf) { db.images[id] = { mime, data: buf.toString('base64') }; save(); },
    async getImage(id) { const i = db.images[id]; return i ? { mime: i.mime, data: Buffer.from(i.data, 'base64') } : null; }
  };
}

async function createStore(defaults, seed) {
  if (process.env.DATABASE_URL) return pgStore(process.env.DATABASE_URL, defaults, seed);
  console.warn('[aviso] Sin DATABASE_URL: los datos se guardan en data.json (solo para pruebas).');
  return jsonStore(defaults, seed);
}

module.exports = { createStore };
