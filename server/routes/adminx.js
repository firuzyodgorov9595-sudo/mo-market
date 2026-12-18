import { Router } from 'express';
import zlib from 'node:zlib';
import ExcelJS from 'exceljs';
import { q, tx } from '../db.js';
import { z, validate, wrap, HttpError, num, need, notify, audit, round2 } from '../lib.js';

const r = Router();
r.use('/dashboard', need('dashboard'));
r.use(['/payments', '/settlements', '/balances', '/export'], need('finance'));
r.use('/support', need('support'));
r.use('/notifications', need('notifications'));
r.use('/loyalty', need('loyalty'));
r.use('/couriers', need('couriers', 'users_read'));
r.use(['/audit', '/backup'], need('super'));

// ---------- dashboard ----------
r.get('/dashboard', wrap(async (req, res) => {
  const days = Math.min(Math.max(num(req.query.days, 14), 1), 90);
  const one = async (where, p = []) => (await q(`SELECT COUNT(*)::int AS orders, COALESCE(SUM(subtotal),0)::float AS gmv, COALESCE(SUM(commission_amount),0)::float AS commission,
    COALESCE(SUM(delivery_fee-courier_earning),0)::float AS delivery_margin, COALESCE(SUM(promo_discount),0)::float AS promo_cost FROM orders WHERE status='delivered' ${where}`, p)).rows[0];
  const [today, month, all] = await Promise.all([one(`AND delivered_at::date=CURRENT_DATE`), one(`AND delivered_at>=date_trunc('month',now())`), one('')]);
  const ads = (await q('SELECT COALESCE(SUM(amount),0)::float AS t FROM ad_revenue')).rows[0].t;
  const exp = (await q('SELECT COALESCE(SUM(amount),0)::float AS t FROM expenses')).rows[0].t;
  const profit = (x, a = 0, e = 0) => round2(x.commission + x.delivery_margin + a - x.promo_cost - e);
  const status = Object.fromEntries((await q('SELECT status, COUNT(*)::int AS n FROM orders GROUP BY status')).rows.map((x) => [x.status, x.n]));
  const series = (await q(`SELECT to_char(d,'YYYY-MM-DD') AS day, COALESCE(x.orders,0)::int AS orders, COALESCE(x.gmv,0)::float AS gmv, COALESCE(x.commission,0)::float AS commission
    FROM generate_series(CURRENT_DATE-($1::int-1), CURRENT_DATE, '1 day') d LEFT JOIN (SELECT delivered_at::date AS day, COUNT(*) AS orders, SUM(subtotal) AS gmv, SUM(commission_amount) AS commission FROM orders WHERE status='delivered' GROUP BY 1) x ON x.day=d::date ORDER BY d`, [days])).rows;
  const counts = (await q(`SELECT (SELECT COUNT(*) FROM users WHERE role='customer')::int AS customers, (SELECT COUNT(*) FROM stores WHERE status='approved')::int AS stores,
    (SELECT COUNT(*) FROM stores WHERE status='pending')::int AS pending_stores, (SELECT COUNT(*) FROM users WHERE role='courier' AND status='active')::int AS couriers,
    (SELECT COUNT(*) FROM users WHERE role='courier' AND status='pending')::int AS pending_couriers, (SELECT COUNT(*) FROM support_tickets WHERE status='open')::int AS open_tickets,
    (SELECT COUNT(*) FROM products WHERE active AND stock<=3)::int AS low_stock`)).rows[0];
  res.json({ today: { ...today, profit: profit(today) }, month: { ...month, profit: profit(month) }, all: { ...all, ad_revenue: ads, expenses: exp, profit: profit(all, ads, exp) }, status, series, counts });
}));

// ---------- products (full management incl. photos) ----------
r.get('/products/full', wrap(async (req, res) => {
  const text = req.query.q ? '%' + String(req.query.q).slice(0, 60).replace(/[%_\\]/g, '') + '%' : null;
  res.json({ products: (await q(`SELECT p.*, s.name AS store_name, c.slug AS category FROM products p JOIN stores s ON s.id=p.store_id JOIN categories c ON c.id=p.category_id
    WHERE ($1::text IS NULL OR p.name_tg ILIKE $1 OR p.name_ru ILIKE $1) AND ($2::int IS NULL OR p.store_id=$2) ORDER BY p.id DESC LIMIT 300`, [text, req.query.store ? num(req.query.store) : null])).rows });
}));
const prod = z.object({
  store_id: z.number().int(), category_id: z.number().int(), name_tg: z.string().trim().min(1).max(120), name_ru: z.string().trim().min(1).max(120),
  desc_tg: z.string().max(2000).nullable().optional(), desc_ru: z.string().max(2000).nullable().optional(),
  price: z.number().min(0).max(1000000), discount_pct: z.number().min(0).max(90), stock: z.number().int().min(0).max(100000),
  image_id: z.number().int().nullable().optional(), active: z.boolean(),
});
async function guardCategory(id, force) {
  const c = (await q('SELECT restricted FROM categories WHERE id=$1', [id])).rows[0];
  if (!c) throw new HttpError(400, 'category_invalid');
  if (c.restricted && (await q(`SELECT value FROM settings WHERE key='pharmacy_enabled'`)).rows[0]?.value !== 'true') throw new HttpError(403, 'restricted_category');
}
r.post('/products', wrap(async (req, res) => {
  const b = validate(prod.extend({ discount_pct: prod.shape.discount_pct.default(0), active: prod.shape.active.default(true) }), req.body);
  await guardCategory(b.category_id);
  if (!(await q('SELECT 1 FROM stores WHERE id=$1', [b.store_id])).rowCount) throw new HttpError(400, 'store_invalid');
  const { rows } = await q(`INSERT INTO products(store_id,category_id,name_tg,name_ru,desc_tg,desc_ru,price,discount_pct,stock,image_id,active) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [b.store_id, b.category_id, b.name_tg, b.name_ru, b.desc_tg, b.desc_ru, b.price, b.discount_pct, b.stock, b.image_id || null, b.active]);
  res.status(201).json({ product: rows[0] });
}));
r.patch('/products/:id/full', wrap(async (req, res) => {
  const b = validate(prod.partial(), req.body);
  const cur = (await q('SELECT * FROM products WHERE id=$1', [num(req.params.id)])).rows[0];
  if (!cur) throw new HttpError(404, 'not_found');
  if (b.category_id && b.category_id !== cur.category_id) await guardCategory(b.category_id);
  const m = { ...cur, ...b };
  const { rows } = await q(`UPDATE products SET store_id=$1,category_id=$2,name_tg=$3,name_ru=$4,desc_tg=$5,desc_ru=$6,price=$7,discount_pct=$8,stock=$9,image_id=$10,active=$11 WHERE id=$12 RETURNING *`,
    [m.store_id, m.category_id, m.name_tg, m.name_ru, m.desc_tg, m.desc_ru, m.price, m.discount_pct, m.stock, m.image_id, m.active, cur.id]);
  res.json({ product: rows[0] });
}));

// ---------- customers / sellers detail, loyalty ----------
r.get('/users/:id/detail', wrap(async (req, res) => {
  const u = (await q('SELECT id,name,phone,email,role,status,points,vehicle,created_at,last_login FROM users WHERE id=$1', [num(req.params.id)])).rows[0];
  if (!u) throw new HttpError(404, 'not_found');
  const orders = (await q('SELECT COUNT(*)::int AS n, COALESCE(SUM(total) FILTER (WHERE status=\'delivered\'),0)::float AS spent FROM orders WHERE customer_id=$1', [u.id])).rows[0];
  const store = (await q('SELECT id,name,status,verified FROM stores WHERE owner_id=$1', [u.id])).rows[0] || null;
  const points = (await q('SELECT delta,reason,at FROM points_log WHERE user_id=$1 ORDER BY id DESC LIMIT 20', [u.id])).rows;
  res.json({ user: u, orders, store, points });
}));
r.post('/loyalty/:userId', wrap(async (req, res) => {
  const b = validate(z.object({ delta: z.number().int().min(-100000).max(100000).refine((x) => x !== 0), reason: z.string().max(200).optional() }), req.body);
  const out = await tx(async (c) => {
    const u = (await c.query(`SELECT id,points FROM users WHERE id=$1 AND role='customer' FOR UPDATE`, [num(req.params.userId)])).rows[0];
    if (!u) throw new HttpError(404, 'not_found');
    if (u.points + b.delta < 0) throw new HttpError(400, 'points_negative');
    await c.query('UPDATE users SET points=points+$1 WHERE id=$2', [b.delta, u.id]);
    await c.query('INSERT INTO points_log(user_id,delta,reason,by_admin) VALUES($1,$2,$3,$4)', [u.id, b.delta, b.reason || null, req.user.id]);
    await notify(c, u.id, `${b.delta > 0 ? '+' : ''}${b.delta} баллов / хол`, b.reason);
    return u.points + b.delta;
  });
  res.json({ points: out });
}));

// ---------- couriers ----------
r.get('/couriers', wrap(async (_req, res) => {
  res.json({ couriers: (await q(`SELECT u.id,u.name,u.phone,u.status,u.vehicle,
    (SELECT COUNT(*) FROM orders o WHERE o.courier_id=u.id AND o.status='delivered')::int AS deliveries,
    (SELECT COUNT(*) FROM orders o WHERE o.courier_id=u.id AND o.status IN ('accepted','preparing','ready','on_the_way'))::int AS active,
    COALESCE((SELECT SUM(courier_earning) FROM orders o WHERE o.courier_id=u.id AND o.status='delivered'),0)::float AS earnings,
    COALESCE((SELECT SUM(total) FROM orders o WHERE o.courier_id=u.id AND o.cash_collected AND NOT o.cash_remitted),0)::float AS cash_outstanding
    FROM users u WHERE u.role='courier' ORDER BY u.id DESC`)).rows });
}));

// ---------- payments, balances, settlements ----------
r.get('/payments', wrap(async (req, res) => {
  const st = req.query.status ? String(req.query.status) : null;
  res.json({ payments: (await q(`SELECT p.id,p.order_id,p.provider,p.status,p.amount::float,p.created_at,p.updated_at,s.name AS store_name FROM payments p JOIN orders o ON o.id=p.order_id JOIN stores s ON s.id=o.store_id
    WHERE ($1::text IS NULL OR p.status=$1) ORDER BY p.id DESC LIMIT 300`, [st])).rows,
    summary: (await q(`SELECT status, COUNT(*)::int AS n, COALESCE(SUM(amount),0)::float AS amount FROM payments GROUP BY status`)).rows });
}));
r.get('/balances', wrap(async (_req, res) => {
  res.json({ stores: (await q(`SELECT s.id,s.name,s.is_demo, COUNT(o.id)::int AS orders, COALESCE(SUM(o.seller_payout),0)::float AS earned,
    COALESCE(SUM(o.seller_payout) FILTER (WHERE o.seller_settled),0)::float AS paid, COALESCE(SUM(o.seller_payout) FILTER (WHERE NOT o.seller_settled),0)::float AS balance
    FROM stores s LEFT JOIN orders o ON o.store_id=s.id AND o.status='delivered' GROUP BY s.id ORDER BY balance DESC`)).rows });
}));
r.get('/settlements', wrap(async (_req, res) => {
  res.json({ settlements: (await q(`SELECT t.id,t.kind,t.amount::float,t.orders_count,t.note,t.created_at, s.name AS store_name, c.name AS courier_name, a.name AS by_name
    FROM settlements t LEFT JOIN stores s ON s.id=t.store_id LEFT JOIN users c ON c.id=t.courier_id LEFT JOIN users a ON a.id=t.created_by ORDER BY t.id DESC LIMIT 200`)).rows });
}));

// ---------- notifications ----------
r.post('/notifications', wrap(async (req, res) => {
  const b = validate(z.object({ audience: z.enum(['all', 'customers', 'sellers', 'couriers', 'user']), user_id: z.number().int().optional(), title: z.string().trim().min(1).max(120), body: z.string().max(500).optional() }), req.body);
  const roles = { customers: ['customer'], sellers: ['seller'], couriers: ['courier'], all: ['customer', 'seller', 'courier'] }[b.audience];
  let n;
  if (b.audience === 'user') {
    if (!b.user_id) throw new HttpError(400, 'validation: user_id required');
    n = (await q(`INSERT INTO notifications(user_id,title,body) SELECT id,$2,$3 FROM users WHERE id=$1 AND role<>'admin'`, [b.user_id, b.title, b.body || null])).rowCount;
  } else n = (await q(`INSERT INTO notifications(user_id,title,body) SELECT id,$2,$3 FROM users WHERE role=ANY($1) AND status='active'`, [roles, b.title, b.body || null])).rowCount;
  res.status(201).json({ sent: n });
}));

// ---------- support ----------
r.get('/support', wrap(async (req, res) => {
  const st = req.query.status ? String(req.query.status) : null;
  res.json({ tickets: (await q(`SELECT t.*, u.name AS user_name, u.phone AS user_phone, (SELECT COUNT(*)::int FROM support_messages m WHERE m.ticket_id=t.id) AS messages
    FROM support_tickets t JOIN users u ON u.id=t.user_id WHERE ($1::text IS NULL OR t.status=$1) ORDER BY (t.status='open') DESC, t.updated_at DESC LIMIT 200`, [st])).rows });
}));
r.get('/support/:id', wrap(async (req, res) => {
  const t = (await q('SELECT t.*, u.name AS user_name, u.phone AS user_phone FROM support_tickets t JOIN users u ON u.id=t.user_id WHERE t.id=$1', [num(req.params.id)])).rows[0];
  if (!t) throw new HttpError(404, 'not_found');
  res.json({ ticket: t, messages: (await q('SELECT * FROM support_messages WHERE ticket_id=$1 ORDER BY id', [t.id])).rows });
}));
r.post('/support/:id/reply', wrap(async (req, res) => {
  const b = validate(z.object({ body: z.string().trim().min(1).max(2000) }), req.body);
  await tx(async (c) => {
    const t = (await c.query('SELECT * FROM support_tickets WHERE id=$1 FOR UPDATE', [num(req.params.id)])).rows[0];
    if (!t) throw new HttpError(404, 'not_found');
    await c.query('INSERT INTO support_messages(ticket_id,sender_id,from_staff,body) VALUES($1,$2,true,$3)', [t.id, req.user.id, b.body]);
    await c.query(`UPDATE support_tickets SET updated_at=now(), status='open' WHERE id=$1`, [t.id]);
    await notify(c, t.user_id, `Поддержка / Дастгирӣ #${t.id}`, b.body.slice(0, 100));
  });
  res.status(201).json({ ok: true });
}));
r.post('/support/:id/status', wrap(async (req, res) => {
  const b = validate(z.object({ status: z.enum(['open', 'closed']) }), req.body);
  await q('UPDATE support_tickets SET status=$1, updated_at=now() WHERE id=$2', [b.status, num(req.params.id)]);
  res.json({ ok: true });
}));

// ---------- audit log ----------
r.get('/audit', wrap(async (req, res) => {
  const act = req.query.action ? '%' + String(req.query.action).slice(0, 40).replace(/[%_\\]/g, '') + '%' : null;
  res.json({ logs: (await q(`SELECT id,actor_id,actor_name,action,entity,entity_id,meta,ip,at FROM audit_logs WHERE ($1::text IS NULL OR action ILIKE $1) ORDER BY id DESC LIMIT 300`, [act])).rows });
}));

// ---------- Excel export ----------
const EXPORTS = {
  orders: { sql: `SELECT o.id,o.created_at,o.delivered_at,o.status,s.name AS store,cu.name AS customer,co.name AS courier,o.payment_method,o.subtotal,o.promo_discount,o.delivery_fee,o.total,o.commission_pct,o.commission_amount,o.seller_payout,o.courier_earning,o.cash_collected,o.cash_remitted,o.seller_settled FROM orders o JOIN stores s ON s.id=o.store_id JOIN users cu ON cu.id=o.customer_id LEFT JOIN users co ON co.id=o.courier_id ORDER BY o.id DESC` },
  sellers: { sql: `SELECT s.id,s.name AS store,s.status,s.verified,COUNT(o.id)::int AS orders,COALESCE(SUM(o.subtotal),0)::float AS gross,COALESCE(SUM(o.commission_amount),0)::float AS commission,COALESCE(SUM(o.seller_payout),0)::float AS earned,COALESCE(SUM(o.seller_payout) FILTER (WHERE o.seller_settled),0)::float AS paid,COALESCE(SUM(o.seller_payout) FILTER (WHERE NOT o.seller_settled),0)::float AS balance FROM stores s LEFT JOIN orders o ON o.store_id=s.id AND o.status='delivered' GROUP BY s.id ORDER BY s.id` },
  payments: { sql: `SELECT p.id,p.order_id,p.provider,p.status,p.amount::float,p.created_at FROM payments p ORDER BY p.id DESC` },
  settlements: { sql: `SELECT t.id,t.kind,s.name AS store,c.name AS courier,t.amount::float,t.orders_count,t.note,t.created_at FROM settlements t LEFT JOIN stores s ON s.id=t.store_id LEFT JOIN users c ON c.id=t.courier_id ORDER BY t.id DESC` },
  products: { sql: `SELECT p.id,p.name_tg,p.name_ru,s.name AS store,c.slug AS category,p.price::float,p.discount_pct::float,p.stock,p.active FROM products p JOIN stores s ON s.id=p.store_id JOIN categories c ON c.id=p.category_id ORDER BY p.id` },
  daily: { sql: `SELECT to_char(delivered_at,'YYYY-MM-DD') AS day, COUNT(*)::int AS orders, SUM(subtotal)::float AS gmv, SUM(commission_amount)::float AS commission, SUM(delivery_fee-courier_earning)::float AS delivery_margin, SUM(promo_discount)::float AS promo_cost FROM orders WHERE status='delivered' GROUP BY 1 ORDER BY 1 DESC` },
};
r.get('/export/:type', wrap(async (req, res) => {
  const def = EXPORTS[req.params.type];
  if (!def) throw new HttpError(404, 'unknown_export');
  const { rows, fields } = await q(def.sql);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(req.params.type);
  ws.columns = fields.map((f) => ({ header: f.name, key: f.name, width: Math.max(12, f.name.length + 2) }));
  ws.getRow(1).font = { bold: true };
  const safe = (v) => (typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v); // neutralize spreadsheet formula injection
  for (const row of rows) ws.addRow(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, safe(v)])));
  res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="mo-market-${req.params.type}.xlsx"` });
  await wb.xlsx.write(res); res.end();
  audit(req, 'export ' + req.params.type, 'export', null, { rows: rows.length });
}));

// ---------- database backup (logical, gzip JSON) ----------
export const BACKUP_TABLES = ['users', 'cities', 'districts', 'categories', 'images', 'stores', 'products', 'favorites', 'cart_items', 'addresses', 'promo_codes', 'orders', 'order_items', 'order_events', 'reviews', 'notifications', 'banners', 'expenses', 'ad_revenue', 'settings', 'payments', 'settlements', 'audit_logs', 'support_tickets', 'support_messages', 'points_log'];
const enc = (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, Buffer.isBuffer(v) ? '\\x' + v.toString('hex') : v]));
r.get('/backup', wrap(async (req, res) => {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  res.set({ 'Content-Type': 'application/gzip', 'Content-Disposition': `attachment; filename="mo-market-backup-${stamp}.jsonl.gz"` });
  const gz = zlib.createGzip(); gz.pipe(res);
  for (const t of BACKUP_TABLES) {
    const { rows } = await q(`SELECT * FROM ${t}`);
    gz.write(JSON.stringify({ table: t, rows: rows.map(enc) }) + '\n');
  }
  gz.end();
  audit(req, 'backup_download', 'backup', null, null);
}));

export default r;
