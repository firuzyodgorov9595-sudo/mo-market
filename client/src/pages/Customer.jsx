import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { get, post, put, del, patch } from '../api.js';
import { useApp } from '../ctx.jsx';
import { money } from '../i18n.js';
import { Card } from './Shop.jsx';

const STEPS = ['pending', 'accepted', 'preparing', 'ready', 'on_the_way', 'delivered'];

export function Cart() {
  const { t, nm, meta, refreshCart, flash } = useApp();
  const nav = useNavigate();
  const [cart, setCart] = useState(null); const [addrs, setAddrs] = useState([]);
  const [addrId, setAddrId] = useState(''); const [street, setStreet] = useState(''); const [district, setDistrict] = useState('');
  const [promo, setPromo] = useState(''); const [disc, setDisc] = useState(0); const [note, setNote] = useState(''); const [err, setErr] = useState('');
  const load = async () => { setCart(await get('/cart')); const a = (await get('/addresses')).addresses; setAddrs(a); if (a[0] && !addrId) setAddrId(String(a[0].id)); };
  useEffect(() => { load(); }, []);
  if (!cart) return <div className="center">…</div>;
  const district0 = meta?.districts.find((d) => String(d.id) === String(addrId ? addrs.find((a) => String(a.id) === addrId)?.district_id : district)) || meta?.districts[0];
  const fee = (district0?.delivery_fee ?? Number(meta?.settings.base_delivery_fee || 10)) * new Set(cart.items.map((i) => i.store_id)).size;
  async function setQty(id, qty) { try { setCart(await put('/cart/' + id, { qty })); refreshCart(); } catch (e) { flash(e.message); } }
  async function applyPromo() { setErr(''); try { setDisc((await post('/promo/check', { code: promo })).discount); } catch (e) { setDisc(0); setErr(e.message); } }
  async function placeOrder() {
    setErr('');
    try {
      const body = { payment_method: 'cod', promo_code: disc ? promo : undefined, note: note || undefined };
      if (addrId) body.address_id = Number(addrId); else body.address = { street, district_id: district ? Number(district) : undefined };
      const r = await post('/checkout', body); refreshCart();
      nav(r.orders.length === 1 ? '/orders/' + r.orders[0].id : '/orders');
    } catch (e) { setErr(e.message); }
  }
  async function saveAddr() { if (street.length < 3) return; const a = (await post('/addresses', { street, district_id: district ? Number(district) : undefined })).address; setStreet(''); await load(); setAddrId(String(a.id)); }
  if (!cart.items.length) return <div className="center muted">🛒 {t('empty')}</div>;
  return (
    <div className="stack">
      <div className="card">{cart.items.map((i) => (
        <div key={i.product_id} className="line"><div className="grow"><b>{nm(i)}</b><div className="muted small">{i.store_name} · {money(i.final_price)}</div></div>
          <div className="qty"><button onClick={() => setQty(i.product_id, i.qty - 1)}>−</button><b>{i.qty}</b><button onClick={() => setQty(i.product_id, i.qty + 1)}>+</button></div></div>))}</div>
      <div className="card stack"><h3>{t('address')}</h3>
        {addrs.map((a) => <label key={a.id} className="chk"><input type="radio" name="addr" checked={String(a.id) === addrId} onChange={() => setAddrId(String(a.id))} /> {a.street}</label>)}
        <label className="chk"><input type="radio" name="addr" checked={!addrId} onChange={() => setAddrId('')} /> + {t('add_new')}</label>
        {!addrId && <><input placeholder={t('street')} value={street} onChange={(e) => setStreet(e.target.value)} />
          <select value={district} onChange={(e) => setDistrict(e.target.value)}><option value="">{t('district')}</option>{meta?.districts.map((d) => <option key={d.id} value={d.id}>{nm(d)}</option>)}</select>
          <button className="btn sm ghost" onClick={saveAddr}>{t('save')}</button></>}
        <input placeholder={t('note')} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
      </div>
      <div className="card stack"><div className="two"><input placeholder={t('promo')} value={promo} onChange={(e) => setPromo(e.target.value)} /><button className="btn sm ghost" onClick={applyPromo}>{t('apply')}</button></div>
        <div className="sum"><span>{t('subtotal')}</span><span>{money(cart.subtotal)}</span></div>
        {disc > 0 && <div className="sum"><span>{t('promo')}</span><span>−{money(disc)}</span></div>}
        <div className="sum"><span>{t('delivery')}</span><span>{money(fee)}</span></div>
        <div className="sum big"><span>{t('total')}</span><span>{money(cart.subtotal - disc + fee)}</span></div>
        <label className="chk"><input type="radio" checked readOnly /> 💵 {t('cod')}</label>
        <label className="chk off"><input type="radio" disabled /> {t('online_soon')}</label><p className="muted small">{t('no_online')}</p>
        {err && <p className="err">{err}</p>}
        <button className="btn" onClick={placeOrder} disabled={!addrId && street.length < 3}>{t('place_order')}</button>
      </div>
    </div>
  );
}

export function Orders() {
  const { t } = useApp(); const [o, setO] = useState(null);
  useEffect(() => { get('/orders').then((r) => setO(r.orders)); }, []);
  if (!o) return <div className="center">…</div>;
  if (!o.length) return <div className="center muted">📦 {t('empty')}</div>;
  return <div className="stack">{o.map((x) => <Link key={x.id} to={'/orders/' + x.id} className="card line"><div className="grow"><b>#{x.id} · {x.store_name}</b><div className="muted small">{new Date(x.created_at).toLocaleString()}</div></div><div><b>{money(x.total)}</b><div className={'pill ' + x.status}>{t(x.status)}</div></div></Link>)}</div>;
}

export function OrderDetail() {
  const { id } = useParams(); const { t, flash } = useApp(); const [d, setD] = useState(null);
  const load = () => get('/orders/' + id).then(setD);
  useEffect(() => { load(); const h = setInterval(load, 8000); return () => clearInterval(h); }, [id]);
  if (!d) return <div className="center">…</div>;
  const o = d.order; const idx = STEPS.indexOf(o.status);
  return (
    <div className="stack">
      <div className="card"><h2>#{o.id} · {o.store_name}</h2>
        {o.status === 'cancelled' ? <div className="pill cancelled">{t('cancelled')}</div> :
          <ol className="steps">{STEPS.map((s, i) => <li key={s} className={i <= idx ? 'done' : ''}><span />{t(s)}</li>)}</ol>}
        {o.courier_name && <p>🛵 {o.courier_name} · <a href={'tel:' + o.courier_phone}>{o.courier_phone}</a></p>}
        {o.status === 'pending' && <button className="btn ghost" onClick={async () => { await post(`/orders/${o.id}/cancel`); load(); }}>{t('cancel')}</button>}
      </div>
      <div className="card">{d.items.map((i, k) => <div key={k} className="sum"><span>{i.qty} × {i.name}</span><span>{money(i.unit_price * i.qty)}</span></div>)}
        {o.promo_discount > 0 && <div className="sum"><span>{t('promo')} {o.promo_code}</span><span>−{money(o.promo_discount)}</span></div>}
        <div className="sum"><span>{t('delivery')}</span><span>{money(o.delivery_fee)}</span></div>
        <div className="sum big"><span>{t('total')} (💵)</span><span>{money(o.total)}</span></div>
        <p className="muted small">{o.address_text}</p>
        {o.points_awarded > 0 && <p>🎁 +{o.points_awarded} {t('points')}</p>}</div>
      {d.status === 'delivered' && null}
    </div>
  );
}

export function Favorites() {
  const { t, favs } = useApp(); const [p, setP] = useState(null);
  useEffect(() => { get('/favorites').then((r) => setP(r.products)); }, [favs]);
  if (!p) return <div className="center">…</div>;
  return p.length ? <div className="grid">{p.map((x) => <Card key={x.id} p={x} />)}</div> : <div className="center muted">♡ {t('empty')}</div>;
}

export function Profile() {
  const { t, user, setUser, logout, lang, setLang, flash } = useApp(); const nav = useNavigate();
  const [name, setName] = useState(user.name); const [notes, setNotes] = useState([]);
  const [pw, setPw] = useState({ current: '', next: '' });
  useEffect(() => { get('/notifications').then((r) => setNotes(r.notifications)).catch(() => {}); }, []);
  return (
    <div className="stack">
      <div className="card stack"><h2>{user.name}</h2><div className="muted">{user.phone} · {t(user.role === 'customer' ? 'profile' : user.role)}</div>
        {user.role === 'customer' && <div className="pill ready">🎁 {user.points} {t('points')}</div>}
        {user.status === 'pending' && <p className="warn">{t('approval_wait')}</p>}
        <label>{t('name')}<input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <button className="btn sm" onClick={async () => { setUser((await patch('/auth/me', { name })).user); flash(t('ok')); }}>{t('save')}</button>
        <label>{t('language')}<select value={lang} onChange={(e) => setLang(e.target.value)}><option value="tg">Тоҷикӣ</option><option value="ru">Русский</option></select></label>
      </div>
      <div className="card stack"><h3>{t('password')}</h3>
        <input type="password" placeholder="••••••••" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
        <input type="password" placeholder="min 8" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
        <button className="btn sm ghost" onClick={async () => { try { await post('/auth/password', pw); setPw({ current: '', next: '' }); flash(t('ok')); } catch (e) { flash(e.message); } }}>{t('save')}</button></div>
      <div className="card"><h3>🔔 {t('notifications')}</h3>{notes.length === 0 && <p className="muted">{t('empty')}</p>}
        {notes.slice(0, 10).map((n) => <div key={n.id} className="note"><b>{n.title}</b> <span className="muted small">{n.body}</span></div>)}</div>
      {user.role !== 'admin' && <Link className="btn ghost" to="/support">💬 {t('support')}</Link>}
      <button className="btn ghost" onClick={() => { logout(); nav('/'); }}>{t('logout')}</button>
    </div>
  );
}
