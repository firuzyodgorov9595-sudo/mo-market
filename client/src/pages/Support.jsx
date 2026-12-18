import React, { useState } from 'react';
import { get, post } from '../api.js';
import { useApp } from '../ctx.jsx';
import { useLoad } from './ui.jsx';

export default function Support() {
  const { t, flash } = useApp(); const [d, r] = useLoad('/support'); const [f, setF] = useState({ subject: '', body: '' });
  const [open, setOpen] = useState(null); const [m, setM] = useState(null); const [txt, setTxt] = useState('');
  const load = (id) => get('/support/' + id).then(setM);
  async function create(e) { e.preventDefault(); try { await post('/support', f); setF({ subject: '', body: '' }); r(); } catch (ex) { flash(ex.message); } }
  return <div className="stack"><form className="card stack" onSubmit={create}><h3>💬 {t('new_ticket')}</h3>
    <input placeholder={t('subject')} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} required minLength={3} maxLength={150} />
    <textarea placeholder={t('body')} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} required maxLength={2000} /><button className="btn">{t('send')}</button></form>
    <h3>{t('my_tickets')}</h3>{d?.tickets?.map((k) => <div key={k.id} className="card stack"><div className="line" style={{ cursor: 'pointer' }} onClick={() => { setOpen(open === k.id ? null : k.id); load(k.id); }}><b className="grow">#{k.id} {k.subject}</b><span className={'pill ' + (k.status === 'open' ? 'pending' : 'delivered')}>{k.status}</span></div>
      {open === k.id && m?.ticket?.id === k.id && <>{m.messages.map((x) => <div key={x.id} className={'msg' + (x.from_staff ? ' staff' : '')}>{x.body}</div>)}
        <div className="two"><input value={txt} onChange={(e) => setTxt(e.target.value)} /><button className="btn sm" onClick={async () => { if (!txt) return; await post(`/support/${k.id}/messages`, { body: txt }); setTxt(''); load(k.id); }}>{t('send')}</button></div></>}</div>)}</div>;
}
