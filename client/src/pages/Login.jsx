import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { AuthForm } from '../components/auth/AuthForm.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import '../components/auth/AuthForm.css';

export function Login() {
  useDocumentTitle('Log in');
  const { isAuthenticated, sessionExpiredMessage, clearSessionExpired } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const fromPath = location.state?.from?.pathname
    ? `${location.state.from.pathname}${location.state.from.search || ''}`
    : '/';

  useEffect(() => {
    if (isAuthenticated) {
      navigate(fromPath, { replace: true });
    }
  }, [isAuthenticated, navigate, fromPath]);

  const banner = sessionExpiredMessage || location.state?.message || null;

  return (
    <div className="container">
      <div className="auth-page-shell">
        <h1 className="auth-page-heading">Log in or sign up</h1>
        <p className="auth-page-sub">
          Access your bookings, saved favourites and event plans on Nestly.
        </p>
        <AuthForm
          initialMode="login"
          bannerMessage={banner}
          idPrefix="page-login"
          onSuccess={() => {
            clearSessionExpired?.();
            navigate(fromPath, { replace: true });
          }}
        />
      </div>
    </div>
  );
}
