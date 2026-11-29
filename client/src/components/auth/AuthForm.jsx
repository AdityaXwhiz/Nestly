import { useEffect, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Button } from '../common/Button.jsx';
import './AuthForm.css';

const ROLE_OPTIONS = [
  {
    value: 'CUSTOMER',
    label: 'I want to book',
    description: 'Book venues and event services in one checkout',
  },
  {
    value: 'HOST',
    label: 'I want to host',
    description: 'List your villa, garden, banquet hall or resort',
  },
  {
    value: 'PROVIDER',
    label: 'I am a service provider',
    description: 'Offer catering, decor, photography, DJ and more',
  },
];

function mapAuthError(err, mode) {
  if (!err) return 'Something went wrong. Please try again.';
  if (err.status === 429) {
    if (err.retryAfterSeconds && Number.isFinite(err.retryAfterSeconds)) {
      return `Too many attempts. Please wait ${err.retryAfterSeconds} seconds and try again.`;
    }
    return 'Too many attempts. Please wait a minute and try again.';
  }
  if (mode === 'login' && (err.status === 401 || err.code === 'INVALID_CREDENTIALS')) {
    return 'Wrong email or password. Please check your details and try again.';
  }
  if (mode === 'register' && (err.status === 409 || err.code === 'EMAIL_TAKEN')) {
    return 'An account with this email already exists. Try logging in instead.';
  }
  if (err.code === 'ACCOUNT_SUSPENDED') {
    return 'Your account is currently suspended. Contact support for help.';
  }
  if (err.details?.fieldErrors) {
    const firstField = Object.values(err.details.fieldErrors).flat()[0];
    if (firstField) return firstField;
  }
  return err.message || 'Authentication failed. Please try again.';
}

/**
 * Shared Login / Sign up form used in both AuthModal and /login + /register routes.
 */
export function AuthForm({
  initialMode = 'login',
  initialRole = 'CUSTOMER',
  bannerMessage = null,
  onSuccess = null,
  idPrefix = 'auth',
}) {
  const { login, register } = useAuth();
  const { showToast } = useToast();

  const [mode, setMode] = useState(initialMode);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState(initialRole);
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setMode(initialMode);
    setFormError('');
    setFieldErrors({});
  }, [initialMode]);

  useEffect(() => {
    if (initialRole) setRole(initialRole);
  }, [initialRole]);

  const devDemo =
    import.meta.env.DEV && typeof __NESTLY_DEV_DEMO__ !== 'undefined' ? __NESTLY_DEV_DEMO__ : null;

  const validate = () => {
    const errors = {};
    if (mode === 'register' && fullName.trim().length < 2) {
      errors.fullName = 'Please enter your full name (at least 2 characters).';
    }
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      errors.email = 'Please enter a valid email address.';
    }
    if (!password || (mode === 'register' && password.length < 8)) {
      errors.password =
        mode === 'register'
          ? 'Password must be at least 8 characters.'
          : 'Please enter your password.';
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!validate()) return;

    setSubmitting(true);
    try {
      let signedInUser;
      if (mode === 'login') {
        signedInUser = await login({ email: email.trim(), password });
        showToast(
          signedInUser?.full_name
            ? `Welcome back, ${signedInUser.full_name.split(' ')[0]}!`
            : 'Signed in to Nestly',
          { variant: 'success' },
        );
      } else {
        signedInUser = await register({
          full_name: fullName.trim(),
          email: email.trim(),
          password,
          role,
        });
        showToast('Welcome to Nestly! Your account is ready.', { variant: 'success' });
      }
      onSuccess?.(signedInUser);
    } catch (err) {
      setFormError(mapAuthError(err, mode));
    } finally {
      setSubmitting(false);
    }
  };

  const fillDevAccount = (accountEmail) => {
    if (!devDemo) return;
    setMode('login');
    setEmail(accountEmail);
    setPassword(devDemo.password);
    setFieldErrors({});
    setFormError('');
  };

  return (
    <div>
      <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'login'}
          className={`auth-tab ${mode === 'login' ? 'is-active' : ''}`}
          onClick={() => {
            setMode('login');
            setFormError('');
            setFieldErrors({});
          }}
        >
          Log in
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'register'}
          className={`auth-tab ${mode === 'register' ? 'is-active' : ''}`}
          onClick={() => {
            setMode('register');
            setFormError('');
            setFieldErrors({});
          }}
        >
          Sign up
        </button>
      </div>

      {bannerMessage && (
        <div className="auth-banner auth-banner-info" role="status">
          {bannerMessage}
        </div>
      )}

      {formError && (
        <div className="auth-banner auth-banner-error" role="alert">
          {formError}
        </div>
      )}

      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        {mode === 'register' && (
          <div className="auth-field">
            <label htmlFor={`${idPrefix}-fullname`} className="auth-label">
              Full name
            </label>
            <input
              id={`${idPrefix}-fullname`}
              name="full_name"
              type="text"
              autoComplete="name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Aarav Sharma"
              className={`auth-input ${fieldErrors.fullName ? 'has-error' : ''}`}
              required
            />
            {fieldErrors.fullName && (
              <span className="auth-field-error">{fieldErrors.fullName}</span>
            )}
          </div>
        )}

        <div className="auth-field">
          <label htmlFor={`${idPrefix}-email`} className="auth-label">
            Email address
          </label>
          <input
            id={`${idPrefix}-email`}
            name="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className={`auth-input ${fieldErrors.email ? 'has-error' : ''}`}
            required
          />
          {fieldErrors.email && <span className="auth-field-error">{fieldErrors.email}</span>}
        </div>

        <div className="auth-field">
          <label htmlFor={`${idPrefix}-password`} className="auth-label">
            Password
          </label>
          <div className="auth-input-wrap">
            <input
              id={`${idPrefix}-password`}
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === 'register' ? 'At least 8 characters' : 'Enter your password'}
              className={`auth-input auth-input-password ${fieldErrors.password ? 'has-error' : ''}`}
              required
            />
            <button
              type="button"
              className="auth-pw-toggle"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}
            >
              {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
            </button>
          </div>
          {fieldErrors.password && (
            <span className="auth-field-error">{fieldErrors.password}</span>
          )}
        </div>

        {mode === 'register' && (
          <fieldset className="auth-role-grid">
            <legend className="auth-label" style={{ marginBottom: '0.35rem' }}>
              How will you use Nestly?
            </legend>
            {ROLE_OPTIONS.map((opt) => {
              const radioId = `${idPrefix}-role-${opt.value.toLowerCase()}`;
              return (
                <div
                  key={opt.value}
                  className={`auth-role-option ${role === opt.value ? 'is-selected' : ''}`}
                >
                  <input
                    id={radioId}
                    type="radio"
                    name={`${idPrefix}-role`}
                    value={opt.value}
                    checked={role === opt.value}
                    onChange={() => setRole(opt.value)}
                  />
                  <label htmlFor={radioId} style={{ cursor: 'pointer', flex: 1 }}>
                    {opt.label}
                    <span className="auth-role-desc" style={{ display: 'block', fontWeight: 400 }}>
                      {opt.description}
                    </span>
                  </label>
                </div>
              );
            })}
          </fieldset>
        )}

        <Button type="submit" variant="coral" fullWidth loading={submitting}>
          {mode === 'login' ? 'Log in' : 'Create account'}
        </Button>
      </form>

      {devDemo && (
        <div className="auth-dev-quickfill" data-testid="dev-demo-quickfill">
          <p className="auth-dev-label">Local dev demo accounts (1-click fill)</p>
          <div className="auth-dev-chips">
            {(devDemo.accounts || []).map((acc) => (
              <button
                key={acc.email}
                type="button"
                className="auth-dev-chip"
                onClick={() => fillDevAccount(acc.email)}
              >
                {acc.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
