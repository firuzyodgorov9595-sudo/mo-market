import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { q } from './db.js';

export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

const secret = () => {
  const s = process.env.JWT_SECRET;
  if (!s) {
    if (process.env.NODE_ENV === 'production') throw new Error('JWT_SECRET is required in production');
    return 'dev-only-insecure-secret';
  }
  return s;
};
export const signToken = (u, expiresIn = '7d') => jwt.sign({ id: u.id, role: u.role }, secret(), { expiresIn });

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const auth = (...roles) => wrap(async (req, _res, next) => {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) throw new HttpError(401, 'auth_required');
  let p;
  try { p = jwt.verify(h.slice(7), secret()); } catch { throw new HttpError(401, 'invalid_token'); }
  const { rows } = await q('SELECT id,name,phone,email,role,admin_role,status,points,lang FROM users WHERE id=$1', [p.id]);
  const u = rows[0];
  if (!u) throw new HttpError(401, 'invalid_token');
  if (u.status === 'blocked') throw new HttpError(403, 'account_blocked');
  if (roles.length && !roles.includes(u.role)) throw new HttpError(403, 'forbidden');
  if (u.status === 'pending' && roles.length && u.role !== 'customer') throw new HttpError(403, 'account_pending');
  req.user = u;
  next();
});

export const validate = (schema, data) => {
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpError(400, 'validation: ' + r.error.issues.map((i) => i.path.join('.') + ' ' + i.message).join('; '));
  return r.data;
};
export { z };

export async function getSettings() {
  const { rows } = await q('SELECT key,value FROM settings');
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}
export const num = (v, d = 0) => (v === undefined || v === null || v === '' || isNaN(Number(v)) ? d : Number(v));

export async function notify(client, userId, title, body) {
  await (client || { query: q }).query('INSERT INTO notifications(user_id,title,body) VALUES($1,$2,$3)', [userId, title, body || null]);
}

/** Commission priority: store override > category rate > global default. */
export function resolveCommissionPct(store, category, defaultPct) {
  if (store && store.commission_pct != null) return Number(store.commission_pct);
  if (category && category.commission_pct != null) return Number(category.commission_pct);
  return Number(defaultPct);
}

/** Pure order financial calculation. Promo discounts are funded by the platform. */
export function computeFinancials({ subtotal, promoDiscount = 0, deliveryFee, commissionPct, courierSharePct }) {
  const commission = round2((subtotal * commissionPct) / 100);
  const promo = Math.min(round2(promoDiscount), subtotal);
  return {
    subtotal: round2(subtotal),
    promoDiscount: promo,
    deliveryFee: round2(deliveryFee),
    total: round2(subtotal - promo + deliveryFee),
    commissionAmount: commission,
    sellerPayout: round2(subtotal - commission),
    courierEarning: round2((deliveryFee * courierSharePct) / 100),
  };
}
export const finalPrice = (p) => round2(p.price * (1 - (p.discount_pct || 0) / 100));

// ---------- admin permissions & audit ----------
const ROLE_AREAS = {
  operations: ['dashboard', 'users_read', 'users', 'stores', 'products', 'orders', 'orders_read', 'geo', 'marketing', 'couriers'],
  finance: ['dashboard', 'users_read', 'orders_read', 'finance', 'commissions'],
  support: ['dashboard', 'users_read', 'orders_read', 'support', 'notifications', 'loyalty'],
};
export const adminAreas = (u) => (u.admin_role === 'super_admin' ? ['*'] : ROLE_AREAS[u.admin_role] || []);
export const can = (u, area) => { const a = adminAreas(u); return a.includes('*') || a.includes(area); };
/** Require any one of the areas (super_admin passes everything). */
export const need = (...areas) => (req, _res, next) => (areas.some((a) => can(req.user, a)) ? next() : next(new HttpError(403, 'forbidden_permission')));

const SENSITIVE = /pass|token|secret|code|hash/i;
const clean = (v, d = 0) => {
  if (v == null || d > 3) return v;
  if (typeof v === 'string') return v.slice(0, 200);
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => clean(x, d + 1));
  if (typeof v === 'object') return Object.fromEntries(Object.entries(v).slice(0, 30).map(([k, x]) => [k, SENSITIVE.test(k) ? '[redacted]' : clean(x, d + 1)]));
  return v;
};
export async function audit(req, action, entity, entityId, meta, actor) {
  const a = actor || req.user || {};
  try {
    await q('INSERT INTO audit_logs(actor_id,actor_name,action,entity,entity_id,meta,ip) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [a.id || null, a.name || null, action, entity || null, entityId != null ? String(entityId) : null, meta ? JSON.stringify(clean(meta)) : null, req.ip]);
  } catch (e) { console.error('audit failed', e.message); }
}
export const auditWrites = (req, res, next) => {
  if (req.method !== 'GET') res.on('finish', () => {
    if (res.statusCode < 400 && req.user) {
      const parts = req.originalUrl.split('?')[0].replace(/^\/api\/admin\//, '').split('/').filter(Boolean);
      audit(req, `${req.method} /${parts.join('/')}`, parts[0], parts.find((x, i) => i > 0 && /^\d+$/.test(x)), req.body);
    }
  });
  next();
};
