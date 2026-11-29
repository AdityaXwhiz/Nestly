import { useEffect } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { AuthForm } from '../components/auth/AuthForm.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import '../components/auth/AuthForm.css';

export function Register() {
  useDocumentTitle('Sign up');
  const { isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const initialRole = ['CUSTOMER', 'HOST', 'PROVIDER'].includes(searchParams.get('role'))
    ? searchParams.get('role')
    : 'CUSTOMER';

  const fromPath = location.state?.from?.pathname
    ? `${location.state.from.pathname}${location.state.from.search || ''}`
    : '/';

  useEffect(() => {
    if (isAuthenticated) {
      navigate(fromPath, { replace: true });
    }
  }, [isAuthenticated, navigate, fromPath]);

  return (
    <div className="container">
      <div className="auth-page-shell">
        <h1 className="auth-page-heading">Create your Nestly account</h1>
        <p className="auth-page-sub">
          Book venues and event services in a single checkout, or start hosting.
        </p>
        <AuthForm
          initialMode="register"
          initialRole={initialRole}
          idPrefix="page-register"
          onSuccess={() => navigate(fromPath, { replace: true })}
        />
      </div>
    </div>
  );
}
