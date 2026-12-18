import React, { useState } from 'react';
import { post, patch, del, uploadImage } from '../api.js';
import { useApp } from '../ctx.jsx';
import { money } from '../i18n.js';
import { useLoad, Tabs, Stat, Table } from './ui.jsx';

const empty = { name_tg: '', name_ru: '', desc_tg: '', desc_ru: '', price: '', discount_pct: 0, stock: 1, category_id: '', image_id: null };

function Products({ store }) {
  const { t, nm, meta, flash } = useApp();
  const [d, reload] = useLoad('/seller/products');
  const [f, setF] = useState(null); const [err, setErr] = useState('');
  const cats = meta?.categories.filter((c) => !c.restricted) || [];
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function save(e) {
    e.preventDefault(); setErr('');
    const body = { name_tg: f.name_tg, name_ru: f.name_ru, desc_tg: f.desc_tg || undefined, desc_ru: f.desc_ru || undefined, price: Number(f.price), discount_pct: Number(f.discount_pct), stock: Number(f.stock), category_id: Number(f.category_id || store.category_id), image_id: f.image_id || null };
    try { f.id ? await patch('/seller/products/' + f.id, body) : await post('/seller/products', body); setF(null); reload(); } catch (ex) { setErr(ex.message); }
  }
  async function pick(e) { const file = e.target.files[0]; if (!file) return; try { const r = await uploadImage(file); setF({ ...f, image_id: r.id }); } catch (ex) { setErr(ex.message); } }
  if (!d) return <div className="center">…</div>;
  return (
    <div className="stack">
      {store.status !== 'approved' ? <p className="warn card">{t('approval_wait')}</p> : <button className="btn" onClick={() => setF({ ...empty, category_id: store.category_id })}>+ {t('new_product')}</button>}
      {f && <form className="card stack" onSubmit={save}>
        <label>{t('name_tg')}<input value={f.name_tg} onChange={set('name_tg')} required /></label>
        <label>{t('name_ru')}<input value={f.name_ru} onChange={set('name_ru')} required /></label>
        <label>{t('category')}<select value={f.category_id} onChange={set('category_id')}>{cats.map((c) => <option key={c.id} value={c.id}>{nm(c)}</option>)}</select></label>
        <div className="two"><label>{t('price')} TJS<input type="number" step="0.01" min="0" value={f.price} onChange={set('price')} required /></label>
          <label>{t('discount')} %<input type="number" min="0" max="90" value={f.discount_pct} onChange={set('discount_pct')} /></label></div>
        <label>{t('stock')}<input type="number" min="0" value={f.stock} onChange={set('stock')} required /></label>
        <label>{t('photo')}<input type="file" accept="image/jpeg,image/png,image/webp" onChange={pick} /></label>
        {f.image_id && <img className="thumb" src={`/api/images/${f.image_id}`} alt="" />}
        <textarea placeholder="Description" value={f.desc_ru} onChange={set('desc_ru')} />
        {err && <p className="err">{err}</p>}
        <div className="two"><button className="btn">{t('save')}</button><button type="button" className="btn ghost" onClick={() => setF(null)}>✕</button></div>
      </form>}
      {d.products?.map((p) => <div key={p.id} className="card line">
        {p.image_id ? <img className="thumb" src={`/api/images/${p.image_id}`} alt="" /> : <span className="thumb ph">🛍️</span>}
        <div className="grow"><b>{nm(p)}</b><div className="muted small">{money(p.price)} {p.discount_pct > 0 && `(-${p.discount_pct}%)`} · {t('stock')}: {p.stock} {!p.active && '· off'}</div></div>
        <button className="btn sm ghost" onClick={() => setF({ ...p, desc_tg: p.desc_tg || '', desc_ru: p.desc_ru || '' })}>✎</button>
        <button className="btn sm ghost" onClick={async () => { await patch('/seller/products/' + p.id, { active: !p.active }); reload(); }}>{p.active ? '⏸' : '▶'}</button>
      </div>)}
    </div>
  );
}

const NEXT = { pending: 'accepted', accepted: 'preparing', preparing: 'ready' };
function SOrders() {
  const { t, flash } = useApp(); const [d, reload] = useLoad('/seller/orders');
  if (!d) return <div className="center">…</div>;
  const act = async (id, status) => { try { await post(`/seller/orders/${id}/status`, { status }); reload(); } catch (e) { flash(e.message); } };
  return <div className="stack">{d.orders?.length === 0 && <div className="center muted">{t('empty')}</div>}{d.orders?.map((o) => <div key={o.id} className="card stack">
    <div className="line"><b className="grow">#{o.id}</b><span className={'pill ' + o.status}>{t(o.status)}</span></div>
    {o.items?.map((i, k) => <div key={k} className="small">{i.qty} × {i.name}</div>)}
    <div className="sum"><span>{t('subtotal')}</span><span>{money(o.subtotal)}</span></div>
    <div className="sum"><span>{t('commission')} ({o.commission_pct}%)</span><span>−{money(o.commission_amount)}</span></div>
    <div className="sum big"><span>{t('payout')}</span><span>{money(o.seller_payout)}</span></div>
    <div className="two">{NEXT[o.status] && <button className="btn sm" onClick={() => act(o.id, NEXT[o.status])}>→ {t(NEXT[o.status])}</button>}
      {['pending', 'accepted', 'preparing', 'ready'].includes(o.status) && <button className="btn sm ghost" onClick={() => act(o.id, 'cancelled')}>{t('cancel')}</button>}</div>
  </div>)}</div>;
}
function Reports() {
  const { t } = useApp(); const [d] = useLoad('/seller/reports');
  if (!d?.totals) return <div className="center">…</div>;
  const x = d.totals;
  return <div className="stack"><div className="stats"><Stat label={t('orders')} value={x.orders} /><Stat label={t('gross')} value={money(x.gross)} /><Stat label={t('commission')} value={money(x.commission)} /><Stat label={t('payout')} value={money(x.payout)} /><Stat label={t('unsettled')} value={money(x.unsettled)} /><Stat label={t('settled')} value={money(x.settled)} /></div>
    <Table cols={[['Date', (r) => r.day], [t('orders'), (r) => r.orders], [t('gross'), (r) => money(r.gross)], [t('commission'), (r) => money(r.commission)], [t('payout'), (r) => money(r.payout)]]} rows={d.daily} /></div>;
}
export default function Seller() {
  const { t } = useApp(); const [tab, setTab] = useState('orders'); const [d] = useLoad('/seller/store');
  if (!d) return <div className="center">…</div>;
  if (!d.store) return <p className="warn card">{t('approval_wait')}</p>;
  return <div className="stack"><div className="card"><h2>{d.store.name}</h2><span className={'pill ' + (d.store.status === 'approved' ? 'delivered' : 'pending')}>{d.store.status}</span></div>
    <Tabs cur={tab} set={setTab} tabs={[['orders', t('orders')], ['products', t('products')], ['reports', t('reports')]]} />
    {tab === 'orders' && <SOrders />}{tab === 'products' && <Products store={d.store} />}{tab === 'reports' && <Reports />}</div>;
}
