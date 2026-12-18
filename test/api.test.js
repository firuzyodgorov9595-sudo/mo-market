import { test, before, after } from 'node:test';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/momarket_test';
process.env.JWT_SECRET = 'test-secret';
process.env.ADMIN_PHONE = '+992900000099';
process.env.ADMIN_PASSWORD = 'AdminPass-12345';
process.env.ADMIN_SETUP_CODE = 'setup-code-for-tests-0001';

const { pool } = await import('../server/db.js');
const { migrate } = await import('../server/migrate.js');
const { seed } = await import('../server/seed.js');
const { createApp } = await import('../server/app.js');
const { computeFinancials, resolveCommissionPct } = await import('../server/lib.js');

let server, base;
const call = async (method, path, body, token) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, body: json };
};

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(); await seed();
  server = createApp({ rateLimits: false }).listen(0);
  base = 'http://localhost:' + server.address().port;
});
after(async () => { server.close(); await pool.end(); });

const S = {}; // shared state across ordered tests

test('commission calculation is exact and prioritizes store > category > default', () => {
  assert.equal(resolveCommissionPct({ commission_pct: 5 }, { commission_pct: 8 }, 10), 5);
  assert.equal(resolveCommissionPct({ commission_pct: null }, { commission_pct: 8 }, 10), 8);
  assert.equal(resolveCommissionPct({ commission_pct: null }, { commission_pct: null }, 10), 10);
  const f = computeFinancials({ subtotal: 200, promoDiscount: 20, deliveryFee: 10, commissionPct: 12.5, courierSharePct: 80 });
  assert.deepEqual(f, { subtotal: 200, promoDiscount: 20, deliveryFee: 10, total: 190, commissionAmount: 25, sellerPayout: 175, courierEarning: 8 });
});

test('health check', async () => {
  const r = await call('GET', '/health');
  assert.equal(r.status, 200); assert.equal(r.body.status, 'ok');
});

test('meta exposes demo restaurant only as labelled demo; pharmacy restricted', async () => {
  const stores = await call('GET', '/api/stores');
  assert.ok(stores.body.stores.some((s) => s.is_demo && /ДЕМО/.test(s.name)));
  assert.equal(stores.body.stores.filter((s) => s.category === 'pharmacy').length, 0);
});

test('registration validates input and hashes passwords', async () => {
  assert.equal((await call('POST', '/api/auth/register', { name: 'A', phone: 'abc', password: '1' })).status, 400);
  const r = await call('POST', '/api/auth/register', { name: 'Customer One', phone: '+992901111111', password: 'secret-pass-1' });
  assert.equal(r.status, 201); S.cust = r.body.token;
  assert.equal((await call('POST', '/api/auth/register', { name: 'Dup', phone: '+992901111111', password: 'secret-pass-1' })).status, 409);
  const { rows } = await pool.query("SELECT password_hash FROM users WHERE phone='+992901111111'");
  assert.match(rows[0].password_hash, /^\$2[aby]\$/);
  const l = await call('POST', '/api/auth/login', { phone: '+992901111111', password: 'secret-pass-1' });
  assert.equal(l.status, 200);
  assert.equal((await call('POST', '/api/auth/login', { phone: '+992901111111', password: 'wrong' })).status, 401);
  assert.equal(l.body.user.password_hash, undefined);
});

test('admin login works; role-based access is enforced', async () => {
  assert.equal((await call('POST', '/api/auth/login', { phone: process.env.ADMIN_PHONE, password: process.env.ADMIN_PASSWORD })).status, 401); // admins cannot use the public login
  const a = await call('POST', '/api/admin-auth/login', { phone: process.env.ADMIN_PHONE, password: process.env.ADMIN_PASSWORD });
  assert.equal(a.status, 200); S.admin = a.body.token;
  assert.equal((await call('GET', '/api/admin/stats')).status, 401);
  assert.equal((await call('GET', '/api/admin/stats', null, S.cust)).status, 403);
  assert.equal((await call('GET', '/api/seller/store', null, S.cust)).status, 403);
  assert.equal((await call('GET', '/api/courier/orders', null, S.cust)).status, 403);
  assert.equal((await call('GET', '/api/admin/stats', null, S.admin)).status, 200);
  // cannot self-register as admin
  const r = await call('POST', '/api/auth/register', { name: 'Evil', phone: '+992909999999', password: 'secret-pass-1', role: 'admin' });
  assert.equal(r.status, 400);
});

test('seller registration requires admin approval before managing products', async () => {
  const cats = (await call('GET', '/api/meta')).body.categories;
  S.cat = Object.fromEntries(cats.map((c) => [c.slug, c.id]));
  const r = await call('POST', '/api/auth/register', { name: 'Seller One', phone: '+992902222222', password: 'secret-pass-1', role: 'seller', store: { name: 'Test Electronics', category_id: S.cat.electronics } });
  assert.equal(r.status, 201); assert.equal(r.body.user.status, 'pending'); S.seller = r.body.token;
  assert.equal((await call('GET', '/api/seller/store', null, S.seller)).status, 403);
  const stores = (await call('GET', '/api/admin/stores', null, S.admin)).body.stores;
  S.store = stores.find((s) => s.name === 'Test Electronics');
  assert.equal(S.store.status, 'pending');
  assert.equal((await call('PATCH', '/api/admin/stores/' + S.store.id, { status: 'approved', commission_pct: 5 }, S.admin)).status, 200);
  const sr = await call('GET', '/api/seller/store', null, S.seller);
  assert.equal(sr.status, 200);
});

test('seller creates product, uploads image, cannot touch other stores; pharmacy blocked', async () => {
  const bad = await call('POST', '/api/seller/products', { category_id: S.cat.electronics, name_tg: 'x', name_ru: 'x', price: -5, stock: 1 }, S.seller);
  assert.equal(bad.status, 400);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const up = await fetch(base + '/api/upload', { method: 'POST', headers: { authorization: 'Bearer ' + S.seller, 'content-type': 'image/png' }, body: png });
  assert.equal(up.status, 201); const img = await up.json();
  const get = await fetch(base + img.url); assert.equal(get.headers.get('content-type'), 'image/png');
  const bogus = await fetch(base + '/api/upload', { method: 'POST', headers: { authorization: 'Bearer ' + S.seller }, body: Buffer.from('<script>alert(1)</script>') });
  assert.equal(bogus.status, 415);
  assert.equal((await fetch(base + '/api/upload', { method: 'POST', body: png })).status, 401);

  const p = await call('POST', '/api/seller/products', { category_id: S.cat.electronics, name_tg: 'Телефон', name_ru: 'Телефон', price: 1000, discount_pct: 10, stock: 5, image_id: img.id }, S.seller);
  assert.equal(p.status, 201); S.product = p.body.product;
  assert.equal((await call('POST', '/api/seller/products', { category_id: S.cat.pharmacy, name_tg: 'Дору', name_ru: 'Лекарство', price: 10, stock: 5 }, S.seller)).status, 403);
  const upd = await call('PATCH', '/api/seller/products/' + S.product.id, { stock: 3, price: 900 }, S.seller);
  assert.equal(upd.body.product.stock, 3);
  const list = await call('GET', '/api/products?q=' + encodeURIComponent('Телеф'));
  assert.equal(list.body.products.length, 1); assert.equal(list.body.products[0].final_price, 810);

  // second seller can't edit first seller's product
  await call('POST', '/api/auth/register', { name: 'Seller Two', phone: '+992903333333', password: 'secret-pass-1', role: 'seller', store: { name: 'Other', category_id: S.cat.clothing } });
  const st2 = (await call('GET', '/api/admin/stores', null, S.admin)).body.stores.find((s) => s.name === 'Other');
  await call('PATCH', '/api/admin/stores/' + st2.id, { status: 'approved' }, S.admin);
  const t2 = (await call('POST', '/api/auth/login', { phone: '+992903333333', password: 'secret-pass-1' })).body.token;
  assert.equal((await call('PATCH', '/api/seller/products/' + S.product.id, { price: 1 }, t2)).status, 404);
});

test('checkout with promo, stock, COD; blocks online payments without credentials', async () => {
  const meta = (await call('GET', '/api/meta')).body; S.district = meta.districts[0].id;
  assert.equal((await call('PUT', '/api/cart/' + S.product.id, { qty: 99 }, S.cust)).status, 409);
  assert.equal((await call('PUT', '/api/cart/' + S.product.id, { qty: 2 }, S.cust)).body.subtotal, 1620);
  assert.equal((await call('POST', '/api/checkout', { address: { street: 'ул. Рудаки 1', district_id: S.district }, payment_method: 'alif' }, S.cust)).status, 501);
  await call('POST', '/api/admin/promos', { code: 'welcome10', kind: 'percent', value: 10, min_order: 100 }, S.admin);
  assert.equal((await call('POST', '/api/promo/check', { code: 'WELCOME10' }, S.cust)).body.discount, 162);
  assert.equal((await call('POST', '/api/promo/check', { code: 'NOPE' }, S.cust)).status, 400);
  const r = await call('POST', '/api/checkout', { address: { street: 'ул. Рудаки 1', district_id: S.district }, payment_method: 'cod', promo_code: 'WELCOME10' }, S.cust);
  assert.equal(r.status, 201); const o = r.body.orders[0]; S.order = o;
  // subtotal 1620, promo 162, fee 10 => 1468; store commission override 5% => 81; payout 1539; courier 8
  assert.equal(o.subtotal, 1620); assert.equal(o.total, 1468); assert.equal(o.commission_pct, 5);
  assert.equal(o.commission_amount, 81); assert.equal(o.seller_payout, 1539); assert.equal(o.courier_earning, 8);
  const stock = (await pool.query('SELECT stock FROM products WHERE id=$1', [S.product.id])).rows[0].stock;
  assert.equal(stock, 1);
  assert.equal((await call('GET', '/api/cart', null, S.cust)).body.items.length, 0);
});

test('category commission applies when store has no override', async () => {
  const demo = (await call('GET', '/api/stores')).body.stores.find((s) => s.is_demo);
  const prods = (await call('GET', '/api/products?store=' + demo.id)).body.products;
  const cat = (await call('GET', '/api/admin/categories', null, S.admin)).body.categories.find((c) => c.slug === 'restaurants');
  assert.equal((await call('PATCH', '/api/admin/categories/' + cat.id, { commission_pct: 15 }, S.admin)).status, 200);
  await call('PUT', '/api/cart/' + prods[0].id, { qty: 1 }, S.cust);
  const r = await call('POST', '/api/checkout', { address: { street: 'ул. Рудаки 1' } }, S.cust);
  const o = r.body.orders[0];
  assert.equal(o.commission_pct, 15); assert.equal(o.commission_amount, Math.round(o.subtotal * 15) / 100);
  S.demoOrder = o;
});

test('order flow, courier delivery, cancel restores stock, tracking history, points, reviews', async () => {
  assert.equal((await call('POST', `/api/seller/orders/${S.order.id}/status`, { status: 'preparing' }, S.seller)).status, 409); // skip not allowed
  for (const s of ['accepted', 'preparing', 'ready']) assert.equal((await call('POST', `/api/seller/orders/${S.order.id}/status`, { status: s }, S.seller)).status, 200);
  // courier registers, pending until approved
  const c = await call('POST', '/api/auth/register', { name: 'Courier', phone: '+992904444444', password: 'secret-pass-1', role: 'courier' });
  assert.equal((await call('GET', '/api/courier/available', null, c.body.token)).status, 403);
  await call('PATCH', '/api/admin/users/' + c.body.user.id, { status: 'active' }, S.admin);
  S.courier = c.body.token; S.courierId = c.body.user.id;
  assert.equal((await call('GET', '/api/courier/available', null, S.courier)).body.orders.some((o) => o.id === S.order.id), true);
  assert.equal((await call('POST', `/api/courier/orders/${S.order.id}/claim`, null, S.courier)).status, 200);
  assert.equal((await call('POST', `/api/courier/orders/${S.order.id}/status`, { status: 'delivered' }, S.courier)).status, 409);
  await call('POST', `/api/courier/orders/${S.order.id}/status`, { status: 'on_the_way' }, S.courier);
  assert.equal((await call('POST', `/api/courier/orders/${S.order.id}/status`, { status: 'delivered' }, S.courier)).status, 200);
  const t = await call('GET', '/api/orders/' + S.order.id, null, S.cust);
  assert.equal(t.body.order.status, 'delivered');
  assert.deepEqual(t.body.events.map((e) => e.status), ['pending', 'accepted', 'preparing', 'ready', 'on_the_way', 'delivered']);
  assert.equal(t.body.order.courier_name, 'Courier');
  assert.equal((await call('GET', '/api/auth/me', null, S.cust)).body.user.points, 146); // floor(1468/10)
  assert.equal((await call('POST', `/api/products/${S.product.id}/reviews`, { rating: 5, comment: 'ok' }, S.cust)).status, 201);
  assert.equal((await call('GET', '/api/products/' + S.product.id)).body.product.rating, 5);
  // customer cancels pending demo order -> stock restored
  const before = (await pool.query('SELECT stock FROM products WHERE id=$1', [(await pool.query('SELECT product_id FROM order_items WHERE order_id=$1', [S.demoOrder.id])).rows[0].product_id])).rows[0].stock;
  assert.equal((await call('POST', `/api/orders/${S.demoOrder.id}/cancel`, null, S.cust)).status, 200);
  const after = (await pool.query('SELECT stock FROM products WHERE id=$1', [(await pool.query('SELECT product_id FROM order_items WHERE order_id=$1', [S.demoOrder.id])).rows[0].product_id])).rows[0].stock;
  assert.equal(after, before + 1);
  // other customers cannot view orders
  const o2 = (await call('POST', '/api/auth/register', { name: 'Other C', phone: '+992905555555', password: 'secret-pass-1' })).body.token;
  assert.equal((await call('GET', '/api/orders/' + S.order.id, null, o2)).status, 404);
  assert.equal((await call('POST', `/api/products/${S.product.id}/reviews`, { rating: 1 }, o2)).status, 403);
});

test('reports: seller, courier and administrator financials reconcile', async () => {
  const sr = (await call('GET', '/api/seller/reports', null, S.seller)).body.totals;
  assert.equal(sr.gross, 1620); assert.equal(sr.commission, 81); assert.equal(sr.payout, 1539); assert.equal(sr.unsettled, 1539);
  const cr = (await call('GET', '/api/courier/report', null, S.courier)).body.totals;
  assert.equal(cr.deliveries, 1); assert.equal(cr.earnings, 8); assert.equal(cr.cash_collected, 1468); assert.equal(cr.cash_outstanding, 1468);
  await call('POST', '/api/admin/expenses', { title: 'Hosting', amount: 50 }, S.admin);
  const f = (await call('GET', '/api/admin/reports/financial', null, S.admin)).body;
  // revenue = 81 commission + (10-8) delivery margin = 83; expenses = 50 + 162 promo = 212
  assert.equal(f.revenue, 83); assert.equal(f.expenses, 212); assert.equal(f.profit, -129);
  assert.equal((await call('POST', '/api/admin/settle/courier/' + S.courierId, null, S.admin)).body.settled, 1);
  assert.equal((await call('GET', '/api/courier/report', null, S.courier)).body.totals.cash_outstanding, 0);
  assert.equal((await call('POST', '/api/admin/settle/store/' + S.store.id, null, S.admin)).body.settled, 1);
  assert.equal((await call('GET', '/api/admin/reports/financial', null, S.admin)).body.seller_unsettled, 0);
});

test('pharmacy stays restricted until admin enables it; blocked users are locked out', async () => {
  assert.equal((await call('PUT', '/api/admin/settings', { bogus: '1' }, S.admin)).status, 400);
  assert.equal((await call('PUT', '/api/admin/settings', { default_commission_pct: '150' }, S.admin)).status, 400);
  assert.equal((await call('PUT', '/api/admin/settings', { pharmacy_enabled: 'true' }, S.cust)).status, 403);
  const u = (await call('POST', '/api/auth/register', { name: 'To Block', phone: '+992906666666', password: 'secret-pass-1' })).body;
  await call('PATCH', '/api/admin/users/' + u.user.id, { status: 'blocked' }, S.admin);
  assert.equal((await call('GET', '/api/auth/me', null, u.token)).status, 403);
  assert.equal((await call('POST', '/api/auth/login', { phone: '+992906666666', password: 'secret-pass-1' })).status, 403);
});

// ================= Super admin dashboard =================
const raw = async (path, token) => fetch(base + path, { headers: { authorization: 'Bearer ' + token } });

test('staff admins get role-based permissions; super admin only for audit/backup/settings', async () => {
  const mk = async (role, phone) => {
    assert.equal((await call('POST', '/api/admin/admins', { name: role, phone, password: 'StaffPass-12345', admin_role: role }, S.admin)).status, 201);
    return (await call('POST', '/api/admin-auth/login', { phone, password: 'StaffPass-12345' })).body.token;
  };
  S.fin = await mk('finance', '+992911000001'); S.sup = await mk('support', '+992911000002'); S.ops = await mk('operations', '+992911000003');
  assert.equal((await call('POST', '/api/admin/admins', { name: 'x', phone: '+992911000009', password: 'StaffPass-12345' }, S.fin)).status, 403);
  assert.equal((await call('GET', '/api/admin/reports/financial', null, S.fin)).status, 200);
  assert.equal((await call('GET', '/api/admin/export/orders', null, S.fin)).status, 200);
  assert.equal((await call('PATCH', '/api/admin/users/' + S.courierId, { status: 'blocked' }, S.fin)).status, 403);
  assert.equal((await call('GET', '/api/admin/reports/financial', null, S.sup)).status, 403);
  assert.equal((await call('GET', '/api/admin/support', null, S.sup)).status, 200);
  assert.equal((await call('GET', '/api/admin/support', null, S.ops)).status, 403);
  assert.equal((await call('PATCH', '/api/admin/stores/' + S.store.id, { commission_pct: 1 }, S.ops)).status, 403); // commissions need finance
  assert.equal((await call('PATCH', '/api/admin/stores/' + S.store.id, { verified: true }, S.ops)).status, 200);
  for (const t of [S.fin, S.sup, S.ops]) {
    assert.equal((await call('GET', '/api/admin/audit', null, t)).status, 403);
    assert.equal((await call('GET', '/api/admin/backup', null, t)).status, 403);
    assert.equal((await call('PUT', '/api/admin/settings', { app_name: 'X' }, t)).status, 403);
  }
  assert.equal((await call('GET', '/api/admin/dashboard', null, S.cust)).status, 403);
});

test('admin login: lockout after repeated failures, generic errors, no customer tokens accepted', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/admin-auth/login', { phone: '+992911000002', password: 'nope-nope-nope' })).status, 401);
  assert.equal((await call('POST', '/api/admin-auth/login', { phone: '+992911000002', password: 'StaffPass-12345' })).status, 429);
  assert.equal((await call('POST', '/api/admin-auth/login', { phone: '+992901111111', password: 'secret-pass-1' })).status, 401); // customer cannot use admin login
  assert.equal((await call('POST', '/api/admin-auth/login', { phone: '+992000', password: 'x' })).status, 401);
  await pool.query('UPDATE users SET locked_until=NULL, failed_logins=0'); // unlock for later tests
  S.sup = (await call('POST', '/api/admin-auth/login', { phone: '+992911000002', password: 'StaffPass-12345' })).body.token;
});

test('claim-admin: needs sign-in, password, setup code, matching phone; works once per code', async () => {
  const u = await call('POST', '/api/auth/register', { name: 'Owner', phone: '+992912345678', password: 'owner-pass-123' });
  const t = u.body.token;
  assert.equal((await call('POST', '/api/admin-auth/claim', { password: 'owner-pass-123', code: process.env.ADMIN_SETUP_CODE })).status, 401);
  assert.equal((await call('POST', '/api/admin-auth/claim', { password: 'owner-pass-123', code: 'wrong-code-wrong-code' }, t)).status, 403);
  assert.equal((await call('POST', '/api/admin-auth/claim', { password: 'bad-password', code: process.env.ADMIN_SETUP_CODE }, t)).status, 403);
  assert.equal((await call('POST', '/api/admin-auth/claim', { password: 'owner-pass-123', code: process.env.ADMIN_SETUP_CODE }, t)).status, 403); // ADMIN_PHONE belongs to another account
  assert.equal((await pool.query("SELECT role FROM users WHERE phone='+992912345678'")).rows[0].role, 'customer');
  process.env.ADMIN_PHONE = '+992912345678';
  assert.equal((await call('POST', '/api/admin-auth/claim', { password: 'owner-pass-123', code: process.env.ADMIN_SETUP_CODE }, t)).status, 200);
  const l = await call('POST', '/api/admin-auth/login', { phone: '+992912345678', password: 'owner-pass-123' });
  assert.equal(l.status, 200); assert.equal(l.body.user.admin_role, 'super_admin'); assert.deepEqual(l.body.user.areas, ['*']);
  // code is single-use
  const u2 = await call('POST', '/api/auth/register', { name: 'Second', phone: '+992912345679', password: 'owner-pass-123' });
  process.env.ADMIN_PHONE = '+992912345679';
  assert.equal((await call('POST', '/api/admin-auth/claim', { password: 'owner-pass-123', code: process.env.ADMIN_SETUP_CODE }, u2.body.token)).status, 409);
  const orig = process.env.ADMIN_SETUP_CODE; delete process.env.ADMIN_SETUP_CODE;
  assert.equal((await call('POST', '/api/admin-auth/claim', { password: 'owner-pass-123', code: orig }, u2.body.token)).status, 404); // feature off without code
  process.env.ADMIN_SETUP_CODE = orig;
});

test('dashboard, customers/sellers detail, verification, couriers', async () => {
  const d = (await call('GET', '/api/admin/dashboard?days=7', null, S.admin)).body;
  assert.equal(d.all.orders, 1); assert.equal(d.all.commission, 81); assert.equal(d.series.length, 7);
  assert.equal(d.status.delivered, 1); assert.equal(d.status.cancelled, 1);
  assert.equal(d.all.profit, 83 - 50 - 162 + 0); // commission 81 + delivery margin 2 - expenses 50 - promo 162
  const users = (await call('GET', '/api/admin/users?q=Customer', null, S.admin)).body.users;
  assert.ok(users.length >= 1 && users.every((u) => /Customer/i.test(u.name)));
  const det = (await call('GET', '/api/admin/users/' + users[0].id + '/detail', null, S.admin)).body;
  assert.equal(det.orders.n, 2);
  const st = (await call('GET', '/api/admin/stores', null, S.admin)).body.stores.find((x) => x.id === S.store.id);
  assert.equal(st.verified, true);
  const cs = (await call('GET', '/api/admin/couriers', null, S.admin)).body.couriers;
  assert.equal(cs[0].deliveries, 1); assert.equal(cs[0].earnings, 8);
});

test('admin product management with photo upload, price, stock, category; pharmacy still locked', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const up = await fetch(base + '/api/upload', { method: 'POST', headers: { authorization: 'Bearer ' + S.admin, 'content-type': 'image/png' }, body: png });
  assert.equal(up.status, 201); const img = (await up.json()).id;
  const c = await call('POST', '/api/admin/products', { store_id: S.store.id, category_id: S.cat.electronics, name_tg: 'Наушники', name_ru: 'Наушники', price: 150, discount_pct: 20, stock: 7, image_id: img }, S.admin);
  assert.equal(c.status, 201);
  const e = await call('PATCH', `/api/admin/products/${c.body.product.id}/full`, { price: 200, stock: 4 }, S.admin);
  assert.equal(e.body.product.price, 200); assert.equal(e.body.product.stock, 4); assert.equal(e.body.product.discount_pct, 20); assert.equal(e.body.product.image_id, img);
  assert.equal((await call('POST', '/api/admin/products', { store_id: S.store.id, category_id: S.cat.pharmacy, name_tg: 'x', name_ru: 'x', price: 1, stock: 1 }, S.admin)).status, 403);
  assert.equal((await call('POST', '/api/admin/products', { store_id: S.store.id, category_id: S.cat.electronics, name_tg: 'x', name_ru: 'x', price: -1, stock: 1 }, S.admin)).status, 400);
  assert.equal((await call('GET', '/api/admin/products/full?q=Науш', null, S.admin)).body.products.length, 1);
  assert.equal((await call('GET', '/api/products?q=Науш')).body.products[0].final_price, 160);
});

test('payment records, seller balances and settlement records', async () => {
  const pays = (await call('GET', '/api/admin/payments', null, S.admin)).body;
  assert.ok(pays.payments.every((p) => p.provider === 'cod'));
  const by = Object.fromEntries(pays.summary.map((x) => [x.status, x]));
  assert.equal(by.remitted.amount, 1468); assert.equal(by.void.n, 1);
  const bal = (await call('GET', '/api/admin/balances', null, S.admin)).body.stores.find((x) => x.id === S.store.id);
  assert.equal(bal.earned, 1539); assert.equal(bal.paid, 1539); assert.equal(bal.balance, 0);
  const set = (await call('GET', '/api/admin/settlements', null, S.admin)).body.settlements;
  assert.deepEqual(set.map((x) => x.kind).sort(), ['courier_cash', 'seller_payout']);
  assert.equal(set.find((x) => x.kind === 'seller_payout').amount, 1539);
  assert.equal(set.find((x) => x.kind === 'courier_cash').amount, 1468);
});

test('promotions: banners, promo edit, loyalty adjustments, notifications broadcast', async () => {
  assert.equal((await call('POST', '/api/admin/banners', { title_tg: 'Тахфиф', title_ru: 'Скидки' }, S.admin)).status, 201);
  assert.equal((await call('GET', '/api/meta')).body.banners.length, 1);
  const cust = (await call('GET', '/api/auth/me', null, S.cust)).body.user;
  const before = cust.points;
  assert.equal((await call('POST', '/api/admin/loyalty/' + cust.id, { delta: 50, reason: 'bonus' }, S.sup)).body.points, before + 50);
  assert.equal((await call('POST', '/api/admin/loyalty/' + cust.id, { delta: -100000 }, S.sup)).status, 400);
  assert.equal((await call('POST', '/api/admin/loyalty/' + cust.id, { delta: 5 }, S.fin)).status, 403);
  const n = await call('POST', '/api/admin/notifications', { audience: 'customers', title: 'Акция', body: 'Скидка 10%' }, S.sup);
  assert.equal(n.status, 201); assert.ok(n.body.sent >= 3);
  assert.ok((await call('GET', '/api/notifications', null, S.cust)).body.notifications.some((x) => x.title === 'Акция'));
});

test('customer support tickets: customer opens, staff replies, privacy enforced', async () => {
  const t = await call('POST', '/api/support', { subject: 'Где мой заказ?', body: 'Прошу помочь', order_id: S.order.id }, S.cust);
  assert.equal(t.status, 201); const id = t.body.ticket.id;
  const other = (await call('POST', '/api/auth/login', { phone: '+992905555555', password: 'secret-pass-1' })).body.token;
  assert.equal((await call('GET', '/api/support/' + id, null, other)).status, 404);
  assert.equal((await call('GET', '/api/admin/support', null, S.sup)).body.tickets[0].id, id);
  assert.equal((await call('POST', `/api/admin/support/${id}/reply`, { body: 'Заказ доставлен' }, S.sup)).status, 201);
  const m = (await call('GET', '/api/support/' + id, null, S.cust)).body.messages;
  assert.deepEqual(m.map((x) => x.from_staff), [false, true]);
  assert.equal((await call('POST', `/api/admin/support/${id}/status`, { status: 'closed' }, S.sup)).status, 200);
  assert.equal((await call('POST', '/api/support', { subject: 'abc', body: 'x', order_id: 999999 }, S.cust)).status, 400);
});

test('Excel export is a valid xlsx; formula injection neutralized', async () => {
  await pool.query("UPDATE stores SET name='=cmd|evil' WHERE id=$1", [S.store.id]);
  for (const type of ['orders', 'sellers', 'payments', 'settlements', 'products', 'daily']) {
    const r = await raw('/api/admin/export/' + type, S.admin);
    assert.equal(r.status, 200, type);
    assert.match(r.headers.get('content-type'), /spreadsheetml/);
    const buf = Buffer.from(await r.arrayBuffer()); assert.equal(buf.slice(0, 2).toString(), 'PK');
    if (type === 'sellers') { const ExcelJS = (await import('exceljs')).default; const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf); const vals = []; wb.worksheets[0].eachRow((row) => row.eachCell((c) => vals.push(c.value))); assert.ok(vals.includes("'=cmd|evil")); assert.ok(!vals.includes('=cmd|evil')); }
  }
  assert.equal((await raw('/api/admin/export/nope', S.admin)).status, 404);
  await pool.query("UPDATE stores SET name='Test Electronics' WHERE id=$1", [S.store.id]);
});

test('audit log records admin actions and logins without secrets; backup is restorable gzip', async () => {
  const logs = (await call('GET', '/api/admin/audit', null, S.admin)).body.logs;
  const actions = logs.map((l) => l.action);
  assert.ok(actions.includes('admin_login')); assert.ok(actions.includes('admin_login_failed')); assert.ok(actions.includes('admin_claimed'));
  assert.ok(actions.some((a) => a.startsWith('POST /admins')));
  assert.ok(actions.some((a) => a.startsWith('PATCH /stores')));
  const created = logs.find((l) => l.action === 'POST /admins');
  assert.equal(created.meta.password, '[redacted]');
  assert.ok(!JSON.stringify(logs).includes('StaffPass-12345'));
  const r = await raw('/api/admin/backup', S.admin);
  assert.equal(r.status, 200);
  const text = zlib.gunzipSync(Buffer.from(await r.arrayBuffer())).toString().trim().split('\n').map((l) => JSON.parse(l));
  const tables = Object.fromEntries(text.map((x) => [x.table, x.rows]));
  assert.ok(tables.users.length >= 8); assert.ok(tables.orders.length === 2); assert.ok(tables.images[0].data.startsWith('\\x'));
  assert.ok((await call('GET', '/api/admin/audit?action=backup', null, S.admin)).body.logs.length >= 1);
});

test('admin login tolerates phone formatting; seed re-syncs a changed ADMIN_PASSWORD and clears lockout', async () => {
  const ph = '+992900000099'; process.env.ADMIN_PHONE = ph; process.env.ADMIN_PASSWORD = 'AdminPass-12345';
  const fmt = await call('POST', '/api/admin-auth/login', { phone: ph.slice(1).replace(/(\d{3})(\d{3})/, '$1 $2 '), password: process.env.ADMIN_PASSWORD });
  assert.equal(fmt.status, 200);
  await pool.query("UPDATE users SET locked_until=now()+interval '10 min' WHERE phone=$1", [ph]);
  assert.equal((await call('POST', '/api/admin-auth/login', { phone: ph, password: process.env.ADMIN_PASSWORD })).status, 429);
  const old = process.env.ADMIN_PASSWORD; process.env.ADMIN_PASSWORD = 'Rotated-Pass-98765';
  await seed();
  assert.equal((await call('POST', '/api/admin-auth/login', { phone: ph, password: old })).status, 401);
  const ok = await call('POST', '/api/admin-auth/login', { phone: ph, password: process.env.ADMIN_PASSWORD });
  assert.equal(ok.status, 200);
  assert.equal((await call('GET', '/api/admin/dashboard', null, ok.body.token)).status, 200);
  assert.equal(JSON.stringify(ok.body).includes('password_hash'), false);
});
