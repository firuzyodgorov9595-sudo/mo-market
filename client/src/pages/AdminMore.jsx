import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { get, post, patch, put, uploadImage, download } from '../api.js';
import { useApp } from '../ctx.jsx';
import { money } from '../i18n.js';
import { useLoad, Tabs, Stat, Table } from './ui.jsx';

const useAct = () => { const { flash } = useApp(); return async (fn, after) => { try { await fn(); after && after(); } catch (e) { flash(e.message); } }; };
export const AREAS = { operations: ['dashboard', 'users_read', 'users', 'stores', 'products', 'orders', 'orders_read', 'geo', 'marketing', 'couriers'], finance: ['dashboard', 'users_read', 'orders_read', 'finance', 'commissions'], support: ['dashboard', 'users_read', 'orders_read', 'support', 'notifications', 'loyalty'] };
export const canDo = (u, area) => u?.admin_role === 'super_admin' || (AREAS[u?.admin_role] || []).includes(area);

// ---------- secure sign-in & ownership claim ----------
export function AdminLogin() {
  const { t, login } = useApp(); const nav = useNavigate();
  const [f, setF] = useState({ phone: '+992', password: '' }); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault(); setErr(''); setBusy(true);
    try { const r = await post('/admin-auth/login', f); login(r.token, r.user); nav('/admin', { replace: true }); } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  }
  return <form className="card auth" onSubmit={submit}><h1>🔐 {t('secure_login')}</h1><p className="muted small">MO MARKET · Super Admin</p>
    <label>{t('phone')}<input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} inputMode="tel" required autoComplete="username" /></label>
    <label>{t('password')}<input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required autoComplete="current-password" /></label>
    {err && <p className="err">{t('error')}: {err}</p>}<button className="btn" disabled={busy}>{t('login')}</button></form>;
}
export function AdminClaim() {
  const { t, user, setUser, flash } = useApp(); const nav = useNavigate();
  const [f, setF] = useState({ password: '', code: '' }); const [err, setErr] = useState('');
  if (!user) return <div className="card auth"><h1>🔑 {t('claim_title')}</h1><p>{t('required_login')}: <a href="/login">{t('login')}</a></p></div>;
  async function submit(e) {
    e.preventDefault(); setErr('');
    try { await post('/admin-auth/claim', f); flash(t('ok')); setUser(null); localStorage.removeItem('mo_token'); nav('/admin/login'); } catch (ex) { setErr(ex.message); }
  }
  return <form className="card auth" onSubmit={submit}><h1>🔑 {t('claim_title')}</h1><p className="muted small">{user.name} · {user.phone}</p>
    <label>{t('current_password')}<input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required autoComplete="current-password" /></label>
    <label>{t('setup_code')}<input type="password" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} required autoComplete="off" /></label>
    {err && <p className="err">{t('error')}: {err}</p>}<button className="btn">{t('approve')}</button></form>;
}

// ---------- dashboard ----------
export function Dashboard() {
  const { t } = useApp(); const [d] = useLoad('/admin/dashboard?days=14');
  if (!d?.today) return <div className="center">…</div>;
  const max = Math.max(1, ...d.series.map((s) => s.gmv));
  const block = (label, x) => <div className="card stack"><b>{label}</b><div className="stats"><Stat label={t('orders')} value={x.orders} /><Stat label={t('sales')} value={money(x.gmv)} /><Stat label={t('commission')} value={money(x.commission)} /><Stat label={t('profit')} value={money(x.profit)} /></div></div>;
  return <div className="stack">
    <div className="stats"><Stat label={t('users')} value={d.counts.customers} /><Stat label={t('stores')} value={`${d.counts.stores} (+${d.counts.pending_stores})`} /><Stat label={t('couriers')} value={`${d.counts.couriers} (+${d.counts.pending_couriers})`} /><Stat label={t('open_tickets')} value={d.counts.open_tickets} /></div>
    {block(t('today'), d.today)}{block(t('month'), d.month)}
    <div className="card stack"><b>{t('all_time')}</b><div className="stats"><Stat label={t('orders')} value={d.all.orders} /><Stat label={t('sales')} value={money(d.all.gmv)} /><Stat label={t('commission')} value={money(d.all.commission)} /><Stat label={t('ads')} value={money(d.all.ad_revenue)} /><Stat label={t('expenses')} value={money(d.all.expenses + d.all.promo_cost)} /><Stat label={t('profit')} value={money(d.all.profit)} /></div></div>
    <div className="card"><b>{t('orders')}</b><div className="pills">{Object.entries(d.status).map(([k, v]) => <span key={k} className={'pill ' + k}>{t(k)}: {v}</span>)}</div>{d.counts.low_stock > 0 && <p className="warn">⚠ {t('low_stock')}: {d.counts.low_stock}</p>}</div>
    <div className="card"><b>{t('sales')} (14)</b><div className="bars">{d.series.map((s) => <div key={s.day} className="bar" title={`${s.day}: ${money(s.gmv)} / ${s.orders}`}><i style={{ height: Math.max(3, (s.gmv / max) * 100) + '%' }} /><span>{s.day.slice(8)}</span></div>)}</div></div>
  </div>;
}

// ---------- products (full) ----------
const emptyP = { store_id: '', category_id: '', name_tg: '', name_ru: '', desc_tg: '', desc_ru: '', price: '', discount_pct: 0, stock: 0, image_id: null, active: true };
export function ProductsFull() {
  const { t, nm, meta } = useApp(); const act = useAct(); const [q, setQ] = useState('');
  const [d, r] = useLoad('/admin/products/full' + (q ? '?q=' + encodeURIComponent(q) : '')); const [st] = useLoad('/admin/stores');
  const [f, setF] = useState(null); const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function save(e) {
    e.preventDefault(); setErr('');
    const b = { store_id: Number(f.store_id), category_id: Number(f.category_id), name_tg: f.name_tg, name_ru: f.name_ru, desc_tg: f.desc_tg || null, desc_ru: f.desc_ru || null, price: Number(f.price), discount_pct: Number(f.discount_pct), stock: Number(f.stock), image_id: f.image_id || null, active: !!f.active };
    try { f.id ? await patch(`/admin/products/${f.id}/full`, b) : await post('/admin/products', b); setF(null); r(); } catch (ex) { setErr(ex.message); }
  }
  return <div className="stack">
    <div className="two"><input placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} /><button className="btn sm" onClick={() => setF({ ...emptyP, store_id: st?.stores?.[0]?.id || '', category_id: meta?.categories?.[0]?.id || '' })}>+ {t('new_product')}</button></div>
    {f && <form className="card stack" onSubmit={save}>
      <label>{t('store')}<select value={f.store_id} onChange={set('store_id')}>{st?.stores?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label>{t('category')}<select value={f.category_id} onChange={set('category_id')}>{meta?.categories.map((c) => <option key={c.id} value={c.id}>{c.icon} {nm(c)}{c.restricted ? ' 🔒' : ''}</option>)}</select></label>
      <label>{t('name_tg')}<input value={f.name_tg} onChange={set('name_tg')} required /></label><label>{t('name_ru')}<input value={f.name_ru} onChange={set('name_ru')} required /></label>
      <div className="two"><label>{t('price')} TJS<input type="number" step="0.01" min="0" value={f.price} onChange={set('price')} required /></label><label>{t('discount')} %<input type="number" min="0" max="90" value={f.discount_pct} onChange={set('discount_pct')} /></label><label>{t('stock')}<input type="number" min="0" value={f.stock} onChange={set('stock')} required /></label></div>
      <label>{t('photo')}<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => e.target.files[0] && act(async () => setF({ ...f, image_id: (await uploadImage(e.target.files[0])).id }))} /></label>
      {f.image_id && <img className="thumb" src={`/api/images/${f.image_id}`} alt="" />}
      <textarea placeholder="Description (RU)" value={f.desc_ru || ''} onChange={set('desc_ru')} /><label className="chk"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> active</label>
      {err && <p className="err">{err}</p>}<div className="two"><button className="btn">{t('save')}</button><button type="button" className="btn ghost" onClick={() => setF(null)}>✕</button></div></form>}
    {d?.products?.map((p) => <div key={p.id} className="card line">{p.image_id ? <img className="thumb" src={`/api/images/${p.image_id}`} alt="" /> : <span className="thumb ph">🛍️</span>}
      <div className="grow"><b>{nm(p)}</b><div className="muted small">{p.store_name} · {p.category} · {money(p.price)}{p.discount_pct > 0 && ` (-${p.discount_pct}%)`} · {t('stock')} {p.stock}{!p.active && ' · off'}</div></div>
      <button className="btn sm ghost" onClick={() => setF({ ...p })}>✎</button></div>)}
  </div>;
}

// ---------- couriers ----------
export function Couriers() {
  const { t } = useApp(); const act = useAct(); const [d, r] = useLoad('/admin/couriers');
  return <Table cols={[[t('name'), (c) => c.name], [t('phone'), (c) => c.phone], ['Transport', (c) => c.vehicle || '—'], [t('status'), (c) => c.status], [t('active_deliveries'), (c) => c.active], ['#', (c) => c.deliveries], [t('earnings'), (c) => money(c.earnings)], [t('cash_due'), (c) => money(c.cash_outstanding)],
    ['', (c) => <span className="two">{c.status !== 'active' ? <button className="btn sm" onClick={() => act(() => patch('/admin/users/' + c.id, { status: 'active' }), r)}>{t('approve')}</button> : <button className="btn sm ghost" onClick={() => act(() => patch('/admin/users/' + c.id, { status: 'blocked' }), r)}>{t('block')}</button>}
      {c.cash_outstanding > 0 && <button className="btn sm ghost" onClick={() => act(() => post('/admin/settle/courier/' + c.id), r)}>{t('settle')}</button>}</span>]]} rows={d?.couriers || []} />;
}

// ---------- payments / balances / settlements ----------
export function Payments() {
  const { t } = useApp(); const act = useAct(); const [tab, setTab] = useState('payments');
  const [p] = useLoad('/admin/payments', [tab]); const [b, rb] = useLoad('/admin/balances', [tab]); const [s] = useLoad('/admin/settlements', [tab]);
  const dl = (type) => act(() => download('/admin/export/' + type, `mo-market-${type}.xlsx`));
  return <div className="stack"><Tabs cur={tab} set={setTab} tabs={[['payments', t('payments')], ['balances', t('balances')], ['settlements', t('settlements')]]} />
    <div className="two"><button className="btn sm ghost" onClick={() => dl(tab === 'balances' ? 'sellers' : tab)}>⬇ {t('export_xlsx')}</button></div>
    {tab === 'payments' && p?.summary && <><div className="stats">{p.summary.map((x) => <Stat key={x.status} label={x.status + ' (' + x.n + ')'} value={money(x.amount)} />)}</div>
      <Table cols={[['#', (x) => x.id], [t('order'), (x) => x.order_id], [t('store'), (x) => x.store_name], [t('provider'), (x) => x.provider], [t('status'), (x) => x.status], [t('amount'), (x) => money(x.amount)], [t('date'), (x) => new Date(x.created_at).toLocaleDateString()]]} rows={p.payments} /></>}
    {tab === 'balances' && <Table cols={[[t('store'), (x) => x.name], [t('orders'), (x) => x.orders], [t('earned'), (x) => money(x.earned)], [t('paid'), (x) => money(x.paid)], [t('balance'), (x) => <b>{money(x.balance)}</b>], ['', (x) => x.balance > 0 && <button className="btn sm" onClick={() => act(() => post('/admin/settle/store/' + x.id), rb)}>{t('settle')}</button>]]} rows={b?.stores || []} />}
    {tab === 'settlements' && <Table cols={[['#', (x) => x.id], ['type', (x) => x.kind], [t('store'), (x) => x.store_name || x.courier_name], [t('amount'), (x) => money(x.amount)], [t('orders'), (x) => x.orders_count], [t('by'), (x) => x.by_name], [t('date'), (x) => new Date(x.created_at).toLocaleString()]]} rows={s?.settlements || []} />}
  </div>;
}

// ---------- notifications ----------
export function Notify() {
  const { t, flash } = useApp(); const [f, setF] = useState({ audience: 'all', title: '', body: '', user_id: '' });
  return <form className="card stack" onSubmit={async (e) => { e.preventDefault(); try { const r = await post('/admin/notifications', { audience: f.audience, title: f.title, body: f.body || undefined, user_id: f.audience === 'user' ? Number(f.user_id) : undefined }); flash(`${t('sent')}: ${r.sent}`); setF({ ...f, title: '', body: '' }); } catch (ex) { flash(ex.message); } }}>
    <label>{t('audience')}<select value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value })}>{['all', 'customers', 'sellers', 'couriers', 'user'].map((a) => <option key={a}>{a}</option>)}</select></label>
    {f.audience === 'user' && <input type="number" placeholder="user id" value={f.user_id} onChange={(e) => setF({ ...f, user_id: e.target.value })} required />}
    <input placeholder={t('title')} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required maxLength={120} /><textarea placeholder={t('body')} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} maxLength={500} /><button className="btn">{t('send')}</button></form>;
}

// ---------- support ----------
export function SupportAdmin() {
  const { t } = useApp(); const act = useAct(); const [d, r] = useLoad('/admin/support'); const [open, setOpen] = useState(null); const [m, setM] = useState(null); const [txt, setTxt] = useState('');
  const load = (id) => get('/admin/support/' + id).then(setM);
  useEffect(() => { if (open) load(open); }, [open]);
  return <div className="stack">{d?.tickets?.length === 0 && <div className="center muted">{t('empty')}</div>}
    {d?.tickets?.map((k) => <div key={k.id} className="card stack"><div className="line" onClick={() => setOpen(open === k.id ? null : k.id)} style={{ cursor: 'pointer' }}><b className="grow">#{k.id} {k.subject}</b><span className={'pill ' + (k.status === 'open' ? 'pending' : 'delivered')}>{k.status}</span></div><div className="muted small">{k.user_name} · {k.user_phone} · {k.messages} msg</div>
      {open === k.id && m && <>{m.messages.map((x) => <div key={x.id} className={'msg' + (x.from_staff ? ' staff' : '')}>{x.body}</div>)}
        <div className="two"><input value={txt} onChange={(e) => setTxt(e.target.value)} placeholder={t('reply')} /><button className="btn sm" onClick={() => txt && act(() => post(`/admin/support/${k.id}/reply`, { body: txt }), () => { setTxt(''); load(k.id); r(); })}>{t('send')}</button></div>
        <button className="btn sm ghost" onClick={() => act(() => post(`/admin/support/${k.id}/status`, { status: k.status === 'open' ? 'closed' : 'open' }), r)}>{k.status === 'open' ? t('close') : t('reopen')}</button></>}</div>)}</div>;
}

// ---------- audit ----------
export function Audit() {
  const { t } = useApp(); const [q, setQ] = useState(''); const [d] = useLoad('/admin/audit' + (q ? '?action=' + encodeURIComponent(q) : ''));
  return <div className="stack"><input placeholder="filter: login, PATCH, backup…" value={q} onChange={(e) => setQ(e.target.value)} />
    <Table cols={[[t('date'), (l) => new Date(l.at).toLocaleString()], [t('by'), (l) => l.actor_name || '—'], ['action', (l) => l.action], ['id', (l) => l.entity_id || ''], ['ip', (l) => l.ip], ['meta', (l) => l.meta ? JSON.stringify(l.meta).slice(0, 80) : '']]} rows={d?.logs || []} /></div>;
}

// ---------- system: backup + staff ----------
export function System() {
  const { t, flash } = useApp(); const act = useAct(); const [a, r] = useLoad('/admin/admins'); const [f, setF] = useState({ name: '', phone: '+992', password: '', admin_role: 'support' });
  return <div className="stack"><div className="card stack"><h3>💾 {t('backup')}</h3><button className="btn" onClick={() => act(() => download('/admin/backup', 'mo-market-backup.jsonl.gz'))}>⬇ {t('backup_dl')}</button><p className="muted small">{t('restore_hint')}</p></div>
    <div className="card stack"><h3>{t('staff')}</h3>{a?.admins?.map((x) => <div key={x.id} className="line"><span className="grow">{x.name} · {x.phone}</span><span className="pill">{x.admin_role}</span></div>)}
      <form className="stack" onSubmit={(e) => { e.preventDefault(); act(() => post('/admin/admins', f), () => { setF({ name: '', phone: '+992', password: '', admin_role: 'support' }); r(); flash(t('save_ok')); }); }}>
        <input placeholder={t('name')} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /><input placeholder={t('phone')} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} required />
        <input type="password" placeholder={t('password') + ' (min 10)'} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required minLength={10} autoComplete="new-password" />
        <select value={f.admin_role} onChange={(e) => setF({ ...f, admin_role: e.target.value })}>{['support', 'operations', 'finance', 'super_admin'].map((x) => <option key={x}>{x}</option>)}</select><button className="btn sm">{t('create')}</button></form></div></div>;
}

// ---------- customers/sellers with detail & loyalty ----------
export function People({ kind }) {
  const { t, flash } = useApp(); const act = useAct(); const [q, setQ] = useState(''); const [open, setOpen] = useState(null); const [det, setDet] = useState(null); const [adj, setAdj] = useState({ delta: '', reason: '' });
  const role = kind === 'customers' ? 'customer' : 'seller';
  const [d, r] = useLoad(`/admin/users?role=${role}` + (q ? '&q=' + encodeURIComponent(q) : ''));
  const { user } = useApp();
  const load = (id) => get(`/admin/users/${id}/detail`).then(setDet);
  useEffect(() => { if (open) load(open); }, [open]);
  return <div className="stack"><input placeholder={t('search_users')} value={q} onChange={(e) => setQ(e.target.value)} />
    {d?.users?.map((u) => <div key={u.id} className="card stack"><div className="line" style={{ cursor: 'pointer' }} onClick={() => setOpen(open === u.id ? null : u.id)}><div className="grow"><b>{u.name}</b><div className="muted small">{u.phone} · {new Date(u.created_at).toLocaleDateString()}</div></div><span className={'pill ' + (u.status === 'active' ? 'delivered' : 'pending')}>{u.status}</span></div>
      {open === u.id && det && <div className="stack"><div className="small">{t('orders')}: {det.orders.n} · {money(det.orders.spent)} · 🎁 {det.user.points}{det.store && ` · 🏪 ${det.store.name} (${det.store.status}${det.store.verified ? ', ✓' : ''})`}</div>
        <div className="two">{u.status !== 'active' ? <button className="btn sm" onClick={() => act(() => patch('/admin/users/' + u.id, { status: 'active' }), () => { r(); load(u.id); })}>{u.status === 'pending' ? t('approve') : t('unblock')}</button> : <button className="btn sm ghost" onClick={() => act(() => patch('/admin/users/' + u.id, { status: 'blocked' }), () => { r(); load(u.id); })}>{t('block')}</button>}</div>
        {role === 'customer' && <div className="two"><input type="number" placeholder="±" value={adj.delta} onChange={(e) => setAdj({ ...adj, delta: e.target.value })} /><input placeholder={t('reason')} value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} /><button className="btn sm ghost" onClick={() => act(() => post('/admin/loyalty/' + u.id, { delta: Number(adj.delta), reason: adj.reason || undefined }), () => { setAdj({ delta: '', reason: '' }); load(u.id); flash(t('save_ok')); })}>{t('adjust')}</button></div>}</div>}</div>)}</div>;
}
