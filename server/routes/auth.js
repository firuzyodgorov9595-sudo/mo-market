import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { q, tx } from '../db.js';
import { z, validate, wrap, auth, signToken, HttpError } from '../lib.js';

const r = Router();
const phone = z.string().trim().regex(/^\+?[0-9]{9,15}$/, 'invalid phone');
const password = z.string().min(8).max(100);

r.post('/register', wrap(async (req, res) => {
  const b = validate(z.object({
    name: z.string().trim().min(2).max(80), phone, password, email: z.string().email().optional().or(z.literal('')),
    role: z.enum(['customer', 'seller', 'courier']).default('customer'),
    store: z.object({ name: z.string().trim().min(2).max(100), category_id: z.number().int(), district_id: z.number().int().optional(), address: z.string().max(200).optional(), description: z.string().max(1000).optional() }).optional(),
    vehicle: z.string().max(50).optional(),
  }), req.body);
  if (b.role === 'seller' && !b.store) throw new HttpError(400, 'validation: store required for sellers');
  const hash = await bcrypt.hash(b.password, 10);
  const user = await tx(async (c) => {
    if ((await c.query('SELECT 1 FROM users WHERE phone=$1', [b.phone])).rowCount) throw new HttpError(409, 'phone_taken');
    const status = b.role === 'customer' ? 'active' : 'pending'; // sellers/couriers need admin approval
    const u = (await c.query('INSERT INTO users(name,phone,email,password_hash,role,status,vehicle) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,name,phone,role,status,points,lang',
      [b.name, b.phone, b.email || null, hash, b.role, status, b.vehicle || null])).rows[0];
    if (b.role === 'seller') {
      await c.query('INSERT INTO stores(owner_id,name,description,category_id,district_id,address,phone) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [u.id, b.store.name, b.store.description || null, b.store.category_id, b.store.district_id || null, b.store.address || null, b.phone]);
    }
    return u;
  });
  res.status(201).json({ token: signToken(user), user });
}));

r.post('/login', wrap(async (req, res) => {
  const b = validate(z.object({ phone, password: z.string().max(100) }), req.body);
  const { rows } = await q('SELECT * FROM users WHERE phone=$1', [b.phone]);
  const u = rows[0];
  // constant-ish behavior: compare even when user missing
  const ok = await bcrypt.compare(b.password, u ? u.password_hash : '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidinv');
  if (!u || !ok) throw new HttpError(401, 'invalid_credentials');
  if (u.role === 'admin') throw new HttpError(401, 'invalid_credentials'); // admins sign in only at /admin/login
  if (u.status === 'blocked') throw new HttpError(403, 'account_blocked');
  const { password_hash, ...user } = u;
  res.json({ token: signToken(u), user });
}));

r.get('/me', auth(), (req, res) => res.json({ user: req.user }));

r.patch('/me', auth(), wrap(async (req, res) => {
  const b = validate(z.object({ name: z.string().trim().min(2).max(80).optional(), email: z.string().email().optional().or(z.literal('')), lang: z.enum(['tg', 'ru']).optional() }), req.body);
  const { rows } = await q('UPDATE users SET name=COALESCE($1,name), email=COALESCE($2,email), lang=COALESCE($3,lang) WHERE id=$4 RETURNING id,name,phone,email,role,status,points,lang', [b.name, b.email, b.lang, req.user.id]);
  res.json({ user: rows[0] });
}));

r.post('/password', auth(), wrap(async (req, res) => {
  const b = validate(z.object({ current: z.string(), next: password }), req.body);
  const { rows } = await q('SELECT password_hash FROM users WHERE id=$1', [req.user.id]);
  if (!(await bcrypt.compare(b.current, rows[0].password_hash))) throw new HttpError(401, 'invalid_credentials');
  await q('UPDATE users SET password_hash=$1 WHERE id=$2', [await bcrypt.hash(b.next, 10), req.user.id]);
  res.json({ ok: true });
}));
export default r;
