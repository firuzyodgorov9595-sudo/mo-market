import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { post } from '../api.js';
import { useApp } from '../ctx.jsx';

export default function Auth() {
  const { t, nm, meta, login } = useApp();
  const nav = useNavigate(); const loc = useLocation();
  const [mode, setMode] = useState('login');
  const [f, setF] = useState({ name: '', phone: '+992', password: '', role: 'customer', store_name: '', category_id: '', district_id: '', vehicle: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const cats = (meta?.categories || []).filter((c) => !c.restricted);

  async function submit(e) {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      let r;
      if (mode === 'login') r = await post('/auth/login', { phone: f.phone.trim(), password: f.password });
      else {
        const body = { name: f.name, phone: f.phone.trim(), password: f.password, role: f.role };
        if (f.role === 'seller') body.store = { name: f.store_name, category_id: Number(f.category_id || cats[0]?.id), district_id: f.district_id ? Number(f.district_id) : undefined };
        if (f.role === 'courier' && f.vehicle) body.vehicle = f.vehicle;
        r = await post('/auth/register', body);
      }
      login(r.token, r.user);
      nav(r.user.role === 'customer' ? loc.state?.from || '/' : '/' + r.user.role, { replace: true });
    } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  }
  return (
    <form className="card auth" onSubmit={submit}>
      <h1>{t('welcome')}</h1><p className="muted">{t('tagline')}</p>
      <div className="seg wide"><button type="button" className={mode === 'login' ? 'on' : ''} onClick={() => setMode('login')}>{t('login')}</button><button type="button" className={mode === 'register' ? 'on' : ''} onClick={() => setMode('register')}>{t('register')}</button></div>
      {mode === 'register' && <>
        <label>{t('name')}<input value={f.name} onChange={set('name')} required minLength={2} /></label>
        <div className="seg wide">{['customer', 'seller', 'courier'].map((r) => <button type="button" key={r} className={f.role === r ? 'on' : ''} onClick={() => setF({ ...f, role: r })}>{r === 'customer' ? t('profile') : t(r)}</button>)}</div>
        {f.role !== 'customer' && <p className="muted small">{t('sellers_hint')}</p>}
      </>}
      <label>{t('phone')}<input value={f.phone} onChange={set('phone')} inputMode="tel" required /></label>
      <label>{t('password')}<input type="password" value={f.password} onChange={set('password')} required minLength={mode === 'register' ? 8 : 1} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>
      {mode === 'register' && f.role === 'seller' && <>
        <label>{t('store_name')}<input value={f.store_name} onChange={set('store_name')} required /></label>
        <label>{t('category')}<select value={f.category_id} onChange={set('category_id')}>{cats.map((c) => <option key={c.id} value={c.id}>{c.icon} {nm(c)}</option>)}</select></label>
        <label>{t('district')}<select value={f.district_id} onChange={set('district_id')}><option value="" />{(meta?.districts || []).map((d) => <option key={d.id} value={d.id}>{nm(d)}</option>)}</select></label>
      </>}
      {mode === 'register' && f.role === 'courier' && <label>Transport<input value={f.vehicle} onChange={set('vehicle')} /></label>}
      {err && <p className="err">{t('error')}: {err}</p>}
      <button className="btn" disabled={busy}>{mode === 'login' ? t('login') : t('register')}</button>
    </form>
  );
}
