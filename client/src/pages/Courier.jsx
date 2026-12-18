import React, { useState } from 'react';
import { post } from '../api.js';
import { useApp } from '../ctx.jsx';
import { money } from '../i18n.js';
import { useLoad, Tabs, Stat } from './ui.jsx';

export default function Courier() {
  const { t, user, flash } = useApp(); const [tab, setTab] = useState('mine');
  const [av, rav] = useLoad('/courier/available', [tab]); const [mine, rm] = useLoad('/courier/orders', [tab]);
  const [hist] = useLoad('/courier/history', [tab]); const [rep] = useLoad('/courier/report', [tab]);
  if (user.status === 'pending') return <p className="warn card">{t('approval_wait')}</p>;
  const act = async (fn) => { try { await fn(); rav(); rm(); } catch (e) { flash(e.message); } };
  return <div className="stack">
    <Tabs cur={tab} set={setTab} tabs={[['mine', t('mine')], ['available', t('available')], ['history', t('history')], ['report', t('cash')]]} />
    {tab === 'mine' && (mine?.orders?.length ? mine.orders.map((o) => <div key={o.id} className="card stack"><div className="line"><b className="grow">#{o.id} · {o.store_name}</b><span className={'pill ' + o.status}>{t(o.status)}</span></div>
      <div>📍 {o.address_text}</div><div className="small">👤 {o.customer_name} · <a href={'tel:' + o.address_phone}>{o.address_phone}</a></div><div className="small muted">🏪 {o.store_address}</div>
      <div className="sum big"><span>💵 {t('cash')}</span><span>{money(o.total)}</span></div><div className="sum"><span>{t('earnings')}</span><span>{money(o.courier_earning)}</span></div>
      {o.status === 'ready' && <button className="btn" onClick={() => act(() => post(`/courier/orders/${o.id}/status`, { status: 'on_the_way' }))}>{t('start')}</button>}
      {o.status === 'on_the_way' && <button className="btn" onClick={() => act(() => post(`/courier/orders/${o.id}/status`, { status: 'delivered' }))}>✓ {t('done')}</button>}
      {o.status !== 'ready' && o.status !== 'on_the_way' && <p className="muted small">…{t(o.status)}</p>}
    </div>) : <div className="center muted">{t('empty')}</div>)}
    {tab === 'available' && (av?.orders?.length ? av.orders.map((o) => <div key={o.id} className="card stack"><b>#{o.id} · {o.store_name}</b><div className="small">📍 {o.address_text}</div><div className="small">{t('earnings')}: {money(o.courier_earning)} · {t(o.status)}</div>
      <button className="btn sm" onClick={() => act(() => post(`/courier/orders/${o.id}/claim`))}>{t('claim')}</button></div>) : <div className="center muted">{t('empty')}</div>)}
    {tab === 'history' && (hist?.orders?.length ? hist.orders.map((o) => <div key={o.id} className="card line"><div className="grow"><b>#{o.id}</b> <span className="muted small">{o.store_name}</span></div><div>{money(o.courier_earning)}<div className={'pill ' + o.status}>{t(o.status)}</div></div></div>) : <div className="center muted">{t('empty')}</div>)}
    {tab === 'report' && rep?.totals && <div className="stats"><Stat label={t('history')} value={rep.totals.deliveries} /><Stat label={t('earnings')} value={money(rep.totals.earnings)} /><Stat label={t('cash')} value={money(rep.totals.cash_collected)} /><Stat label={t('outstanding')} value={money(rep.totals.cash_outstanding)} /></div>}
  </div>;
}
