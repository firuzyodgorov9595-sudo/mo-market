import { Router } from 'express';
import { q, tx } from '../db.js';
import { z, validate, wrap, auth, HttpError, getSettings, num, round2, finalPrice, resolveCommissionPct, computeFinancials, notify } from '../lib.js';
import { listProviders, createPayment } from '../payments.js';

const r = Router();

// ---------- public catalog ----------
const VISIBLE = `p.active AND s.status='approved' AND (NOT c.restricted OR (SELECT value FROM settings WHERE key='pharmacy_enabled')='true')`;
const PRODUCT_SELECT = `SELECT p.id,p.store_id,p.category_id,p.name_tg,p.name_ru,p.desc_tg,p.desc_ru,p.price,p.discount_pct,p.stock,p.image_id,
  ROUND(p.price*(1-p.discount_pct/100),2)::float AS final_price, s.name AS store_name, s.is_demo, s.verified AS store_verified,
  (COALESCE(p.promoted_until,'1970-01-01')>=CURRENT_DATE) AS promoted,
  (SELECT ROUND(AVG(rating),1)::float FROM reviews WHERE product_id=p.id) AS rating,
  (SELECT COUNT(*)::int FROM reviews WHERE product_id=p.id) AS review_count
  FROM products p JOIN stores s ON s.id=p.store_id JOIN categories c ON c.id=p.category_id`;

r.get('/meta', wrap(async (_req, res) => {
  const [cats, cities, districts, banners, settings] = await Promise.all([
    q('SELECT id,slug,name_tg,name_ru,icon,restricted FROM categories ORDER BY sort,id'),
    q('SELECT id,name_tg,name_ru FROM cities WHERE active ORDER BY id'),
    q('SELECT id,city_id,name_tg,name_ru,delivery_fee FROM districts WHERE active ORDER BY id'),
    q('SELECT id,title_tg,title_ru,image_id,link FROM banners WHERE active ORDER BY sort,id'),
    getSettings(),
  ]);
  const pub = ['app_name', 'currency', 'languages', 'default_lang', 'pharmacy_enabled', 'support_phone', 'base_delivery_fee'];
  res.json({ categories: cats.rows, cities: cities.rows, districts: districts.rows, banners: banners.rows,
    settings: Object.fromEntries(pub.map((k) => [k, settings[k]])), payment_methods: listProviders() });
}));

r.get('/products', wrap(async (req, res) => {
  const { category, q: text, min, max, store, discount, instock, sort, district } = req.query;
  const w = [VISIBLE], p = [];
  const add = (sql, v) => { p.push(v); w.push(sql.replace('?', '$' + p.length)); };
  if (category) add('c.slug=?', String(category));
  if (store) add('p.store_id=?', num(store));
  if (district) add('s.district_id=?', num(district));
  if (text) { p.push('%' + String(text).slice(0, 60).replace(/[%_\\]/g, '') + '%'); w.push(`(p.name_tg ILIKE $${p.length} OR p.name_ru ILIKE $${p.length})`); }
  if (min) add('p.price*(1-p.discount_pct/100)>=?', num(min));
  if (max) add('p.price*(1-p.discount_pct/100)<=?', num(max));
  if (discount === '1') w.push('p.discount_pct>0');
  if (instock === '1') w.push('p.stock>0');
  const order = { price_asc: 'final_price ASC', price_desc: 'final_price DESC', new: 'p.id DESC' }[sort] || 'promoted DESC, p.id DESC';
  const { rows } = await q(`${PRODUCT_SELECT} WHERE ${w.join(' AND ')} ORDER BY ${order} LIMIT 100`, p);
  res.json({ products: rows });
}));

r.get('/products/:id', wrap(async (req, res) => {
  const { rows } = await q(`${PRODUCT_SELECT} WHERE ${VISIBLE} AND p.id=$1`, [num(req.params.id)]);
  if (!rows[0]) throw new HttpError(404, 'not_found');
  const reviews = await q('SELECT r.id,r.rating,r.comment,r.created_at,u.name FROM reviews r JOIN users u ON u.id=r.user_id WHERE product_id=$1 ORDER BY r.id DESC LIMIT 50', [rows[0].id]);
  res.json({ product: rows[0], reviews: reviews.rows });
}));

r.get('/stores', wrap(async (req, res) => {
  const { rows } = await q(`SELECT s.id,s.name,s.description,s.image_id,s.is_demo,s.address,c.slug AS category,
    (COALESCE(s.promoted_until,'1970-01-01')>=CURRENT_DATE) AS promoted FROM stores s JOIN categories c ON c.id=s.category_id
    WHERE s.status='approved' AND (NOT c.restricted OR (SELECT value FROM settings WHERE key='pharmacy_enabled')='true')
    ${req.query.category ? 'AND c.slug=$1' : ''} ORDER BY promoted DESC, s.id`, req.query.category ? [String(req.query.category)] : []);
  res.json({ stores: rows });
}));

// ---------- favorites ----------
r.get('/favorites', auth('customer'), wrap(async (req, res) => {
  const { rows } = await q(`${PRODUCT_SELECT} WHERE ${VISIBLE} AND p.id IN (SELECT product_id FROM favorites WHERE user_id=$1)`, [req.user.id]);
  res.json({ products: rows });
}));
r.get('/favorites/ids', auth('customer'), wrap(async (req, res) => {
  res.json({ ids: (await q('SELECT product_id FROM favorites WHERE user_id=$1', [req.user.id])).rows.map((x) => x.product_id) });
}));
r.put('/favorites/:id', auth('customer'), wrap(async (req, res) => {
  await q('INSERT INTO favorites VALUES($1,$2) ON CONFLICT DO NOTHING', [req.user.id, num(req.params.id)]).catch(() => { throw new HttpError(404, 'not_found'); });
  res.json({ ok: true });
}));
r.delete('/favorites/:id', auth('customer'), wrap(async (req, res) => {
  await q('DELETE FROM favorites WHERE user_id=$1 AND product_id=$2', [req.user.id, num(req.params.id)]);
  res.json({ ok: true });
}));

// ---------- cart ----------
async function cartView(userId) {
  const { rows } = await q(`SELECT ci.qty, p.id AS product_id, p.name_tg,p.name_ru,p.image_id,p.stock,p.store_id,s.name AS store_name,
    ROUND(p.price*(1-p.discount_pct/100),2)::float AS final_price FROM cart_items ci JOIN products p ON p.id=ci.product_id JOIN stores s ON s.id=p.store_id
    WHERE ci.user_id=$1 ORDER BY p.store_id, p.id`, [userId]);
  return { items: rows, subtotal: round2(rows.reduce((a, i) => a + i.final_price * i.qty, 0)) };
}
r.get('/cart', auth('customer'), wrap(async (req, res) => res.json(await cartView(req.user.id))));
r.put('/cart/:id', auth('customer'), wrap(async (req, res) => {
  const { qty } = validate(z.object({ qty: z.number().int().min(0).max(99) }), req.body);
  const pid = num(req.params.id);
  if (qty === 0) await q('DELETE FROM cart_items WHERE user_id=$1 AND product_id=$2', [req.user.id, pid]);
  else {
    const { rows } = await q(`SELECT p.stock FROM products p JOIN stores s ON s.id=p.store_id JOIN categories c ON c.id=p.category_id WHERE p.id=$1 AND ${VISIBLE}`, [pid]);
    if (!rows[0]) throw new HttpError(404, 'not_found');
    if (rows[0].stock < qty) throw new HttpError(409, 'insufficient_stock');
    await q('INSERT INTO cart_items VALUES($1,$2,$3) ON CONFLICT (user_id,product_id) DO UPDATE SET qty=$3', [req.user.id, pid, qty]);
  }
  res.json(await cartView(req.user.id));
}));

// ---------- addresses ----------
const addrSchema = z.object({ label: z.string().max(40).optional(), district_id: z.number().int().optional(), street: z.string().trim().min(3).max(200), details: z.string().max(200).optional(), phone: z.string().max(20).optional() });
r.get('/addresses', auth('customer'), wrap(async (req, res) => res.json({ addresses: (await q('SELECT * FROM addresses WHERE user_id=$1 ORDER BY id', [req.user.id])).rows })));
r.post('/addresses', auth('customer'), wrap(async (req, res) => {
  const b = validate(addrSchema, req.body);
  const { rows } = await q('INSERT INTO addresses(user_id,label,district_id,street,details,phone) VALUES($1,$2,$3,$4,$5,$6) RETURNING *', [req.user.id, b.label, b.district_id, b.street, b.details, b.phone]);
  res.status(201).json({ address: rows[0] });
}));
r.delete('/addresses/:id', auth('customer'), wrap(async (req, res) => {
  await q('DELETE FROM addresses WHERE id=$1 AND user_id=$2', [num(req.params.id), req.user.id]);
  res.json({ ok: true });
}));

// ---------- promo ----------
async function findPromo(code, subtotal, client) {
  const { rows } = await (client || { query: q }).query('SELECT * FROM promo_codes WHERE code=$1 AND active', [String(code).trim().toUpperCase()]);
  const p = rows[0];
  if (!p || (p.expires && p.expires < new Date().toISOString().slice(0, 10)) || (p.max_uses != null && p.used >= p.max_uses)) throw new HttpError(400, 'promo_invalid');
  if (subtotal < p.min_order) throw new HttpError(400, 'promo_min_order');
  const disc = p.kind === 'percent' ? round2((subtotal * p.value) / 100) : Math.min(p.value, subtotal);
  return { promo: p, discount: disc };
}
r.post('/promo/check', auth('customer'), wrap(async (req, res) => {
  const { code } = validate(z.object({ code: z.string().max(40) }), req.body);
  const cart = await cartView(req.user.id);
  const { discount } = await findPromo(code, cart.subtotal);
  res.json({ discount });
}));

// ---------- checkout ----------
r.post('/checkout', auth('customer'), wrap(async (req, res) => {
  const b = validate(z.object({
    address_id: z.number().int().optional(), address: addrSchema.optional(),
    payment_method: z.string().default('cod'), promo_code: z.string().max(40).optional().or(z.literal('')), note: z.string().max(300).optional(),
  }), req.body);
  if (b.payment_method !== 'cod') await createPayment(b.payment_method, null); // throws 501/400: online payments are not enabled
  const settings = await getSettings();
  const orders = await tx(async (c) => {
    let addr;
    if (b.address_id) addr = (await c.query('SELECT * FROM addresses WHERE id=$1 AND user_id=$2', [b.address_id, req.user.id])).rows[0];
    else if (b.address) addr = b.address;
    if (!addr) throw new HttpError(400, 'address_required');
    const district = addr.district_id ? (await c.query('SELECT * FROM districts WHERE id=$1 AND active', [addr.district_id])).rows[0] : null;
    if (addr.district_id && !district) throw new HttpError(400, 'district_unavailable');
    const lines = (await c.query(`SELECT ci.qty,p.id,p.name_tg,p.name_ru,p.stock,p.active,p.store_id,p.price,p.discount_pct,p.category_id,
      s.status AS store_status, s.commission_pct AS store_pct, c.commission_pct AS cat_pct, c.restricted
      FROM cart_items ci JOIN products p ON p.id=ci.product_id JOIN stores s ON s.id=p.store_id JOIN categories c ON c.id=p.category_id
      WHERE ci.user_id=$1 ORDER BY p.id FOR UPDATE OF p`, [req.user.id])).rows;
    if (!lines.length) throw new HttpError(400, 'cart_empty');
    for (const l of lines) {
      if (!l.active || l.store_status !== 'approved') throw new HttpError(409, 'product_unavailable');
      if (l.restricted && settings.pharmacy_enabled !== 'true') throw new HttpError(403, 'restricted_category');
      if (l.stock < l.qty) throw new HttpError(409, 'insufficient_stock');
    }
    const byStore = new Map();
    for (const l of lines) { if (!byStore.has(l.store_id)) byStore.set(l.store_id, []); byStore.get(l.store_id).push(l); }
    const subs = [...byStore.entries()].map(([sid, ls]) => ({ sid, ls, sub: round2(ls.reduce((a, l) => a + finalPrice(l) * l.qty, 0)) }));
    const grand = round2(subs.reduce((a, s) => a + s.sub, 0));
    let promo = null, promoTotal = 0;
    if (b.promo_code) { const f = await findPromo(b.promo_code, grand, c); promo = f.promo; promoTotal = f.discount; await c.query('UPDATE promo_codes SET used=used+1 WHERE id=$1', [promo.id]); }
    const fee = district?.delivery_fee != null ? district.delivery_fee : num(settings.base_delivery_fee, 10);
    const group = 'G' + Date.now().toString(36) + req.user.id;
    const out = []; let allocated = 0;
    for (const [i, s] of subs.entries()) {
      const share = i === subs.length - 1 ? round2(promoTotal - allocated) : round2((promoTotal * s.sub) / grand);
      allocated += share;
      const pct = resolveCommissionPct({ commission_pct: s.ls[0].store_pct }, { commission_pct: s.ls[0].cat_pct }, settings.default_commission_pct);
      const f = computeFinancials({ subtotal: s.sub, promoDiscount: share, deliveryFee: fee, commissionPct: pct, courierSharePct: num(settings.courier_share_pct, 80) });
      const o = (await c.query(`INSERT INTO orders(customer_id,store_id,group_ref,payment_method,address_text,address_phone,district_id,note,subtotal,promo_code,promo_discount,delivery_fee,total,commission_pct,commission_amount,seller_payout,courier_earning)
        VALUES($1,$2,$3,'cod',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
        [req.user.id, s.sid, group, [addr.street, addr.details].filter(Boolean).join(', '), addr.phone || req.user.phone, addr.district_id || null, b.note || null,
          f.subtotal, promo?.code || null, f.promoDiscount, f.deliveryFee, f.total, pct, f.commissionAmount, f.sellerPayout, f.courierEarning])).rows[0];
      for (const l of s.ls) {
        await c.query('INSERT INTO order_items(order_id,product_id,name,unit_price,qty) VALUES($1,$2,$3,$4,$5)', [o.id, l.id, l.name_ru + ' / ' + l.name_tg, finalPrice(l), l.qty]);
        await c.query('UPDATE products SET stock=stock-$1 WHERE id=$2', [l.qty, l.id]);
      }
      await c.query(`INSERT INTO order_events(order_id,status) VALUES($1,'pending')`, [o.id]);
      await c.query(`INSERT INTO payments(order_id,provider,status,amount) VALUES($1,'cod','pending',$2)`, [o.id, o.total]);
      const owner = (await c.query('SELECT owner_id FROM stores WHERE id=$1', [s.sid])).rows[0].owner_id;
      await notify(c, owner, 'Новый заказ / Фармоиши нав', `#${o.id}`);
      out.push(o);
    }
    await c.query('DELETE FROM cart_items WHERE user_id=$1', [req.user.id]);
    await notify(c, req.user.id, 'Заказ оформлен / Фармоиш қабул шуд', out.map((o) => '#' + o.id).join(', '));
    return out;
  });
  res.status(201).json({ orders });
}));

// ---------- orders ----------
r.get('/orders', auth('customer'), wrap(async (req, res) => {
  const { rows } = await q(`SELECT o.*, s.name AS store_name FROM orders o JOIN stores s ON s.id=o.store_id WHERE customer_id=$1 ORDER BY o.id DESC LIMIT 100`, [req.user.id]);
  res.json({ orders: rows });
}));
r.get('/orders/:id', auth('customer'), wrap(async (req, res) => {
  const { rows } = await q(`SELECT o.*, s.name AS store_name, cu.name AS courier_name, cu.phone AS courier_phone FROM orders o JOIN stores s ON s.id=o.store_id LEFT JOIN users cu ON cu.id=o.courier_id WHERE o.id=$1 AND o.customer_id=$2`, [num(req.params.id), req.user.id]);
  if (!rows[0]) throw new HttpError(404, 'not_found');
  const [items, events] = await Promise.all([
    q('SELECT product_id,name,unit_price,qty FROM order_items WHERE order_id=$1', [rows[0].id]),
    q('SELECT status,at FROM order_events WHERE order_id=$1 ORDER BY id', [rows[0].id]),
  ]);
  res.json({ order: rows[0], items: items.rows, events: events.rows });
}));
r.post('/orders/:id/cancel', auth('customer'), wrap(async (req, res) => {
  await tx(async (c) => {
    const o = (await c.query('SELECT * FROM orders WHERE id=$1 AND customer_id=$2 FOR UPDATE', [num(req.params.id), req.user.id])).rows[0];
    if (!o) throw new HttpError(404, 'not_found');
    if (o.status !== 'pending') throw new HttpError(409, 'cannot_cancel');
    const { cancelOrder } = await import('./orderflow.js');
    await cancelOrder(c, o);
  });
  res.json({ ok: true });
}));

// ---------- reviews ----------
r.post('/products/:id/reviews', auth('customer'), wrap(async (req, res) => {
  const b = validate(z.object({ rating: z.number().int().min(1).max(5), comment: z.string().max(500).optional() }), req.body);
  const pid = num(req.params.id);
  const bought = await q(`SELECT o.id FROM orders o JOIN order_items i ON i.order_id=o.id WHERE o.customer_id=$1 AND i.product_id=$2 AND o.status='delivered' LIMIT 1`, [req.user.id, pid]);
  if (!bought.rowCount) throw new HttpError(403, 'purchase_required');
  await q('INSERT INTO reviews(user_id,product_id,order_id,rating,comment) VALUES($1,$2,$3,$4,$5) ON CONFLICT (user_id,product_id) DO UPDATE SET rating=$4, comment=$5', [req.user.id, pid, bought.rows[0].id, b.rating, b.comment || null]);
  res.status(201).json({ ok: true });
}));

// ---------- notifications (all roles) ----------
r.get('/notifications', auth(), wrap(async (req, res) => {
  res.json({ notifications: (await q('SELECT * FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 50', [req.user.id])).rows });
}));
r.post('/notifications/read', auth(), wrap(async (req, res) => { await q('UPDATE notifications SET read=true WHERE user_id=$1', [req.user.id]); res.json({ ok: true }); }));

// ---------- support tickets (any signed-in non-admin user) ----------
const noAdmin = (req, _res, next) => (req.user.role === 'admin' ? next(new HttpError(403, 'forbidden')) : next());
r.post('/support', auth(), noAdmin, wrap(async (req, res) => {
  const b = validate(z.object({ subject: z.string().trim().min(3).max(150), body: z.string().trim().min(1).max(2000), order_id: z.number().int().optional() }), req.body);
  const t = await tx(async (c) => {
    if (b.order_id && !(await c.query('SELECT 1 FROM orders WHERE id=$1 AND customer_id=$2', [b.order_id, req.user.id])).rowCount) throw new HttpError(400, 'order_invalid');
    const t = (await c.query('INSERT INTO support_tickets(user_id,order_id,subject) VALUES($1,$2,$3) RETURNING *', [req.user.id, b.order_id || null, b.subject])).rows[0];
    await c.query('INSERT INTO support_messages(ticket_id,sender_id,body) VALUES($1,$2,$3)', [t.id, req.user.id, b.body]);
    return t;
  });
  res.status(201).json({ ticket: t });
}));
r.get('/support', auth(), noAdmin, wrap(async (req, res) => res.json({ tickets: (await q('SELECT * FROM support_tickets WHERE user_id=$1 ORDER BY updated_at DESC', [req.user.id])).rows })));
r.get('/support/:id', auth(), noAdmin, wrap(async (req, res) => {
  const t = (await q('SELECT * FROM support_tickets WHERE id=$1 AND user_id=$2', [num(req.params.id), req.user.id])).rows[0];
  if (!t) throw new HttpError(404, 'not_found');
  res.json({ ticket: t, messages: (await q('SELECT id,from_staff,body,created_at FROM support_messages WHERE ticket_id=$1 ORDER BY id', [t.id])).rows });
}));
r.post('/support/:id/messages', auth(), noAdmin, wrap(async (req, res) => {
  const b = validate(z.object({ body: z.string().trim().min(1).max(2000) }), req.body);
  const t = (await q('SELECT * FROM support_tickets WHERE id=$1 AND user_id=$2', [num(req.params.id), req.user.id])).rows[0];
  if (!t) throw new HttpError(404, 'not_found');
  await q('INSERT INTO support_messages(ticket_id,sender_id,body) VALUES($1,$2,$3)', [t.id, req.user.id, b.body]);
  await q(`UPDATE support_tickets SET status='open', updated_at=now() WHERE id=$1`, [t.id]);
  res.status(201).json({ ok: true });
}));
export default r;
