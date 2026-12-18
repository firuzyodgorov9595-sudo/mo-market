let token = localStorage.getItem('mo_token') || '';
export const setToken = (t) => { token = t || ''; t ? localStorage.setItem('mo_token', t) : localStorage.removeItem('mo_token'); };
export async function api(method, path, body) {
  const res = await fetch('/api' + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null; try { data = await res.json(); } catch {}
  if (!res.ok) { const e = new Error(data?.error || 'error'); e.status = res.status; throw e; }
  return data;
}
export const get = (p) => api('GET', p);
export const post = (p, b = {}) => api('POST', p, b);
export const patch = (p, b) => api('PATCH', p, b);
export const put = (p, b) => api('PUT', p, b);
export const del = (p) => api('DELETE', p);
export async function uploadImage(file) {
  const res = await fetch('/api/upload', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': file.type || 'application/octet-stream' }, body: file });
  const d = await res.json(); if (!res.ok) throw new Error(d.error); return d;
}
export async function download(path, filename) {
  const res = await fetch('/api' + path, { headers: { authorization: 'Bearer ' + token } });
  if (!res.ok) { let d = null; try { d = await res.json(); } catch {} throw new Error(d?.error || 'error'); }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
}
