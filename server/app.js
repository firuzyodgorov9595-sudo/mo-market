import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import { rateLimit } from 'express-rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { q } from './db.js';
import { wrap, auth, HttpError } from './lib.js';
import authRoutes from './routes/auth.js';
import customer from './routes/customer.js';
import seller from './routes/seller.js';
import courier from './routes/courier.js';
import admin from './routes/admin.js';
import adminAuth from './routes/adminAuth.js';

export function createApp({ rateLimits = true } = {}) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:', 'blob:'], styleSrc: ["'self'", "'unsafe-inline'"], scriptSrc: ["'self'"], connectSrc: ["'self'"], objectSrc: ["'none'"] } } }));
  app.use(compression());

  app.get('/health', wrap(async (_req, res) => {
    await q('SELECT 1');
    res.json({ status: 'ok' });
  }));

  // image upload: raw binary body, validated by magic bytes
  const sniff = (b) => (b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'image/png' : b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP' ? 'image/webp' : null);
  const uploadLimit = rateLimits ? rateLimit({ windowMs: 60_000, limit: 30 }) : (_q, _s, n) => n();
  app.post('/api/upload', uploadLimit, auth('seller', 'admin'), express.raw({ type: () => true, limit: '3mb' }), wrap(async (req, res) => {
    if (!Buffer.isBuffer(req.body) || req.body.length < 12) throw new HttpError(400, 'empty_body');
    const mime = sniff(req.body);
    if (!mime) throw new HttpError(415, 'unsupported_image_type');
    const { rows } = await q('INSERT INTO images(mime,data,owner_id) VALUES($1,$2,$3) RETURNING id', [mime, req.body, req.user.id]);
    res.status(201).json({ id: rows[0].id, url: `/api/images/${rows[0].id}` });
  }));
  app.get('/api/images/:id', wrap(async (req, res) => {
    const { rows } = await q('SELECT mime,data FROM images WHERE id=$1', [parseInt(req.params.id, 10) || 0]);
    if (!rows[0]) throw new HttpError(404, 'not_found');
    res.set({ 'Content-Type': rows[0].mime, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' }).send(rows[0].data);
  }));

  app.use(express.json({ limit: '100kb' }));
  if (rateLimits) {
    app.use('/api', rateLimit({ windowMs: 60_000, limit: 300 }));
    app.use('/api/auth/login', rateLimit({ windowMs: 15 * 60_000, limit: 20 }));
    app.use('/api/admin-auth/login', rateLimit({ windowMs: 15 * 60_000, limit: 10 }));
    app.use('/api/admin-auth/claim', rateLimit({ windowMs: 60 * 60_000, limit: 10 }));
    app.use('/api/auth/register', rateLimit({ windowMs: 60 * 60_000, limit: 20 }));
  }
  app.use('/api/auth', authRoutes);
  app.use('/api/admin-auth', adminAuth);
  app.use('/api/seller', seller);
  app.use('/api/courier', courier);
  app.use('/api/admin', admin);
  app.use('/api', customer);
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'not_found')));

  const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist, { maxAge: '1h', setHeaders: (res, p) => { if (/sw\.js$|index\.html$/.test(p)) res.set('Cache-Control', 'no-cache'); } }));
    app.get(/^\/(?!api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'too_large' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'bad_json' });
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
    if (err.status === 501) return res.status(501).json({ error: err.message });
    if (err.code === '23505') return res.status(409).json({ error: 'duplicate' });
    if (err.code === '23503') return res.status(400).json({ error: 'invalid_reference' });
    console.error(err);
    res.status(500).json({ error: 'server_error' });
  });
  return app;
}
