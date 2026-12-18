import React from 'react';
import { Routes, Route, NavLink, Link, Navigate, useLocation } from 'react-router-dom';
import { Provider, useApp } from './ctx.jsx';
import Shop from './pages/Shop.jsx';
import Product from './pages/Product.jsx';
import { Cart, Orders, OrderDetail, Favorites, Profile } from './pages/Customer.jsx';
import Auth from './pages/Auth.jsx';
import Seller from './pages/Seller.jsx';
import Courier from './pages/Courier.jsx';
import Admin from './pages/Admin.jsx';
import { AdminLogin, AdminClaim } from './pages/AdminMore.jsx';
import Support from './pages/Support.jsx';

function Header() {
  const { lang, setLang, user, t, meta } = useApp();
  const home = user && user.role !== 'customer' ? `/${user.role}` : '/';
  const logout = useApp().logout;
  return (
    <header className="top">
      <Link to={home} className="brand"><span className="logo">MO</span> MARKET</Link>
      <div className="grow" />
      <div className="seg">{['tg', 'ru'].map((l) => <button key={l} className={lang === l ? 'on' : ''} onClick={() => setLang(l)}>{l.toUpperCase()}</button>)}</div>
      {!user && <Link className="btn sm" to="/login">{t('login')}</Link>}
      {user && user.role !== 'customer' && (user.role === 'admin' ? <button className="btn sm ghost" onClick={logout}>{user.name} ⎋</button> : <Link className="btn sm ghost" to="/profile">{user.name}</Link>)}
    </header>
  );
}

function BottomNav() {
  const { t, cartCount, user } = useApp();
  if (useLocation().pathname.startsWith('/admin') || (user && user.role !== 'customer')) return null;
  const items = [['/', '🏠', t('home')], ['/favorites', '♡', t('favorites')], ['/cart', '🛒', t('cart')], ['/orders', '📦', t('orders')], ['/profile', '👤', t('profile')]];
  return <nav className="bottom">{items.map(([to, ic, l]) => <NavLink key={to} to={to} end={to === '/'}><span className="ic">{ic}{to === '/cart' && cartCount > 0 && <b className="badge">{cartCount}</b>}</span>{l}</NavLink>)}</nav>;
}

export const Guard = ({ roles, children, login = '/login' }) => {
  const { user, ready } = useApp();
  const loc = useLocation();
  if (!ready) return <div className="center">…</div>;
  if (!user) return <Navigate to={login} state={{ from: loc.pathname }} replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to={user.role === 'customer' ? '/' : '/' + user.role} replace />;
  return children;
};

export default function App() {
  return (
    <Provider>
      <Inner />
    </Provider>
  );
}
function Inner() {
  const { toast } = useApp();
  return (
    <div className="app">
      <Header />
      <main>
        <Routes>
          <Route path="/" element={<Shop />} />
          <Route path="/product/:id" element={<Product />} />
          <Route path="/cart" element={<Guard roles={['customer']}><Cart /></Guard>} />
          <Route path="/favorites" element={<Guard roles={['customer']}><Favorites /></Guard>} />
          <Route path="/orders" element={<Guard roles={['customer']}><Orders /></Guard>} />
          <Route path="/orders/:id" element={<Guard roles={['customer']}><OrderDetail /></Guard>} />
          <Route path="/profile" element={<Guard><Profile /></Guard>} />
          <Route path="/login" element={<Auth />} />
          <Route path="/seller/*" element={<Guard roles={['seller']}><Seller /></Guard>} />
          <Route path="/courier/*" element={<Guard roles={['courier']}><Courier /></Guard>} />
          <Route path="/admin/login" element={<AdminLogin />} />
          <Route path="/admin/claim" element={<AdminClaim />} />
          <Route path="/admin/*" element={<Guard roles={['admin']} login="/admin/login"><Admin /></Guard>} />
          <Route path="/support" element={<Guard roles={['customer', 'seller', 'courier']}><Support /></Guard>} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
      <BottomNav />
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
