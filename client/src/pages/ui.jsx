import React, { useEffect, useState, useCallback } from 'react';
import { get } from '../api.js';

export function useLoad(path, deps = []) {
  const [data, setData] = useState(null);
  const reload = useCallback(() => get(path).then(setData).catch(() => setData({})), [path]);
  useEffect(() => { reload(); }, [reload, ...deps]);
  return [data, reload];
}
export function Tabs({ tabs, cur, set }) {
  return <div className="tabs">{tabs.map(([k, l]) => <button key={k} className={cur === k ? 'on' : ''} onClick={() => set(k)}>{l}</button>)}</div>;
}
export const Stat = ({ label, value }) => <div className="stat"><div className="muted small">{label}</div><b>{value}</b></div>;
export function Table({ cols, rows }) {
  return <div className="tscroll"><table><thead><tr>{cols.map((c) => <th key={c[0]}>{c[0]}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={r.id ?? i}>{cols.map((c) => <td key={c[0]}>{c[1](r)}</td>)}</tr>)}</tbody></table></div>;
}
