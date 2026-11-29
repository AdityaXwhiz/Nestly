import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Compass,
  Building2,
  Sparkles,
  Package,
  Menu,
  CalendarCheck,
  Heart,
  User,
  LayoutDashboard,
  Bell,
  MessageSquare,
  LogOut,
  LogIn,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useRealtime } from '../../context/RealtimeContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { notificationsApi } from '../../api/notifications.js';
import { NestlyLogo } from '../common/NestlyLogo.jsx';
import { Avatar } from '../common/Avatar.jsx';
import { SearchBar } from '../search/SearchBar.jsx';
import { EventPlanTrigger } from '../event-plan/EventPlanDrawer.jsx';
import './Header.css';

export function Header({ isScrolled = false }) {
  const { isAuthenticated, user, logout, openAuthModal } = useAuth();
  const { unreadMessagesCount } = useRealtime();
  const { showToast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);

  const { data: notifSummary } = useQuery({
    queryKey: ['notifications', 'unread-count'],
    queryFn: () => notificationsApi.list({ unread_only: true, limit: 1 }),
    enabled: isAuthenticated,
    staleTime: 30_000,
  });

  const unreadCount = Number(notifSummary?.unread_count || 0);
  const hasAnyUnread = unreadCount > 0 || unreadMessagesCount > 0;

  // Close menu on route change
  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname, location.hash]);

  // Close menu on outside click or Escape
  useEffect(() => {
    if (!menuOpen) return undefined;
    const onPointerDown = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const handleLogout = async () => {
    setMenuOpen(false);
    await logout();
    showToast('You have signed out.', { variant: 'info' });
    navigate('/');
  };

  const handleBecomeHost = () => {
    if (isAuthenticated && user?.role === 'HOST') {
      navigate('/host/properties');
      return;
    }
    if (isAuthenticated && user?.role === 'PROVIDER') {
      navigate('/provider/services');
      return;
    }
    if (isAuthenticated && user?.role === 'ADMIN') {
      navigate('/admin');
      return;
    }
    if (!isAuthenticated) {
      openAuthModal({ mode: 'register', defaultRole: 'HOST' });
      return;
    }
    navigate('/how-it-works');
  };

  const isHome = location.pathname === '/';
  const isPackagesHash = isHome && location.hash === '#packages';
  const showCompactSearchInHeader = isHome && isScrolled;

  const displayName = user?.full_name?.trim() || 'Nestly Member';
  const roleLabel =
    user?.role === 'HOST'
      ? 'Venue Host'
      : user?.role === 'PROVIDER'
        ? 'Service Provider'
        : user?.role === 'ADMIN'
          ? 'Administrator'
          : 'Member';

  return (
    <header className={`site-header ${isScrolled ? 'is-scrolled' : ''}`}>
      <div className="container header-inner">
        {/* Left: Nestly wordmark */}
        <Link to="/" className="header-brand" aria-label="Nestly home">
          <NestlyLogo size="md" />
        </Link>

        {/* Centre: Tab switcher OR compact search pill on scroll */}
        <div className="header-center">
          {showCompactSearchInHeader ? (
            <div className="header-compact-search">
              <SearchBar compact />
            </div>
          ) : (
            <nav className="header-tabs" aria-label="Primary sections">
              <Link
                to="/"
                className={`header-tab ${isHome && !isPackagesHash ? 'is-active' : ''}`}
              >
                <Compass size={17} aria-hidden="true" />
                <span>All</span>
              </Link>
              <Link
                to="/properties"
                className={`header-tab ${location.pathname.startsWith('/properties') ? 'is-active' : ''}`}
              >
                <Building2 size={17} aria-hidden="true" />
                <span>Venues</span>
              </Link>
              <Link
                to="/services"
                className={`header-tab ${location.pathname.startsWith('/services') ? 'is-active' : ''}`}
              >
                <Sparkles size={17} aria-hidden="true" />
                <span>Services</span>
                <span className="header-tab-services-dot" aria-hidden="true" />
              </Link>
              <Link
                to="/#packages"
                className={`header-tab ${isPackagesHash ? 'is-active' : ''}`}
              >
                <Package size={17} aria-hidden="true" />
                <span>Packages</span>
              </Link>
            </nav>
          )}
        </div>

        {/* Right: Your event plan + Become a host + Avatar circle + Menu button */}
        <div className="header-right">
          <EventPlanTrigger />

          <button type="button" className="header-host-cta" onClick={handleBecomeHost}>
            {user?.role === 'HOST'
              ? 'Host dashboard'
              : user?.role === 'PROVIDER'
                ? 'Provider dashboard'
                : user?.role === 'ADMIN'
                  ? 'Admin console'
                  : 'Become a host'}
          </button>

          <div className="header-account-controls" ref={menuRef}>
            <button
              type="button"
              className="header-avatar-btn"
              onClick={() => {
                if (isAuthenticated) {
                  setMenuOpen((o) => !o);
                } else {
                  openAuthModal({ mode: 'login' });
                }
              }}
              aria-label={isAuthenticated ? `${displayName} account menu` : 'Log in to your account'}
            >
              <Avatar
                src={isAuthenticated ? user?.avatar_url : null}
                name={isAuthenticated ? displayName : ''}
                size="sm"
              />
              {isAuthenticated && hasAnyUnread && (
                <span className="header-unread-dot" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              className="header-menu-btn"
              onClick={() => setMenuOpen((o) => !o)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label="Open navigation menu"
            >
              <Menu size={18} aria-hidden="true" />
            </button>

            {menuOpen && (
              <div className="header-dropdown" role="menu" aria-label="Account menu">
                {isAuthenticated ? (
                  <>
                    <div className="header-dropdown-greeting">
                      <span className="header-dropdown-name">{displayName}</span>
                      <span className="header-dropdown-role">{roleLabel}</span>
                    </div>

                    <Link to="/messages" className="header-dropdown-item" role="menuitem">
                      <span className="header-dropdown-item-left">
                        <MessageSquare size={16} aria-hidden="true" />
                        <span>Messages</span>
                      </span>
                      {unreadMessagesCount > 0 && (
                        <span className="header-unread-badge" aria-label={`${unreadMessagesCount} unread messages`}>
                          {unreadMessagesCount}
                        </span>
                      )}
                    </Link>

                    <Link to="/orders" className="header-dropdown-item" role="menuitem">
                      <span className="header-dropdown-item-left">
                        <CalendarCheck size={16} aria-hidden="true" />
                        <span>Trips</span>
                      </span>
                    </Link>

                    <Link to="/favorites" className="header-dropdown-item" role="menuitem">
                      <span className="header-dropdown-item-left">
                        <Heart size={16} aria-hidden="true" />
                        <span>Favourites</span>
                      </span>
                    </Link>

                    <Link to="/account" className="header-dropdown-item" role="menuitem">
                      <span className="header-dropdown-item-left">
                        <User size={16} aria-hidden="true" />
                        <span>Account</span>
                      </span>
                    </Link>

                    {user?.role === 'HOST' && (
                      <Link to="/host/properties" className="header-dropdown-item" role="menuitem">
                        <span className="header-dropdown-item-left">
                          <LayoutDashboard size={16} aria-hidden="true" />
                          <span>Host dashboard</span>
                        </span>
                      </Link>
                    )}

                    {user?.role === 'PROVIDER' && (
                      <Link to="/provider/services" className="header-dropdown-item" role="menuitem">
                        <span className="header-dropdown-item-left">
                          <LayoutDashboard size={16} aria-hidden="true" />
                          <span>Provider dashboard</span>
                        </span>
                      </Link>
                    )}

                    {user?.role === 'ADMIN' && (
                      <Link to="/admin" className="header-dropdown-item" role="menuitem">
                        <span className="header-dropdown-item-left">
                          <LayoutDashboard size={16} aria-hidden="true" />
                          <span>Admin console</span>
                        </span>
                      </Link>
                    )}

                    <Link to="/account#notifications" className="header-dropdown-item" role="menuitem">
                      <span className="header-dropdown-item-left">
                        <Bell size={16} aria-hidden="true" />
                        <span>Notifications</span>
                      </span>
                      {unreadCount > 0 && (
                        <span className="header-dropdown-count">{unreadCount}</span>
                      )}
                    </Link>

                    <div className="header-dropdown-sep" role="separator" />

                    <button
                      type="button"
                      className="header-dropdown-item header-dropdown-danger"
                      role="menuitem"
                      onClick={handleLogout}
                    >
                      <span className="header-dropdown-item-left">
                        <LogOut size={16} aria-hidden="true" />
                        <span>Sign out</span>
                      </span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="header-dropdown-item"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        openAuthModal({ mode: 'login' });
                      }}
                    >
                      <span className="header-dropdown-item-left">
                        <LogIn size={16} aria-hidden="true" />
                        <span>Log in</span>
                      </span>
                    </button>

                    <button
                      type="button"
                      className="header-dropdown-item"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        openAuthModal({ mode: 'register' });
                      }}
                    >
                      <span className="header-dropdown-item-left">
                        <UserPlus size={16} aria-hidden="true" />
                        <span>Sign up</span>
                      </span>
                    </button>

                    <div className="header-dropdown-sep" role="separator" />

                    <button
                      type="button"
                      className="header-dropdown-item"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        openAuthModal({ mode: 'register', defaultRole: 'HOST' });
                      }}
                    >
                      <span className="header-dropdown-item-left">
                        <Building2 size={16} aria-hidden="true" />
                        <span>Become a host</span>
                      </span>
                    </button>

                    <Link to="/help" className="header-dropdown-item" role="menuitem">
                      <span className="header-dropdown-item-left">
                        <Compass size={16} aria-hidden="true" />
                        <span>Help centre</span>
                      </span>
                    </Link>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
