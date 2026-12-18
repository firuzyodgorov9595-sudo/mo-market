import { Router } from 'express';
import { q, tx } from '../db.js';
import { z, validate, wrap, auth, HttpError, getSettings, num } from '../lib.js';
import { setStatus } from './orderflow.js';

const r = Router();
r.use(auth('seller'));

const myStore = async (req) => {
  const s = (await q('SELECT * FROM stores WHERE owner_id=$1', [req.user.id])).rows[0];
  if (!s) throw new HttpError(404, 'no_store');
  return s;
};
const approvedStore = async (req) => {
  const s = await myStore(req);
  if (s.status !== 'approved') throw new HttpError(403, 'store_not_approved');
  return s;
};

r.get('/store', wrap(async (req, res) => res.json({ store: await myStore(req) })));
r.patch('/store', wrap(async (req, res) => {
  const b = validate(z.object({ name: z.string().trim().min(2).max(100).optional(), description: z.string().max(1000).optional(), address: z.string().max(200).optional(), phone: z.string().max(20).optional(), image_id: z.number().int().nullable().optional() }), req.body);
  const s = await myStore(req);
  const { rows } = await q('UPDATE stores SET name=COALESCE($1,name),description=COALESCE($2,description),address=COALESCE($3,address),phone=COALESCE($4,phone),image_id=COALESCE($5,image_id) WHERE id=$6 RETURNING *', [b.name, b.description, b.address, b.phone, b.image_id, s.id]);
  res.json({ store: rows[0] });
}));

const prod = z.object({
  category_id: z.number().int(), name_tg: z.string().trim().min(1).max(120), name_ru: z.string().trim().min(1).max(120),
  desc_tg: z.string().max(2000).optional(), desc_ru: z.string().max(2000).optional(),
  price: z.number().min(0).max(1000000), discount_pct: z.number().min(0).max(90), stock: z.number().int().min(0).max(100000),
  image_id: z.number().int().nullable().optional(), active: z.boolean(),
});
async function checkCategory(id) {
  const c = (await q('SELECT restricted FROM categories WHERE id=$1', [id])).rows[0];
  if (!c) throw new HttpError(400, 'category_invalid');
  if (c.restricted && (await getSettings()).pharmacy_enabled !== 'true') throw new HttpError(403, 'restricted_category');
}

r.get('/products', wrap(async (req, res) => {
  const s = await myStore(req);
  res.json({ products: (await q('SELECT * FROM products WHERE store_id=$1 ORDER BY id DESC', [s.id])).rows });
}));
r.post('/products', wrap(async (req, res) => {
  const s = await approvedStore(req);
  const b = validate(prod.extend({ discount_pct: prod.shape.discount_pct.default(0), active: prod.shape.active.default(true) }), req.body);
  await checkCategory(b.category_id);
  const { rows } = await q(`INSERT INTO products(store_id,category_id,name_tg,name_ru,desc_tg,desc_ru,price,discount_pct,stock,image_id,active) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [s.id, b.category_id, b.name_tg, b.name_ru, b.desc_tg, b.desc_ru, b.price, b.discount_pct, b.stock, b.image_id || null, b.active]);
  res.status(201).json({ product: rows[0] });
}));
r.patch('/products/:id', wrap(async (req, res) => {
  const s = await approvedStore(req);
  const b = validate(prod.partial(), req.body);
  if (b.category_id) await checkCategory(b.category_id);
  const cur = (await q('SELECT * FROM products WHERE id=$1 AND store_id=$2', [num(req.params.id), s.id])).rows[0];
  if (!cur) throw new HttpError(404, 'not_found');
  const m = { ...cur, ...b };
  const { rows } = await q(`UPDATE products SET category_id=$1,name_tg=$2,name_ru=$3,desc_tg=$4,desc_ru=$5,price=$6,discount_pct=$7,stock=$8,image_id=$9,active=$10 WHERE id=$11 RETURNING *`,
    [m.category_id, m.name_tg, m.name_ru, m.desc_tg, m.desc_ru, m.price, m.discount_pct, m.stock, m.image_id, m.active, cur.id]);
  res.json({ product: rows[0] });
}));
r.delete('/products/:id', wrap(async (req, res) => {
  const s = await myStore(req);
  await q('UPDATE products SET active=false WHERE id=$1 AND store_id=$2', [num(req.params.id), s.id]); // soft delete keeps order history
  res.json({ ok: true });
}));

r.get('/orders', wrap(async (req, res) => {
  const s = await myStore(req);
  const { rows } = await q(`SELECT o.*, (SELECT json_agg(json_build_object('name',name,'qty',qty,'unit_price',unit_price)) FROM order_items WHERE order_id=o.id) AS items FROM orders o WHERE store_id=$1 ORDER BY id DESC LIMIT 200`, [s.id]);
  res.json({ orders: rows });
}));
r.post('/orders/:id/status', wrap(async (req, res) => {
  const { status } = validate(z.object({ status: z.enum(['accepted', 'preparing', 'ready', 'cancelled']) }), req.body);
  const s = await myStore(req);
  await tx(async (c) => {
    const o = (await c.query('SELECT * FROM orders WHERE id=$1 AND store_id=$2 FOR UPDATE', [num(req.params.id), s.id])).rows[0];
    if (!o) throw new HttpError(404, 'not_found');
    await setStatus(c, o, status);
  });
  res.json({ ok: true });
}));

r.get('/reports', wrap(async (req, res) => {
  const s = await myStore(req);
  const tot = (await q(`SELECT COUNT(*)::int AS orders, COALESCE(SUM(subtotal),0)::float AS gross, COALESCE(SUM(commission_amount),0)::float AS commission,
    COALESCE(SUM(seller_payout),0)::float AS payout, COALESCE(SUM(seller_payout) FILTER (WHERE seller_settled),0)::float AS settled,
    COALESCE(SUM(seller_payout) FILTER (WHERE NOT seller_settled),0)::float AS unsettled
    FROM orders WHERE store_id=$1 AND status='delivered'`, [s.id])).rows[0];
  const daily = (await q(`SELECT to_char(delivered_at,'YYYY-MM-DD') AS day, COUNT(*)::int AS orders, SUM(subtotal)::float AS gross, SUM(commission_amount)::float AS commission, SUM(seller_payout)::float AS payout
    FROM orders WHERE store_id=$1 AND status='delivered' GROUP BY 1 ORDER BY 1 DESC LIMIT 30`, [s.id])).rows;
  res.json({ totals: tot, daily });
}));
export default r;
