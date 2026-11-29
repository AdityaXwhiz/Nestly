import { Link, useLocation } from 'react-router-dom';
import { Compass, Sparkles, Heart, CalendarCheck, User } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import './BottomTabBar.css';

export function BottomTabBar() {
  const location = useLocation();
  const { isAuthenticated, openAuthModal } = useAuth();
  const path = location.pathname;

  return (
    <nav className="bottom-tab-bar" aria-label="Mobile navigation">
      <Link
        to="/"
        className={`bottom-tab-item ${path === '/' || path.startsWith('/properties') ? 'is-active' : ''}`}
      >
        <Compass size={20} aria-hidden="true" />
        <span>Explore</span>
      </Link>

      <Link
        to="/services"
        className={`bottom-tab-item ${path.startsWith('/services') ? 'is-active' : ''}`}
      >
        <Sparkles size={20} aria-hidden="true" />
        <span>Services</span>
      </Link>

      <Link
        to="/favorites"
        className={`bottom-tab-item ${path.startsWith('/favorites') ? 'is-active' : ''}`}
      >
        <Heart size={20} aria-hidden="true" />
        <span>Favourites</span>
      </Link>

      <Link
        to="/orders"
        className={`bottom-tab-item ${path.startsWith('/orders') ? 'is-active' : ''}`}
      >
        <CalendarCheck size={20} aria-hidden="true" />
        <span>Trips</span>
      </Link>

      {isAuthenticated ? (
        <Link
          to="/account"
          className={`bottom-tab-item ${path.startsWith('/account') ? 'is-active' : ''}`}
        >
          <User size={20} aria-hidden="true" />
          <span>Account</span>
        </Link>
      ) : (
        <button
          type="button"
          className="bottom-tab-item"
          onClick={() => openAuthModal({ mode: 'login' })}
        >
          <User size={20} aria-hidden="true" />
          <span>Log in</span>
        </button>
      )}
    </nav>
  );
}
