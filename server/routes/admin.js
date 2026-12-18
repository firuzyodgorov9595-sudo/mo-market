import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { q, tx } from '../db.js';
import { z, validate, wrap, auth, HttpError, num, getSettings, notify, need, can, auditWrites, audit } from '../lib.js';
import { setStatus, cancelOrder, FLOW } from './orderflow.js';
import adminx from './adminx.js';

const r = Router();
r.use(auth('admin'), auditWrites);
const byMethod = (read, write) => (req, res, next) => need(req.method === 'GET' ? read : write)(req, res, next);
r.use('/stats', need('dashboard'));
r.use('/users', byMethod('users_read', 'users'));
r.use('/admins', need('super'));
r.use('/stores', byMethod('stores', 'stores'));
r.use('/products', need('products'));
r.use('/orders', byMethod('orders_read', 'orders'));
r.use('/settle', need('finance'));
r.use('/categories', byMethod('stores', 'commissions'));
r.use(['/geo', '/cities', '/districts'], need('geo'));
r.use(['/banners', '/promos'], need('marketing'));
r.use('/settings', byMethod('dashboard', 'super'));
r.use(['/expenses', '/reports'], need('finance'));
const pct = z.number().min(0).max(100).nullable();

r.get('/stats', wrap(async (_req, res) => {
  const { rows } = await q(`SELECT (SELECT COUNT(*) FROM users WHERE role='customer')::int AS customers,
    (SELECT COUNT(*) FROM stores WHERE status='approved')::int AS stores, (SELECT COUNT(*) FROM stores WHERE status='pending')::int AS pending_stores,
    (SELECT COUNT(*) FROM users WHERE role='courier' AND status='pending')::int AS pending_couriers,
    (SELECT COUNT(*) FROM orders)::int AS orders, (SELECT COUNT(*) FROM orders WHERE status='pending')::int AS open_orders`);
  res.json(rows[0]);
}));

// users
r.get('/users', wrap(async (req, res) => {
  const role = req.query.role ? String(req.query.role) : null;
  const text = req.query.q ? '%' + String(req.query.q).slice(0, 40).replace(/[%_\\]/g, '') + '%' : null;
  res.json({ users: (await q('SELECT id,name,phone,email,role,admin_role,status,points,vehicle,created_at FROM users WHERE ($1::text IS NULL OR role=$1) AND ($2::text IS NULL OR name ILIKE $2 OR phone ILIKE $2) ORDER BY id DESC LIMIT 300', [role, text])).rows });
}));
r.patch('/users/:id', wrap(async (req, res) => {
  const b = validate(z.object({ status: z.enum(['active', 'pending', 'blocked']) }), req.body);
  const id = num(req.params.id);
  if (id === req.user.id) throw new HttpError(400, 'cannot_modify_self');
  const { rows } = await q(`UPDATE users SET status=$1 WHERE id=$2 AND role<>'admin' RETURNING id,role,status`, [b.status, id]);
  if (!rows[0]) throw new HttpError(404, 'not_found');
  res.json({ user: rows[0] });
}));
r.get('/admins', wrap(async (_req, res) => res.json({ admins: (await q(`SELECT id,name,phone,admin_role,status,last_login FROM users WHERE role='admin' ORDER BY id`)).rows })));
r.post('/admins', wrap(async (req, res) => {
  const b = validate(z.object({ name: z.string().min(2), phone: z.string().regex(/^\+?[0-9]{9,15}$/), password: z.string().min(10).max(100), admin_role: z.enum(['super_admin', 'operations', 'finance', 'support']).default('support') }), req.body);
  const { rows } = await q(`INSERT INTO users(name,phone,password_hash,role,admin_role) VALUES($1,$2,$3,'admin',$4) ON CONFLICT DO NOTHING RETURNING id`, [b.name, b.phone, await bcrypt.hash(b.password, 12), b.admin_role]);
  if (!rows[0]) throw new HttpError(409, 'phone_taken');
  res.status(201).json({ id: rows[0].id });
}));

// stores
r.get('/stores', wrap(async (_req, res) => {
  res.json({ stores: (await q(`SELECT s.*, u.name AS owner_name, u.phone AS owner_phone, c.slug AS category FROM stores s JOIN users u ON u.id=s.owner_id JOIN categories c ON c.id=s.category_id ORDER BY s.id DESC`)).rows });
}));
r.patch('/stores/:id', wrap(async (req, res) => {
  const b = validate(z.object({
    status: z.enum(['pending', 'approved', 'suspended', 'rejected']).optional(), commission_pct: pct.optional(),
    subscription_plan: z.string().max(40).nullable().optional(), subscription_until: z.string().date().nullable().optional(),
    verified: z.boolean().optional(), subscription_fee: z.number().min(0).optional(), promoted_until: z.string().date().nullable().optional(), promotion_fee: z.number().min(0).optional(),
  }), req.body);
  const id = num(req.params.id);
  if (['commission_pct', 'subscription_plan', 'subscription_until', 'subscription_fee', 'promotion_fee', 'promoted_until'].some((k) => b[k] !== undefined) && !can(req.user, 'commissions')) throw new HttpError(403, 'forbidden_permission');
  const cur = (await q('SELECT * FROM stores WHERE id=$1', [id])).rows[0];
  if (!cur) throw new HttpError(404, 'not_found');
  const m = { ...cur }; for (const k of ['status', 'commission_pct', 'subscription_plan', 'subscription_until', 'promoted_until']) if (b[k] !== undefined) m[k] = b[k];
  const out = await tx(async (c) => {
    const u = (await c.query('UPDATE stores SET status=$1,commission_pct=$2,subscription_plan=$3,subscription_until=$4,promoted_until=$5 WHERE id=$6 RETURNING *', [m.status, m.commission_pct, m.subscription_plan, m.subscription_until, m.promoted_until, id])).rows[0];
    if (b.verified !== undefined) await c.query('UPDATE stores SET verified=$1, verified_at=CASE WHEN $1 THEN now() END WHERE id=$2', [b.verified, id]);
    if (b.subscription_fee) await c.query(`INSERT INTO ad_revenue(store_id,kind,amount) VALUES($1,'subscription',$2)`, [id, b.subscription_fee]);
    if (b.promotion_fee) await c.query(`INSERT INTO ad_revenue(store_id,kind,amount) VALUES($1,'advertising',$2)`, [id, b.promotion_fee]);
    if (b.status && b.status !== cur.status) {
      if (b.status === 'approved') await c.query(`UPDATE users SET status='active' WHERE id=$1 AND status='pending'`, [cur.owner_id]);
      await notify(c, cur.owner_id, 'Store status: ' + b.status, cur.name);
    }
    return u;
  });
  res.json({ store: out });
}));

// products
r.get('/products', wrap(async (_req, res) => {
  res.json({ products: (await q(`SELECT p.id,p.name_tg,p.name_ru,p.price,p.discount_pct,p.stock,p.active,p.promoted_until,s.name AS store_name, c.slug AS category FROM products p JOIN stores s ON s.id=p.store_id JOIN categories c ON c.id=p.category_id ORDER BY p.id DESC LIMIT 300`)).rows });
}));
r.patch('/products/:id', wrap(async (req, res) => {
  const b = validate(z.object({ active: z.boolean().optional(), promoted_until: z.string().date().nullable().optional(), promotion_fee: z.number().min(0).optional() }), req.body);
  const id = num(req.params.id);
  const cur = (await q('SELECT * FROM products WHERE id=$1', [id])).rows[0];
  if (!cur) throw new HttpError(404, 'not_found');
  await tx(async (c) => {
    await c.query('UPDATE products SET active=$1,promoted_until=$2 WHERE id=$3', [b.active ?? cur.active, b.promoted_until === undefined ? cur.promoted_until : b.promoted_until, id]);
    if (b.promotion_fee) await c.query(`INSERT INTO ad_revenue(store_id,kind,amount) VALUES($1,'promoted_product',$2)`, [cur.store_id, b.promotion_fee]);
  });
  res.json({ ok: true });
}));

// orders
r.get('/orders', wrap(async (_req, res) => {
  res.json({ orders: (await q(`SELECT o.*, s.name AS store_name, cu.name AS customer_name, co.name AS courier_name FROM orders o JOIN stores s ON s.id=o.store_id JOIN users cu ON cu.id=o.customer_id LEFT JOIN users co ON co.id=o.courier_id ORDER BY o.id DESC LIMIT 300`)).rows });
}));
r.post('/orders/:id', wrap(async (req, res) => {
  const b = validate(z.object({ status: z.enum(Object.keys(FLOW)).optional(), courier_id: z.number().int().nullable().optional(), cash_remitted: z.boolean().optional(), seller_settled: z.boolean().optional() }), req.body);
  await tx(async (c) => {
    const o = (await c.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [num(req.params.id)])).rows[0];
    if (!o) throw new HttpError(404, 'not_found');
    if (b.courier_id !== undefined) {
      if (b.courier_id !== null && !(await c.query(`SELECT 1 FROM users WHERE id=$1 AND role='courier' AND status='active'`, [b.courier_id])).rowCount) throw new HttpError(400, 'courier_invalid');
      await c.query('UPDATE orders SET courier_id=$1 WHERE id=$2', [b.courier_id, o.id]);
    }
    if (b.cash_remitted !== undefined) { await c.query('UPDATE orders SET cash_remitted=$1 WHERE id=$2 AND cash_collected', [b.cash_remitted, o.id]); await c.query("UPDATE payments SET status=$1,updated_at=now() WHERE order_id=$2 AND provider='cod' AND status IN ('collected','remitted')", [b.cash_remitted ? 'remitted' : 'collected', o.id]); }
    if (b.seller_settled !== undefined) await c.query(`UPDATE orders SET seller_settled=$1 WHERE id=$2 AND status='delivered'`, [b.seller_settled, o.id]);
    if (b.status && b.status !== o.status) await setStatus(c, o, b.status);
  });
  res.json({ ok: true });
}));
r.post('/settle/store/:id', wrap(async (req, res) => {
  const out = await tx(async (c) => {
    const { rows } = await c.query(`UPDATE orders SET seller_settled=true WHERE store_id=$1 AND status='delivered' AND NOT seller_settled RETURNING seller_payout`, [num(req.params.id)]);
    const amount = Math.round(rows.reduce((a, x) => a + x.seller_payout, 0) * 100) / 100;
    if (rows.length) await c.query(`INSERT INTO settlements(kind,store_id,amount,orders_count,note,created_by) VALUES('seller_payout',$1,$2,$3,$4,$5)`, [num(req.params.id), amount, rows.length, req.body?.note || null, req.user.id]);
    return { settled: rows.length, amount };
  });
  res.json(out);
}));
r.post('/settle/courier/:id', wrap(async (req, res) => {
  const out = await tx(async (c) => {
    const { rows } = await c.query(`UPDATE orders SET cash_remitted=true WHERE courier_id=$1 AND cash_collected AND NOT cash_remitted RETURNING total`, [num(req.params.id)]);
    const amount = Math.round(rows.reduce((a, x) => a + x.total, 0) * 100) / 100;
    if (rows.length) {
      await c.query(`INSERT INTO settlements(kind,courier_id,amount,orders_count,note,created_by) VALUES('courier_cash',$1,$2,$3,$4,$5)`, [num(req.params.id), amount, rows.length, req.body?.note || null, req.user.id]);
      await c.query(`UPDATE payments SET status='remitted',updated_at=now() WHERE order_id IN (SELECT id FROM orders WHERE courier_id=$1 AND cash_remitted) AND provider='cod'`, [num(req.params.id)]);
    }
    return { settled: rows.length, amount };
  });
  res.json(out);
}));

// categories / commissions
r.get('/categories', wrap(async (_req, res) => res.json({ categories: (await q('SELECT * FROM categories ORDER BY sort,id')).rows })));
r.patch('/categories/:id', wrap(async (req, res) => {
  const b = validate(z.object({ commission_pct: pct.optional(), name_tg: z.string().min(1).optional(), name_ru: z.string().min(1).optional() }), req.body);
  const cur = (await q('SELECT * FROM categories WHERE id=$1', [num(req.params.id)])).rows[0];
  if (!cur) throw new HttpError(404, 'not_found');
  const m = { ...cur, ...b };
  res.json({ category: (await q('UPDATE categories SET commission_pct=$1,name_tg=$2,name_ru=$3 WHERE id=$4 RETURNING *', [m.commission_pct, m.name_tg, m.name_ru, cur.id])).rows[0] });
}));

// cities / districts
r.get('/geo', wrap(async (_req, res) => res.json({ cities: (await q('SELECT * FROM cities ORDER BY id')).rows, districts: (await q('SELECT * FROM districts ORDER BY id')).rows })));
r.post('/cities', wrap(async (req, res) => {
  const b = validate(z.object({ name_tg: z.string().min(1), name_ru: z.string().min(1) }), req.body);
  res.status(201).json({ city: (await q('INSERT INTO cities(name_tg,name_ru) VALUES($1,$2) RETURNING *', [b.name_tg, b.name_ru])).rows[0] });
}));
r.post('/districts', wrap(async (req, res) => {
  const b = validate(z.object({ city_id: z.number().int(), name_tg: z.string().min(1), name_ru: z.string().min(1), delivery_fee: z.number().min(0).nullable().optional() }), req.body);
  res.status(201).json({ district: (await q('INSERT INTO districts(city_id,name_tg,name_ru,delivery_fee) VALUES($1,$2,$3,$4) RETURNING *', [b.city_id, b.name_tg, b.name_ru, b.delivery_fee ?? null])).rows[0] });
}));
r.patch('/districts/:id', wrap(async (req, res) => {
  const b = validate(z.object({ active: z.boolean().optional(), delivery_fee: z.number().min(0).nullable().optional() }), req.body);
  const cur = (await q('SELECT * FROM districts WHERE id=$1', [num(req.params.id)])).rows[0];
  if (!cur) throw new HttpError(404, 'not_found');
  const m = { ...cur, ...b };
  res.json({ district: (await q('UPDATE districts SET active=$1,delivery_fee=$2 WHERE id=$3 RETURNING *', [m.active, m.delivery_fee, cur.id])).rows[0] });
}));
r.patch('/cities/:id', wrap(async (req, res) => {
  const b = validate(z.object({ active: z.boolean() }), req.body);
  res.json({ city: (await q('UPDATE cities SET active=$1 WHERE id=$2 RETURNING *', [b.active, num(req.params.id)])).rows[0] });
}));

// banners
r.get('/banners', wrap(async (_req, res) => res.json({ banners: (await q('SELECT * FROM banners ORDER BY sort,id')).rows })));
r.post('/banners', wrap(async (req, res) => {
  const b = validate(z.object({ title_tg: z.string().min(1).max(120), title_ru: z.string().min(1).max(120), image_id: z.number().int().nullable().optional(), link: z.string().max(200).optional() }), req.body);
  res.status(201).json({ banner: (await q('INSERT INTO banners(title_tg,title_ru,image_id,link) VALUES($1,$2,$3,$4) RETURNING *', [b.title_tg, b.title_ru, b.image_id || null, b.link || null])).rows[0] });
}));
r.patch('/banners/:id', wrap(async (req, res) => {
  const b = validate(z.object({ active: z.boolean() }), req.body);
  await q('UPDATE banners SET active=$1 WHERE id=$2', [b.active, num(req.params.id)]);
  res.json({ ok: true });
}));
r.delete('/banners/:id', wrap(async (req, res) => { await q('DELETE FROM banners WHERE id=$1', [num(req.params.id)]); res.json({ ok: true }); }));

// promo codes
r.get('/promos', wrap(async (_req, res) => res.json({ promos: (await q('SELECT * FROM promo_codes ORDER BY id DESC')).rows })));
r.post('/promos', wrap(async (req, res) => {
  const b = validate(z.object({ code: z.string().trim().min(3).max(30).regex(/^[A-Za-z0-9_-]+$/), kind: z.enum(['percent', 'fixed']), value: z.number().positive(), min_order: z.number().min(0).default(0), max_uses: z.number().int().positive().nullable().optional(), expires: z.string().date().nullable().optional() }), req.body);
  if (b.kind === 'percent' && b.value > 100) throw new HttpError(400, 'validation: percent > 100');
  const { rows } = await q('INSERT INTO promo_codes(code,kind,value,min_order,max_uses,expires) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING *', [b.code.toUpperCase(), b.kind, b.value, b.min_order, b.max_uses ?? null, b.expires ?? null]);
  if (!rows[0]) throw new HttpError(409, 'code_exists');
  res.status(201).json({ promo: rows[0] });
}));
r.patch('/promos/:id', wrap(async (req, res) => {
  const b = validate(z.object({ active: z.boolean() }), req.body);
  await q('UPDATE promo_codes SET active=$1 WHERE id=$2', [b.active, num(req.params.id)]);
  res.json({ ok: true });
}));

// settings
const SETTING_KEYS = ['default_commission_pct', 'base_delivery_fee', 'courier_share_pct', 'points_per_10_tjs', 'pharmacy_enabled', 'languages', 'default_lang', 'support_phone', 'app_name', 'loyalty_enabled'];
r.get('/settings', wrap(async (_req, res) => res.json({ settings: Object.fromEntries(Object.entries(await getSettings()).filter(([k]) => !k.includes(':'))) })));
r.put('/settings', wrap(async (req, res) => {
  const b = validate(z.record(z.string(), z.string().max(200)), req.body);
  for (const [k, v] of Object.entries(b)) {
    if (!SETTING_KEYS.includes(k)) throw new HttpError(400, 'unknown_setting ' + k);
    if (['default_commission_pct', 'courier_share_pct'].includes(k) && !(num(v, -1) >= 0 && num(v, -1) <= 100)) throw new HttpError(400, 'validation: ' + k);
    if (['base_delivery_fee', 'points_per_10_tjs'].includes(k) && !(num(v, -1) >= 0)) throw new HttpError(400, 'validation: ' + k);
    await q('INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2', [k, v]);
  }
  res.json({ settings: Object.fromEntries(Object.entries(await getSettings()).filter(([k]) => !k.includes(':'))) });
}));

// finance
r.get('/expenses', wrap(async (_req, res) => res.json({ expenses: (await q('SELECT * FROM expenses ORDER BY id DESC LIMIT 200')).rows })));
r.post('/expenses', wrap(async (req, res) => {
  const b = validate(z.object({ title: z.string().min(1).max(120), amount: z.number().min(0), spent_on: z.string().date().optional() }), req.body);
  res.status(201).json({ expense: (await q('INSERT INTO expenses(title,amount,spent_on) VALUES($1,$2,COALESCE($3,CURRENT_DATE)) RETURNING *', [b.title, b.amount, b.spent_on || null])).rows[0] });
}));
r.get('/reports/financial', wrap(async (req, res) => {
  const from = req.query.from ? String(req.query.from) : '1970-01-01', to = req.query.to ? String(req.query.to) : '2999-12-31';
  const o = (await q(`SELECT COUNT(*)::int AS orders, COALESCE(SUM(subtotal),0)::float AS gmv, COALESCE(SUM(commission_amount),0)::float AS commission,
    COALESCE(SUM(delivery_fee),0)::float AS delivery_fees, COALESCE(SUM(courier_earning),0)::float AS courier_payouts,
    COALESCE(SUM(promo_discount),0)::float AS promo_cost, COALESCE(SUM(seller_payout),0)::float AS seller_payouts,
    COALESCE(SUM(seller_payout) FILTER (WHERE NOT seller_settled),0)::float AS seller_unsettled,
    COALESCE(SUM(total) FILTER (WHERE NOT cash_remitted),0)::float AS cash_outstanding
    FROM orders WHERE status='delivered' AND delivered_at::date BETWEEN $1 AND $2`, [from, to])).rows[0];
  const ads = (await q(`SELECT kind, COALESCE(SUM(amount),0)::float AS amount FROM ad_revenue WHERE created_at BETWEEN $1 AND $2 GROUP BY kind`, [from, to])).rows;
  const adTotal = ads.reduce((a, x) => a + x.amount, 0);
  const exp = (await q('SELECT COALESCE(SUM(amount),0)::float AS t FROM expenses WHERE spent_on BETWEEN $1 AND $2', [from, to])).rows[0].t;
  const r2 = (n) => Math.round(n * 100) / 100;
  const deliveryMargin = r2(o.delivery_fees - o.courier_payouts);
  const revenue = r2(o.commission + deliveryMargin + adTotal);
  const expenses = r2(exp + o.promo_cost);
  res.json({ ...o, delivery_margin: deliveryMargin, ad_revenue: ads, ad_total: adTotal, revenue, other_expenses: exp, expenses, profit: r2(revenue - expenses) });
}));
r.get('/reports/stores', wrap(async (_req, res) => {
  res.json({ stores: (await q(`SELECT s.id,s.name, COUNT(o.id)::int AS orders, COALESCE(SUM(o.subtotal),0)::float AS gross, COALESCE(SUM(o.commission_amount),0)::float AS commission,
    COALESCE(SUM(o.seller_payout) FILTER (WHERE NOT o.seller_settled),0)::float AS unsettled FROM stores s LEFT JOIN orders o ON o.store_id=s.id AND o.status='delivered' GROUP BY s.id ORDER BY gross DESC`)).rows });
}));
r.get('/reports/couriers', wrap(async (_req, res) => {
  res.json({ couriers: (await q(`SELECT u.id,u.name, COUNT(o.id)::int AS deliveries, COALESCE(SUM(o.courier_earning),0)::float AS earnings,
    COALESCE(SUM(o.total) FILTER (WHERE NOT o.cash_remitted),0)::float AS cash_outstanding FROM users u LEFT JOIN orders o ON o.courier_id=u.id AND o.status='delivered' WHERE u.role='courier' GROUP BY u.id ORDER BY u.id`)).rows });
}));
r.use(adminx);
export default r;
