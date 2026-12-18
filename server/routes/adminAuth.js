import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { q, tx } from '../db.js';
import { z, validate, wrap, auth, signToken, HttpError, audit, adminAreas } from '../lib.js';

const r = Router();
const MAX_FAILS = 5, LOCK_MIN = 15;
const DUMMY = '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidinv';

// Dedicated admin sign-in. Generic errors, account lockout, 8h tokens, every attempt audited.
r.post('/login', wrap(async (req, res) => {
  const b = validate(z.object({ phone: z.string().trim().max(20), password: z.string().max(100) }), req.body);
  b.phone = b.phone.replace(/[\s()-]/g, '');
  if (/^[0-9]{9,15}$/.test(b.phone)) b.phone = '+' + b.phone;
  const u = (await q('SELECT * FROM users WHERE phone=$1', [b.phone])).rows[0];
  const isAdmin = u && u.role === 'admin';
  if (isAdmin && u.locked_until && new Date(u.locked_until) > new Date()) {
    await audit(req, 'admin_login_locked', 'user', u.id, null, u);
    throw new HttpError(429, 'account_locked_try_later');
  }
  const ok = await bcrypt.compare(b.password, isAdmin ? u.password_hash : DUMMY);
  if (!isAdmin || !ok || u.status !== 'active') {
    if (isAdmin) {
      const fails = u.failed_logins + 1;
      const lock = fails >= MAX_FAILS;
      await q('UPDATE users SET failed_logins=$1, locked_until=$2 WHERE id=$3', [lock ? 0 : fails, lock ? new Date(Date.now() + LOCK_MIN * 60_000) : u.locked_until, u.id]);
      await audit(req, 'admin_login_failed', 'user', u.id, null, u);
    } else await audit(req, 'admin_login_failed', 'user', null, { phone: b.phone.slice(0, 20) }, { name: 'unknown' });
    throw new HttpError(401, 'invalid_credentials');
  }
  await q('UPDATE users SET failed_logins=0, locked_until=NULL, last_login=now() WHERE id=$1', [u.id]);
  await audit(req, 'admin_login', 'user', u.id, null, u);
  const { password_hash, failed_logins, locked_until, ...user } = u;
  res.json({ token: signToken(u, '8h'), user: { ...user, areas: adminAreas(u) } });
}));

// Ownership-verified promotion of an EXISTING account to super admin.
// Requires: (1) being signed in to that account, (2) re-entering its password,
// (3) the one-time setup code the owner stored in the ADMIN_SETUP_CODE environment variable,
// (4) if ADMIN_PHONE is set, the account's phone must match it. Each distinct code works once.
const claimLimiter = new Map();
r.post('/claim', auth(), wrap(async (req, res) => {
  const expected = process.env.ADMIN_SETUP_CODE;
  if (!expected || expected.length < 12) throw new HttpError(404, 'not_found'); // feature off unless configured
  const key = req.user.id; const now = Date.now();
  const rec = claimLimiter.get(key) || { n: 0, t: now };
  if (now - rec.t > 3_600_000) { rec.n = 0; rec.t = now; }
  if (++rec.n > 5) throw new HttpError(429, 'too_many_attempts');
  claimLimiter.set(key, rec);
  const b = validate(z.object({ password: z.string().max(100), code: z.string().max(200) }), req.body);
  const { rows } = await q('SELECT password_hash,role,phone FROM users WHERE id=$1', [req.user.id]);
  const pwOk = await bcrypt.compare(b.password, rows[0].password_hash);
  const a = Buffer.from(crypto.createHash('sha256').update(b.code).digest()), e = crypto.createHash('sha256').update(expected).digest();
  const codeOk = crypto.timingSafeEqual(a, e);
  if (!pwOk || !codeOk) { await audit(req, 'admin_claim_failed', 'user', req.user.id); throw new HttpError(403, 'verification_failed'); }
  if (process.env.ADMIN_PHONE && process.env.ADMIN_PHONE !== rows[0].phone) { await audit(req, 'admin_claim_wrong_account', 'user', req.user.id); throw new HttpError(403, 'verification_failed'); }
  const fp = 'claimed:' + e.toString('hex').slice(0, 32);
  await tx(async (c) => {
    if ((await c.query('SELECT 1 FROM settings WHERE key=$1', [fp])).rowCount) throw new HttpError(409, 'setup_code_already_used');
    await c.query(`UPDATE users SET role='admin', admin_role='super_admin', status='active' WHERE id=$1`, [req.user.id]);
    await c.query('INSERT INTO settings(key,value) VALUES($1,$2)', [fp, new Date().toISOString()]);
  });
  await audit(req, 'admin_claimed', 'user', req.user.id);
  res.json({ ok: true });
}));

r.get('/me', auth('admin'), (req, res) => res.json({ user: { ...req.user, areas: adminAreas(req.user) } }));
export default r;
