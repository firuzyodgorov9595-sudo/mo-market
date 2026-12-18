import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { get, put, del } from '../api.js';
import { useApp } from '../ctx.jsx';
import { money } from '../i18n.js';

export function Card({ p }) {
  const { nm, t, user, favs, refreshFavs, refreshCart, flash } = useApp();
  const fav = favs.includes(p.id);
  async function toggleFav(e) {
    e.preventDefault();
    if (user?.role !== 'customer') return flash(t('required_login'));
    await (fav ? del : put)('/favorites/' + p.id, fav ? undefined : {}); refreshFavs();
  }
  async function add(e) {
    e.preventDefault();
    if (user?.role !== 'customer') return flash(t('required_login'));
    try { const c = await get('/cart'); const cur = c.items.find((i) => i.product_id === p.id)?.qty || 0; await put('/cart/' + p.id, { qty: cur + 1 }); refreshCart(); flash('✓ ' + nm(p)); } catch (ex) { flash(ex.message); }
  }
  return (
    <Link to={`/product/${p.id}`} className="pcard">
      <div className="pimg">{p.image_id ? <img src={`/api/images/${p.image_id}`} alt="" loading="lazy" /> : <span>🛍️</span>}
        {p.discount_pct > 0 && <b className="tag">-{Math.round(p.discount_pct)}%</b>}
        {p.is_demo && <b className="tag demo">{t('demo')}</b>}
        <button className={'heart' + (fav ? ' on' : '')} onClick={toggleFav} aria-label="favorite">{fav ? '♥' : '♡'}</button>
      </div>
      <div className="pbody">
        <div className="pname">{nm(p)}</div>
        <div className="muted small">{p.store_name}</div>
        <div className="prow"><div><b className="price">{money(p.final_price)}</b>{p.discount_pct > 0 && <s className="old">{money(p.price)}</s>}</div>
          {p.stock > 0 ? <button className="btn sm" onClick={add}>+</button> : <span className="muted small">{t('out')}</span>}</div>
        {p.rating && <div className="small">★ {p.rating} ({p.review_count})</div>}
      </div>
    </Link>
  );
}

export default function Shop() {
  const { t, nm, meta } = useApp();
  const [cat, setCat] = useState('');
  const [text, setText] = useState('');
  const [sort, setSort] = useState('');
  const [min, setMin] = useState(''); const [max, setMax] = useState('');
  const [disc, setDisc] = useState(false); const [stock, setStock] = useState(false);
  const [showF, setShowF] = useState(false);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const restricted = meta?.categories.find((c) => c.slug === cat)?.restricted && meta.settings.pharmacy_enabled !== 'true';

  useEffect(() => {
    const h = setTimeout(async () => {
      setLoading(true);
      const p = new URLSearchParams();
      if (cat) p.set('category', cat); if (text) p.set('q', text); if (sort) p.set('sort', sort);
      if (min) p.set('min', min); if (max) p.set('max', max); if (disc) p.set('discount', '1'); if (stock) p.set('instock', '1');
      try { setProducts((await get('/products?' + p)).products); } catch { setProducts([]); }
      setLoading(false);
    }, 200);
    return () => clearTimeout(h);
  }, [cat, text, sort, min, max, disc, stock]);

  return (
    <div>
      {!cat && !text && meta?.banners.length > 0 && <div className="banners">{meta.banners.map((b) => <div key={b.id} className="banner" style={b.image_id ? { backgroundImage: `url(/api/images/${b.image_id})` } : {}}><span>{nm(b, 'title')}</span></div>)}</div>}
      {!cat && !text && !meta?.banners.length && <div className="hero"><h2>{t('welcome')}</h2><p>{t('tagline')} · {nm(meta?.districts?.[0] || {})}</p></div>}
      <div className="searchrow">
        <input className="search" placeholder={t('search')} value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn ghost" onClick={() => setShowF(!showF)}>⚙ {t('filters')}</button>
      </div>
      {showF && <div className="card filters">
        <label>{t('sort')}<select value={sort} onChange={(e) => setSort(e.target.value)}><option value="">★</option><option value="new">{t('newest')}</option><option value="price_asc">{t('cheap')}</option><option value="price_desc">{t('expensive')}</option></select></label>
        <label>{t('price')}<span className="two"><input type="number" placeholder="min" value={min} onChange={(e) => setMin(e.target.value)} /><input type="number" placeholder="max" value={max} onChange={(e) => setMax(e.target.value)} /></span></label>
        <label className="chk"><input type="checkbox" checked={disc} onChange={(e) => setDisc(e.target.checked)} /> {t('discount')}</label>
        <label className="chk"><input type="checkbox" checked={stock} onChange={(e) => setStock(e.target.checked)} /> {t('instock')}</label>
      </div>}
      <div className="cats">
        <button className={'chip' + (!cat ? ' on' : '')} onClick={() => setCat('')}>{t('all')}</button>
        {meta?.categories.map((c) => <button key={c.id} className={'chip' + (cat === c.slug ? ' on' : '')} onClick={() => setCat(c.slug)}>{c.icon} {nm(c)}</button>)}
      </div>
      {restricted ? <div className="card warn">💊 {t('pharmacy_locked')}</div> : loading ? <div className="center">…</div> : products.length === 0 ? <div className="center muted">{t('empty')}</div> :
        <div className="grid">{products.map((p) => <Card key={p.id} p={p} />)}</div>}
    </div>
  );
}
