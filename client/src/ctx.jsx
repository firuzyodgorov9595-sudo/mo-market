import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { get, patch, setToken } from './api.js';
import { getLang, setLang as persistLang, makeT } from './i18n.js';

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

export function Provider({ children }) {
  const [lang, setLangState] = useState(getLang());
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);
  const [meta, setMeta] = useState(null);
  const [cartCount, setCartCount] = useState(0);
  const [favs, setFavs] = useState([]);
  const [toast, setToast] = useState('');

  const flash = useCallback((m) => { setToast(m); setTimeout(() => setToast(''), 2500); }, []);
  const refreshCart = useCallback(async () => {
    try { const c = await get('/cart'); setCartCount(c.items.reduce((a, i) => a + i.qty, 0)); } catch { setCartCount(0); }
  }, []);
  const refreshFavs = useCallback(async () => { try { setFavs((await get('/favorites/ids')).ids); } catch { setFavs([]); } }, []);

  useEffect(() => { get('/meta').then(setMeta).catch(() => {}); }, []);
  useEffect(() => {
    (async () => {
      try { const { user } = await get('/auth/me'); setUser(user); } catch { setToken(''); }
      setReady(true);
    })();
  }, []);
  useEffect(() => { if (user?.role === 'customer') { refreshCart(); refreshFavs(); } else { setCartCount(0); setFavs([]); } }, [user, refreshCart, refreshFavs]);

  const setLang = (l) => { persistLang(l); setLangState(l); if (user) patch('/auth/me', { lang: l }).catch(() => {}); };
  const login = (token, u) => { setToken(token); setUser(u); };
  const logout = () => { setToken(''); setUser(null); };
  const t = makeT(lang);
  const nm = (o, f = 'name') => o?.[`${f}_${lang}`] ?? o?.[f] ?? '';
  return <Ctx.Provider value={{ lang, setLang, t, nm, user, setUser, ready, meta, login, logout, cartCount, refreshCart, favs, refreshFavs, flash, toast }}>{children}</Ctx.Provider>;
}
