import React, { useState, useEffect } from 'react';
import { post, patch, put, del, uploadImage, download } from '../api.js';
import { useApp } from '../ctx.jsx';
import { money } from '../i18n.js';
import { useLoad, Tabs, Stat, Table } from './ui.jsx';
import { Dashboard, ProductsFull, Couriers, Payments, Notify, SupportAdmin, Audit, System, People, canDo } from './AdminMore.jsx';

const useAct = () => { const { flash } = useApp(); return async (fn, after) => { try { await fn(); after && after(); } catch (e) { flash(e.message); } }; };
const numOrNull = (v) => (v === '' || v == null ? null : Number(v));

function Finance() {
  const { t } = useApp(); const act = useAct();
  const [s] = useLoad('/admin/stats'); const [f, rf] = useLoad('/admin/reports/financial'); const [ex, rex] = useLoad('/admin/expenses');
  const [sr] = useLoad('/admin/reports/stores'); const [cr, rcr] = useLoad('/admin/reports/couriers');
  const [e, setE] = useState({ title: '', amount: '' });
  if (!s || !f) return <div className="center">…</div>;
  return <div className="stack">
    <div className="stats"><Stat label={t('users')} value={s.customers} /><Stat label={t('stores')} value={`${s.stores} (+${s.pending_stores})`} /><Stat label={t('orders')} value={s.orders} /><Stat label={t('courier')} value={`+${s.pending_couriers}`} /></div>
    <div className="stats"><Stat label="GMV" value={money(f.gmv)} /><Stat label={t('commission')} value={money(f.commission)} /><Stat label={t('delivery') + ' (net)'} value={money(f.delivery_margin)} /><Stat label={t('ads')} value={money(f.ad_total)} />
      <Stat label={t('revenue')} value={money(f.revenue)} /><Stat label={t('expenses')} value={money(f.expenses)} /><Stat label={t('profit')} value={money(f.profit)} /><Stat label={t('outstanding') + ' 💵'} value={money(f.cash_outstanding)} /></div>
    <div className="two">{['orders', 'daily'].map((x) => <button key={x} className="btn sm ghost" onClick={() => act(() => download('/admin/export/' + x, `mo-market-${x}.xlsx`))}>⬇ {t('export_xlsx')}: {x}</button>)}</div>
    <p className="muted small">{t('expenses')} = {money(f.other_expenses)} + {t('promo')} {money(f.promo_cost)}</p>
    <form className="card two" onSubmit={(ev) => { ev.preventDefault(); act(() => post('/admin/expenses', { title: e.title, amount: Number(e.amount) }), () => { setE({ title: '', amount: '' }); rf(); rex(); }); }}>
      <input placeholder={t('title')} value={e.title} onChange={(x) => setE({ ...e, title: x.target.value })} required /><input type="number" step="0.01" placeholder={t('amount')} value={e.amount} onChange={(x) => setE({ ...e, amount: x.target.value })} required /><button className="btn sm">{t('add')}</button></form>
    <Table cols={[[t('stores'), (r) => r.name], [t('orders'), (r) => r.orders], [t('gross'), (r) => money(r.gross)], [t('commission'), (r) => money(r.commission)], [t('unsettled'), (r) => money(r.unsettled)], ['', (r) => <button className="btn sm ghost" onClick={() => act(() => post('/admin/settle/store/' + r.id))}>{t('settle')}</button>]]} rows={sr?.stores || []} />
    <Table cols={[[t('courier'), (r) => r.name], ['#', (r) => r.deliveries], [t('earnings'), (r) => money(r.earnings)], [t('outstanding'), (r) => money(r.cash_outstanding)], ['', (r) => <button className="btn sm ghost" onClick={() => act(() => post('/admin/settle/courier/' + r.id), rcr)}>{t('settle')}</button>]]} rows={cr?.couriers || []} />
  </div>;
}

function Users() {
  const { t } = useApp(); const act = useAct(); const [role, setRole] = useState(''); const [d, r] = useLoad('/admin/users' + (role ? '?role=' + role : ''));
  return <div className="stack"><div className="seg wide">{['', 'customer', 'seller', 'courier', 'admin'].map((x) => <button key={x} className={role === x ? 'on' : ''} onClick={() => setRole(x)}>{x || t('all')}</button>)}</div>
    <Table cols={[[t('name'), (u) => u.name], [t('phone'), (u) => u.phone], ['role', (u) => u.role], [t('status'), (u) => u.status],
      ['', (u) => u.role === 'admin' ? null : u.status === 'blocked' || u.status === 'pending' ? <button className="btn sm" onClick={() => act(() => patch('/admin/users/' + u.id, { status: 'active' }), r)}>{u.status === 'pending' ? t('approve') : t('unblock')}</button> : <button className="btn sm ghost" onClick={() => act(() => patch('/admin/users/' + u.id, { status: 'blocked' }), r)}>{t('block')}</button>]]} rows={d?.users || []} /></div>;
}

function Stores() {
  const { t } = useApp(); const act = useAct(); const [d, r] = useLoad('/admin/stores');
  const [ed, setEd] = useState({});
  const upd = (s, body) => act(() => patch('/admin/stores/' + s.id, body), r);
  return <div className="stack">{d?.stores?.map((s) => <div key={s.id} className="card stack">
    <div className="line"><b className="grow">{s.name} {s.is_demo && <span className="pill pending">{t('demo')}</span>}</b><span className={'pill ' + (s.status === 'approved' ? 'delivered' : 'pending')}>{s.status}</span></div>
    <div className="muted small">{s.owner_name} · {s.owner_phone} · {s.category}</div>
    <div className="two"><button className={'btn sm' + (s.verified ? '' : ' ghost')} onClick={() => upd(s, { verified: !s.verified })}>{s.verified ? '✓ ' : ''}{t('verify')}</button>{s.status !== 'approved' && <button className="btn sm" onClick={() => upd(s, { status: 'approved' })}>{t('approve')}</button>}
      {s.status === 'approved' && <button className="btn sm ghost" onClick={() => upd(s, { status: 'suspended' })}>{t('block')}</button>}
      {s.status === 'pending' && <button className="btn sm ghost" onClick={() => upd(s, { status: 'rejected' })}>✕</button>}</div>
    <div className="two"><label>{t('commission_pct')} (store)<input type="number" step="0.1" min="0" max="100" placeholder="—" defaultValue={s.commission_pct ?? ''} onChange={(e) => setEd({ ...ed, ['c' + s.id]: e.target.value })} /></label>
      <button className="btn sm ghost" onClick={() => upd(s, { commission_pct: numOrNull(ed['c' + s.id] ?? s.commission_pct) })}>{t('save')}</button></div>
    <div className="two"><label>{t('promote')} {t('until')}<input type="date" defaultValue={s.promoted_until || ''} onChange={(e) => setEd({ ...ed, ['p' + s.id]: e.target.value })} /></label>
      <label>{t('ads')} TJS<input type="number" min="0" onChange={(e) => setEd({ ...ed, ['pf' + s.id]: e.target.value })} /></label>
      <button className="btn sm ghost" onClick={() => upd(s, { promoted_until: ed['p' + s.id] || null, ...(ed['pf' + s.id] ? { promotion_fee: Number(ed['pf' + s.id]) } : {}) })}>{t('save')}</button></div>
    <div className="two"><label>Subscription {t('until')}<input type="date" defaultValue={s.subscription_until || ''} onChange={(e) => setEd({ ...ed, ['s' + s.id]: e.target.value })} /></label>
      <label>TJS<input type="number" min="0" onChange={(e) => setEd({ ...ed, ['sf' + s.id]: e.target.value })} /></label>
      <button className="btn sm ghost" onClick={() => upd(s, { subscription_plan: 'monthly', subscription_until: ed['s' + s.id] || null, ...(ed['sf' + s.id] ? { subscription_fee: Number(ed['sf' + s.id]) } : {}) })}>{t('save')}</button></div>
  </div>)}</div>;
}

function Products() {
  const { t, nm } = useApp(); const act = useAct(); const [d, r] = useLoad('/admin/products'); const [dt, setDt] = useState({});
  return <Table cols={[[t('products'), (p) => nm(p)], [t('stores'), (p) => p.store_name], [t('price'), (p) => money(p.price)], [t('stock'), (p) => p.stock],
    [t('promote'), (p) => <span className="two"><input type="date" defaultValue={p.promoted_until || ''} onChange={(e) => setDt({ ...dt, [p.id]: e.target.value })} /><button className="btn sm ghost" onClick={() => act(() => patch('/admin/products/' + p.id, { promoted_until: dt[p.id] || null }), r)}>★</button></span>],
    ['', (p) => <button className="btn sm ghost" onClick={() => act(() => patch('/admin/products/' + p.id, { active: !p.active }), r)}>{p.active ? t('block') : t('unblock')}</button>]]} rows={d?.products || []} />;
}

const NEXT = { pending: 'accepted', accepted: 'preparing', preparing: 'ready', ready: 'on_the_way', on_the_way: 'delivered' };
function Orders() {
  const { t } = useApp(); const act = useAct(); const [d, r] = useLoad('/admin/orders'); const [cs] = useLoad('/admin/users?role=courier');
  useEffect(() => { const h = setInterval(r, 5000); return () => clearInterval(h); }, [r]);
  return <div className="stack"><p className="muted small">● {t('live')}</p>{d?.orders?.map((o) => <div key={o.id} className="card stack">
    <div className="line"><b className="grow">#{o.id} · {o.store_name}</b><span className={'pill ' + o.status}>{t(o.status)}</span></div>
    <div className="small muted">{o.customer_name} · {money(o.total)} · {t('commission')} {o.commission_pct}% = {money(o.commission_amount)}</div>
    <div className="two"><select value={o.courier_id || ''} onChange={(e) => act(() => post('/admin/orders/' + o.id, { courier_id: e.target.value ? Number(e.target.value) : null }), r)}><option value="">— {t('courier')}</option>{cs?.users?.filter((c) => c.status === 'active').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      {NEXT[o.status] && <button className="btn sm" onClick={() => act(() => post('/admin/orders/' + o.id, { status: NEXT[o.status] }), r)}>→ {t(NEXT[o.status])}</button>}
      {!['delivered', 'cancelled'].includes(o.status) && <button className="btn sm ghost" onClick={() => act(() => post('/admin/orders/' + o.id, { status: 'cancelled' }), r)}>{t('cancel')}</button>}</div></div>)}</div>;
}

function Settings() {
  const { t, nm, flash } = useApp(); const act = useAct();
  const [cats, rc] = useLoad('/admin/categories'); const [s, rs] = useLoad('/admin/settings'); const [ed, setEd] = useState({});
  const keys = ['default_commission_pct', 'base_delivery_fee', 'courier_share_pct', 'points_per_10_tjs', 'support_phone'];
  return <div className="stack"><div className="card stack"><h3>{t('settings')}</h3>
    {s?.settings && keys.map((k) => <label key={k}>{k}<input defaultValue={s.settings[k]} onChange={(e) => setEd({ ...ed, [k]: e.target.value })} /></label>)}
    <label className="chk"><input type="checkbox" checked={s?.settings?.pharmacy_enabled === 'true'} onChange={(e) => { if (e.target.checked && !confirm('Enable ONLY after legal/licensing requirements are verified. Continue?')) return; act(() => put('/admin/settings', { pharmacy_enabled: String(e.target.checked) }), rs); }} /> 💊 {t('pharmacy')} (regulated)</label>
    <button className="btn sm" onClick={() => act(() => put('/admin/settings', ed), () => { rs(); flash(t('ok')); })}>{t('save')}</button></div>
    <div className="card"><h3>{t('commission_pct')} / {t('category')}</h3>{cats?.categories?.map((c) => <div key={c.id} className="line"><span className="grow">{c.icon} {nm(c)} {c.restricted && '🔒'}</span>
      <input style={{ width: 80 }} type="number" step="0.1" placeholder="default" defaultValue={c.commission_pct ?? ''} onChange={(e) => setEd({ ...ed, ['c' + c.id]: e.target.value })} />
      <button className="btn sm ghost" onClick={() => act(() => patch('/admin/categories/' + c.id, { commission_pct: numOrNull(ed['c' + c.id] ?? c.commission_pct) }), rc)}>{t('save')}</button></div>)}</div></div>;
}

function Geo() {
  const { t, nm } = useApp(); const act = useAct(); const [g, r] = useLoad('/admin/geo'); const [c, setC] = useState({ tg: '', ru: '' }); const [d, setD] = useState({ city_id: '', tg: '', ru: '', fee: '' });
  return <div className="stack">{g?.cities?.map((ci) => <div key={ci.id} className="card"><b>{nm(ci)}</b>{g.districts.filter((x) => x.city_id === ci.id).map((x) => <div key={x.id} className="line"><span className="grow">{nm(x)}</span>
    <input style={{ width: 90 }} type="number" placeholder={t('fee')} defaultValue={x.delivery_fee ?? ''} onBlur={(e) => act(() => patch('/admin/districts/' + x.id, { delivery_fee: numOrNull(e.target.value) }), r)} />
    <button className="btn sm ghost" onClick={() => act(() => patch('/admin/districts/' + x.id, { active: !x.active }), r)}>{x.active ? 'ON' : 'OFF'}</button></div>)}</div>)}
    <form className="card two" onSubmit={(e) => { e.preventDefault(); act(() => post('/admin/cities', { name_tg: c.tg, name_ru: c.ru }), () => { setC({ tg: '', ru: '' }); r(); }); }}><input placeholder={t('city') + ' TG'} value={c.tg} onChange={(e) => setC({ ...c, tg: e.target.value })} required /><input placeholder={t('city') + ' RU'} value={c.ru} onChange={(e) => setC({ ...c, ru: e.target.value })} required /><button className="btn sm">{t('add')}</button></form>
    <form className="card stack" onSubmit={(e) => { e.preventDefault(); act(() => post('/admin/districts', { city_id: Number(d.city_id || g.cities[0].id), name_tg: d.tg, name_ru: d.ru, delivery_fee: numOrNull(d.fee) }), () => { setD({ city_id: '', tg: '', ru: '', fee: '' }); r(); }); }}>
      <select value={d.city_id} onChange={(e) => setD({ ...d, city_id: e.target.value })}>{g?.cities?.map((x) => <option key={x.id} value={x.id}>{nm(x)}</option>)}</select>
      <input placeholder={t('district') + ' TG'} value={d.tg} onChange={(e) => setD({ ...d, tg: e.target.value })} required /><input placeholder={t('district') + ' RU'} value={d.ru} onChange={(e) => setD({ ...d, ru: e.target.value })} required />
      <input type="number" placeholder={t('fee')} value={d.fee} onChange={(e) => setD({ ...d, fee: e.target.value })} /><button className="btn sm">{t('add')}</button></form></div>;
}

function Banners() {
  const { t, nm } = useApp(); const act = useAct(); const [d, r] = useLoad('/admin/banners'); const [f, setF] = useState({ tg: '', ru: '', image_id: null });
  return <div className="stack"><form className="card stack" onSubmit={(e) => { e.preventDefault(); act(() => post('/admin/banners', { title_tg: f.tg, title_ru: f.ru, image_id: f.image_id }), () => { setF({ tg: '', ru: '', image_id: null }); r(); }); }}>
    <input placeholder="TG" value={f.tg} onChange={(e) => setF({ ...f, tg: e.target.value })} required /><input placeholder="RU" value={f.ru} onChange={(e) => setF({ ...f, ru: e.target.value })} required />
    <input type="file" accept="image/*" onChange={async (e) => e.target.files[0] && act(async () => setF({ ...f, image_id: (await uploadImage(e.target.files[0])).id }))} /><button className="btn sm">{t('add')}</button></form>
    {d?.banners?.map((b) => <div key={b.id} className="card line"><span className="grow">{nm(b, 'title')}</span><button className="btn sm ghost" onClick={() => act(() => patch('/admin/banners/' + b.id, { active: !b.active }), r)}>{b.active ? 'ON' : 'OFF'}</button><button className="btn sm ghost" onClick={() => act(() => del('/admin/banners/' + b.id), r)}>✕</button></div>)}</div>;
}

function Promos() {
  const { t } = useApp(); const act = useAct(); const [d, r] = useLoad('/admin/promos'); const [f, setF] = useState({ code: '', kind: 'percent', value: '', min_order: 0 });
  return <div className="stack"><form className="card stack" onSubmit={(e) => { e.preventDefault(); act(() => post('/admin/promos', { code: f.code, kind: f.kind, value: Number(f.value), min_order: Number(f.min_order) }), () => { setF({ code: '', kind: 'percent', value: '', min_order: 0 }); r(); }); }}>
    <input placeholder={t('code')} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} required /><select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="percent">{t('percent')}</option><option value="fixed">{t('fixed')}</option></select>
    <input type="number" step="0.01" placeholder={t('value')} value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} required /><input type="number" placeholder="min" value={f.min_order} onChange={(e) => setF({ ...f, min_order: e.target.value })} /><button className="btn sm">{t('add')}</button></form>
    <Table cols={[[t('code'), (p) => p.code], [t('value'), (p) => p.kind === 'percent' ? p.value + '%' : money(p.value)], ['used', (p) => p.used + (p.max_uses ? '/' + p.max_uses : '')], ['', (p) => <button className="btn sm ghost" onClick={() => act(() => patch('/admin/promos/' + p.id, { active: !p.active }), r)}>{p.active ? 'ON' : 'OFF'}</button>]]} rows={d?.promos || []} /></div>;
}

export default function Admin() {
  const { t, user } = useApp(); const [tab, setTab] = useState('dashboard');
  const defs = [['dashboard', t('dashboard'), 'dashboard', Dashboard], ['customers', t('customers'), 'users_read', () => <People kind="customers" />], ['sellers', t('sellers'), 'users_read', () => <People kind="sellers" />],
    ['stores', t('stores'), 'stores', Stores], ['products', t('products'), 'products', ProductsFull], ['couriers', t('couriers'), 'couriers', Couriers], ['orders', t('orders'), 'orders_read', Orders],
    ['money', t('money'), 'finance', () => <><Payments /><div style={{ height: 12 }} /><Finance /></>], ['promos', t('promos'), 'marketing', () => <><Promos /><div style={{ height: 12 }} /><Banners /></>],
    ['notify', t('notify'), 'notifications', Notify], ['support', t('support'), 'support', SupportAdmin], ['geo', t('geo'), 'geo', Geo], ['settings', t('settings'), 'commissions', Settings],
    ['audit', t('audit'), 'super', Audit], ['system', t('system'), 'super', System]].filter((x) => canDo(user, x[2]));
  const C = (defs.find((x) => x[0] === tab) || defs[0])[3];
  return <div className="stack"><Tabs cur={tab} set={setTab} tabs={defs.map((x) => [x[0], x[1]])} /><C /></div>;
}
