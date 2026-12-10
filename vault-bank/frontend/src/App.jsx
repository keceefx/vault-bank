import { useCallback, useEffect, useState } from 'react';
import { api, setUnauthorizedHandler } from './api';
import { SHOW_DEMO_NOTICE } from './utils';
import Header, { Logo } from './components/Header';
import Auth from './pages/Auth';
import Dashboard from './pages/Dashboard';
import AdminPanel from './pages/AdminPanel';

export default function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(() => Boolean(localStorage.getItem('token')));

  const logout = useCallback(() => {
    localStorage.removeItem('token');
    setUser(null);
  }, []);

  // If a saved login exists, check it is still valid.
  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (!localStorage.getItem('token')) return;
    api('/me')
      .then((d) => setUser(d.user))
      .catch(() => logout())
      .finally(() => setLoading(false));
  }, [logout]);

  function onLogin({ token, user }) {
    localStorage.setItem('token', token);
    setUser(user);
  }

  let page;
  if (loading) {
    page = (
      <div className="splash">
        <Logo size={60} />
      </div>
    );
  } else if (!user) {
    page = <Auth onLogin={onLogin} />;
  } else if (user.role === 'admin') {
    page = (
      <>
        <Header user={user} onLogout={logout} />
        <main className="container">
          <AdminPanel />
        </main>
      </>
    );
  } else {
    page = <Dashboard onLogout={logout} />;
  }

  return (
    <>
      {SHOW_DEMO_NOTICE && (
        <div className="demo-banner">Demo app · Fake money only · Nothing here is real</div>
      )}
      {page}
    </>
  );
}
