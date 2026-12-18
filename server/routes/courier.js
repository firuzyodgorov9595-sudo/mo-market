import { Router } from 'express';
import { q, tx } from '../db.js';
import { z, validate, wrap, auth, HttpError, num } from '../lib.js';
import { setStatus } from './orderflow.js';

const r = Router();
r.use(auth('courier'));
const COLS = `o.*, s.name AS store_name, s.address AS store_address, s.phone AS store_phone, cu.name AS customer_name`;
const FROM = `FROM orders o JOIN stores s ON s.id=o.store_id JOIN users cu ON cu.id=o.customer_id`;

r.get('/available', wrap(async (_req, res) => {
  res.json({ orders: (await q(`SELECT o.id,o.address_text,o.delivery_fee,o.courier_earning,o.total,o.status,s.name AS store_name,s.address AS store_address ${FROM} WHERE o.courier_id IS NULL AND o.status IN ('ready','preparing','accepted') ORDER BY o.id`)).rows });
}));
r.post('/orders/:id/claim', wrap(async (req, res) => {
  await tx(async (c) => {
    const o = (await c.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [num(req.params.id)])).rows[0];
    if (!o) throw new HttpError(404, 'not_found');
    if (o.courier_id) throw new HttpError(409, 'already_assigned');
    if (!['accepted', 'preparing', 'ready'].includes(o.status)) throw new HttpError(409, 'not_claimable');
    await c.query('UPDATE orders SET courier_id=$1 WHERE id=$2', [req.user.id, o.id]);
  });
  res.json({ ok: true });
}));
r.get('/orders', wrap(async (req, res) => {
  res.json({ orders: (await q(`SELECT ${COLS} ${FROM} WHERE o.courier_id=$1 AND o.status NOT IN ('delivered','cancelled') ORDER BY o.id`, [req.user.id])).rows });
}));
r.post('/orders/:id/status', wrap(async (req, res) => {
  const { status } = validate(z.object({ status: z.enum(['on_the_way', 'delivered']) }), req.body);
  await tx(async (c) => {
    const o = (await c.query('SELECT * FROM orders WHERE id=$1 AND courier_id=$2 FOR UPDATE', [num(req.params.id), req.user.id])).rows[0];
    if (!o) throw new HttpError(404, 'not_found');
    await setStatus(c, o, status);
  });
  res.json({ ok: true });
}));
r.get('/history', wrap(async (req, res) => {
  res.json({ orders: (await q(`SELECT ${COLS} ${FROM} WHERE o.courier_id=$1 AND o.status IN ('delivered','cancelled') ORDER BY o.id DESC LIMIT 200`, [req.user.id])).rows });
}));
r.get('/report', wrap(async (req, res) => {
  const t = (await q(`SELECT COUNT(*)::int AS deliveries, COALESCE(SUM(courier_earning),0)::float AS earnings,
    COALESCE(SUM(total) FILTER (WHERE cash_collected),0)::float AS cash_collected,
    COALESCE(SUM(total) FILTER (WHERE cash_collected AND cash_remitted),0)::float AS cash_remitted,
    COALESCE(SUM(total) FILTER (WHERE cash_collected AND NOT cash_remitted),0)::float AS cash_outstanding
    FROM orders WHERE courier_id=$1 AND status='delivered'`, [req.user.id])).rows[0];
  res.json({ totals: t });
}));
export default r;
