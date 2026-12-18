import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { get, put, post } from '../api.js';
import { useApp } from '../ctx.jsx';
import { money } from '../i18n.js';

export default function Product() {
  const { id } = useParams();
  const { t, nm, user, refreshCart, flash } = useApp();
  const [d, setD] = useState(null); const [qty, setQty] = useState(1);
  const [rating, setRating] = useState(5); const [comment, setComment] = useState('');
  const load = () => get('/products/' + id).then(setD).catch(() => setD(false));
  useEffect(() => { load(); }, [id]);
  if (d === null) return <div className="center">…</div>;
  if (d === false) return <div className="center muted">{t('unavailable')}</div>;
  const p = d.product;
  async function add() {
    if (user?.role !== 'customer') return flash(t('required_login'));
    try { const c = await get('/cart'); const cur = c.items.find((i) => i.product_id === p.id)?.qty || 0; await put('/cart/' + p.id, { qty: cur + qty }); refreshCart(); flash('✓'); } catch (e) { flash(e.message); }
  }
  async function review(e) {
    e.preventDefault();
    try { await post(`/products/${p.id}/reviews`, { rating, comment }); setComment(''); load(); } catch (ex) { flash(ex.message); }
  }
  return (
    <div className="detail">
      <div className="bigimg">{p.image_id ? <img src={`/api/images/${p.image_id}`} alt="" /> : <span>🛍️</span>}</div>
      <div className="card">
        {p.is_demo && <div className="warn small">{t('demo_note')}</div>}
        <h1>{nm(p)}</h1>
        <div className="muted">{t('stores_hint')}: {p.store_name}</div>
        <div className="prow"><div><b className="price big">{money(p.final_price)}</b>{p.discount_pct > 0 && <s className="old">{money(p.price)}</s>}</div>{p.rating && <span>★ {p.rating} ({p.review_count})</span>}</div>
        <p>{nm(p, 'desc')}</p>
        {p.stock > 0 ? <div className="prow"><div className="qty"><button onClick={() => setQty(Math.max(1, qty - 1))}>−</button><b>{qty}</b><button onClick={() => setQty(Math.min(p.stock, qty + 1))}>+</button></div><button className="btn" onClick={add}>{t('add_cart')}</button></div> : <p className="err">{t('out')}</p>}
      </div>
      <div className="card"><h3>{t('reviews')}</h3>
        {d.reviews.length === 0 && <p className="muted">{t('empty')}</p>}
        {d.reviews.map((r) => <div key={r.id} className="review"><b>{r.name}</b> {'★'.repeat(r.rating)}<div>{r.comment}</div></div>)}
        {user?.role === 'customer' && <form onSubmit={review} className="stack"><select value={rating} onChange={(e) => setRating(Number(e.target.value))}>{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{'★'.repeat(n)}</option>)}</select><input value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} /><button className="btn sm">{t('send')}</button></form>}
      </div>
    </div>
  );
}
