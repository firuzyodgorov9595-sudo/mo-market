import { HttpError, notify } from '../lib.js';
import { getSettings, num } from '../lib.js';

export const FLOW = { pending: ['accepted', 'cancelled'], accepted: ['preparing', 'cancelled'], preparing: ['ready', 'cancelled'], ready: ['on_the_way', 'cancelled'], on_the_way: ['delivered'], delivered: [], cancelled: [] };

export async function setStatus(c, order, status) {
  if (!FLOW[order.status].includes(status)) throw new HttpError(409, `invalid_transition ${order.status}->${status}`);
  if (status === 'cancelled') return cancelOrder(c, order);
  let extra = '';
  if (status === 'delivered') extra = ', delivered_at=now(), cash_collected=true';
  await c.query(`UPDATE orders SET status=$1${extra} WHERE id=$2`, [status, order.id]);
  await c.query('INSERT INTO order_events(order_id,status) VALUES($1,$2)', [order.id, status]);
  await notify(c, order.customer_id, `Заказ #${order.id}: ${status}`, null);
  if (status === 'delivered') await c.query("UPDATE payments SET status='collected',updated_at=now() WHERE order_id=$1 AND status='pending'", [order.id]);
  if (status === 'delivered') {
    const s = await getSettings();
    if (s.loyalty_enabled === 'true') {
      const pts = Math.floor(order.total / 10) * num(s.points_per_10_tjs, 1);
      await c.query('UPDATE orders SET points_awarded=$1 WHERE id=$2', [pts, order.id]);
      await c.query('UPDATE users SET points=points+$1 WHERE id=$2', [pts, order.customer_id]);
    }
  }
}

export async function cancelOrder(c, order) {
  if (!FLOW[order.status].includes('cancelled')) throw new HttpError(409, 'cannot_cancel');
  const items = (await c.query('SELECT product_id,qty FROM order_items WHERE order_id=$1', [order.id])).rows;
  for (const i of items) if (i.product_id) await c.query('UPDATE products SET stock=stock+$1 WHERE id=$2', [i.qty, i.product_id]);
  await c.query(`UPDATE orders SET status='cancelled' WHERE id=$1`, [order.id]);
  await c.query("UPDATE payments SET status='void',updated_at=now() WHERE order_id=$1", [order.id]);
  await c.query(`INSERT INTO order_events(order_id,status) VALUES($1,'cancelled')`, [order.id]);
  await notify(c, order.customer_id, `Заказ #${order.id} отменён / бекор шуд`, null);
}
