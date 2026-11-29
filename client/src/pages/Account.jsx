import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  User,
  Lock,
  Bell,
  CalendarCheck,
  Heart,
  Upload,
  Trash2,
  Eye,
  EyeOff,
  CheckCheck,
  LayoutDashboard,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { usersApi } from '../api/users.js';
import { authApi } from '../api/auth.js';
import { notificationsApi } from '../api/notifications.js';
import { setStoredToken } from '../api/client.js';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { Avatar } from '../components/common/Avatar.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { Button } from '../components/common/Button.jsx';
import { ConfirmModal } from '../components/common/ConfirmModal.jsx';
import { Skeleton } from '../components/common/Skeleton.jsx';
import { ErrorMessage } from '../components/common/ErrorMessage.jsx';
import { formatDate } from '../utils/date.js';
import './Account.css';

const NOTIFICATION_LABELS = {
  'order.confirmed': 'Booking confirmed',
  'order.cancelled': 'Booking cancelled',
  'payment.failed': 'Payment failed',
  'payment.refund_required': 'Refund initiated',
  'payment.refunded': 'Refund completed',
  'review.created': 'New review received',
};

const ALLOWED_AVATAR_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

export function Account() {
  useDocumentTitle('Account');
  const { user, setUser, refreshUser } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const location = useLocation();
  const fileInputRef = useRef(null);

  // Profile form state
  const [fullName, setFullName] = useState(user?.full_name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState(null);
  const [removeAvatarConfirmOpen, setRemoveAvatarConfirmOpen] = useState(false);
  const [profileError, setProfileError] = useState('');

  // Change password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [savingPw, setSavingPw] = useState(false);
  const [pwError, setPwError] = useState('');

  useEffect(() => {
    setFullName(user?.full_name || '');
    setPhone(user?.phone || '');
  }, [user?.full_name, user?.phone]);

  useEffect(() => {
    if (location.hash === '#notifications') {
      const el = document.getElementById('notifications');
      if (el) el.scrollIntoView({ behavior: 'smooth' });
    }
  }, [location.hash]);

  useEffect(() => {
    return () => {
      if (avatarPreviewUrl) URL.revokeObjectURL(avatarPreviewUrl);
    };
  }, [avatarPreviewUrl]);

  const {
    data: notifData,
    isLoading: notifLoading,
    isError: notifError,
    refetch: refetchNotifs,
  } = useQuery({
    queryKey: ['notifications', 'list'],
    queryFn: () => notificationsApi.list({ limit: 25 }),
  });

  const notifications = notifData?.notifications || [];
  const unreadCount = Number(notifData?.unread_count || 0);

  const handleProfileSave = async (e) => {
    e.preventDefault();
    setProfileError('');
    if (fullName.trim().length < 2) {
      setProfileError('Full name must be at least 2 characters.');
      return;
    }

    setSavingProfile(true);
    try {
      const updated = await usersApi.updateMe({
        full_name: fullName.trim(),
        phone: phone.trim() || null,
      });
      setUser(updated);
      showToast('Profile updated.', { variant: 'success' });
    } catch (err) {
      setProfileError(err?.message || 'Could not update profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAvatarFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!ALLOWED_AVATAR_TYPES.has(file.type)) {
      showToast('Please choose a JPEG, PNG, or WebP image.', { variant: 'error' });
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      showToast('Profile photo must be under 5 MB.', { variant: 'error' });
      return;
    }

    const localObjectUrl =
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(file)
        : null;
    if (localObjectUrl) {
      setAvatarPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return localObjectUrl;
      });
    }

    setUploadingAvatar(true);
    try {
      const { upload_id, upload_url } = await usersApi.requestAvatarUploadUrl({
        content_type: file.type,
        size_bytes: file.size,
      });

      const putRes = await fetch(upload_url, {
        method: 'PUT',
        headers: { 'Content-Type': file.type },
        body: file,
      });
      if (!putRes.ok) {
        throw new Error('Image upload failed. Please try again.');
      }

      const confirmed = await usersApi.confirmAvatarUpload({ upload_id });
      if (confirmed?.user) {
        setUser(confirmed.user);
      } else {
        await refreshUser();
      }
      setAvatarPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      showToast('Profile photo updated.', { variant: 'success' });
    } catch (err) {
      setAvatarPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      showToast(err?.message || 'Could not upload profile photo.', { variant: 'error' });
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleAvatarRemove = async () => {
    setUploadingAvatar(true);
    try {
      const updated = await usersApi.deleteAvatar();
      setUser(updated);
      setRemoveAvatarConfirmOpen(false);
      showToast('Profile photo removed.', { variant: 'info' });
    } catch (err) {
      showToast(err?.message || 'Could not remove photo.', { variant: 'error' });
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handlePasswordChange = async (e) => {
    e.preventDefault();
    setPwError('');

    if (!currentPassword) {
      setPwError('Enter your current password.');
      return;
    }
    if (newPassword.length < 8) {
      setPwError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError('New password and confirmation do not match.');
      return;
    }

    setSavingPw(true);
    try {
      const res = await authApi.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      if (res?.accessToken) {
        setStoredToken(res.accessToken);
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      showToast('Password changed. Other devices have been signed out.', { variant: 'success' });
    } catch (err) {
      setPwError(err?.message || 'Could not change password.');
    } finally {
      setSavingPw(false);
    }
  };

  const handleMarkRead = async (id) => {
    try {
      await notificationsApi.markRead(id);
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    } catch {
      showToast('Could not mark notification as read.', { variant: 'error' });
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await notificationsApi.markAllRead();
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      showToast('All notifications marked as read.', { variant: 'success' });
    } catch {
      showToast('Could not update notifications.', { variant: 'error' });
    }
  };

  return (
    <div className="container account-page">
      <div className="account-header">
        <h1 className="account-title">Account</h1>
        <p className="account-sub">
          Manage your profile, security settings and booking notifications.
        </p>
      </div>

      <div className="account-grid">
        {/* Left column: Profile & Password */}
        <div className="account-stack">
          <section className="account-card" aria-labelledby="account-profile-heading">
            <div className="account-card-head">
              <h2 id="account-profile-heading" className="account-card-title">
                <User size={19} aria-hidden="true" />
                Profile details
              </h2>
              <Badge variant="teal">{user?.role || 'MEMBER'}</Badge>
            </div>

            <div className="account-avatar-row">
              <Avatar
                src={avatarPreviewUrl || user?.avatar_url}
                name={user?.full_name || 'Nestly Member'}
                size="xl"
              />
              <div className="account-avatar-actions">
                <div className="account-avatar-btns">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleAvatarFileChange}
                    style={{ display: 'none' }}
                    aria-label="Upload profile photo"
                  />
                  <Button
                    variant="secondary"
                    className="btn-sm"
                    loading={uploadingAvatar}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={14} aria-hidden="true" />
                    <span>{user?.avatar_url ? 'Change photo' : 'Upload photo'}</span>
                  </Button>
                  {user?.avatar_url && (
                    <Button
                      variant="ghost"
                      className="btn-sm"
                      disabled={uploadingAvatar}
                      onClick={() => setRemoveAvatarConfirmOpen(true)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      <span>Remove</span>
                    </Button>
                  )}
                </div>
                <p className="account-avatar-hint">
                  {uploadingAvatar
                    ? 'Uploading previewed photo…'
                    : 'JPEG, PNG or WebP up to 5 MB (instant crop-free preview).'}
                </p>
              </div>
            </div>

            {profileError && (
              <div className="auth-banner auth-banner-error" role="alert">
                {profileError}
              </div>
            )}

            <form className="account-form" onSubmit={handleProfileSave}>
              <div className="account-form-row">
                <div className="auth-field">
                  <label htmlFor="acc-fullname" className="auth-label">
                    Full name
                  </label>
                  <input
                    id="acc-fullname"
                    type="text"
                    className="auth-input"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                  />
                </div>

                <div className="auth-field">
                  <label htmlFor="acc-phone" className="auth-label">
                    Phone number
                  </label>
                  <input
                    id="acc-phone"
                    type="tel"
                    className="auth-input"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98765 43210"
                  />
                </div>
              </div>

              <div className="auth-field">
                <label htmlFor="acc-email" className="auth-label">
                  Email address
                </label>
                <input
                  id="acc-email"
                  type="email"
                  className="auth-input account-readonly"
                  value={user?.email || ''}
                  readOnly
                />
                {user?.created_at && (
                  <span className="account-member-since">
                    Member since {formatDate(user.created_at)}
                  </span>
                )}
              </div>

              <div>
                <Button type="submit" variant="teal" loading={savingProfile}>
                  Save profile
                </Button>
              </div>
            </form>
          </section>

          <section className="account-card" aria-labelledby="account-security-heading">
            <div className="account-card-head">
              <h2 id="account-security-heading" className="account-card-title">
                <Lock size={19} aria-hidden="true" />
                Change password
              </h2>
            </div>

            {pwError && (
              <div className="auth-banner auth-banner-error" role="alert">
                {pwError}
              </div>
            )}

            <form className="account-form" onSubmit={handlePasswordChange}>
              <div className="auth-field">
                <label htmlFor="acc-cur-pw" className="auth-label">
                  Current password
                </label>
                <div className="auth-input-wrap">
                  <input
                    id="acc-cur-pw"
                    type={showPw ? 'text' : 'password'}
                    autoComplete="current-password"
                    className="auth-input auth-input-password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    className="auth-pw-toggle"
                    onClick={() => setShowPw((s) => !s)}
                    aria-label={showPw ? 'Hide passwords' : 'Show passwords'}
                  >
                    {showPw ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                  </button>
                </div>
              </div>

              <div className="account-form-row">
                <div className="auth-field">
                  <label htmlFor="acc-new-pw" className="auth-label">
                    New password
                  </label>
                  <input
                    id="acc-new-pw"
                    type={showPw ? 'text' : 'password'}
                    autoComplete="new-password"
                    className="auth-input"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="At least 8 characters"
                    required
                  />
                </div>
                <div className="auth-field">
                  <label htmlFor="acc-confirm-pw" className="auth-label">
                    Confirm new password
                  </label>
                  <input
                    id="acc-confirm-pw"
                    type={showPw ? 'text' : 'password'}
                    autoComplete="new-password"
                    className="auth-input"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div>
                <Button type="submit" variant="primary" loading={savingPw}>
                  Update password
                </Button>
              </div>
            </form>
          </section>
        </div>

        {/* Right column: Quick Links & Notifications */}
        <div className="account-stack">
          <section className="account-card" aria-label="Quick links">
            <h2 className="account-card-title" style={{ marginBottom: '1rem' }}>
              Quick links
            </h2>
            <div className="account-quick-links">
              <Link to="/orders" className="account-quick-card">
                <span className="account-quick-icon" aria-hidden="true">
                  <CalendarCheck size={19} />
                </span>
                <div>
                  <div className="account-quick-title">Trips</div>
                  <div className="account-quick-desc">View bookings &amp; receipts</div>
                </div>
              </Link>

              <Link to="/favorites" className="account-quick-card">
                <span className="account-quick-icon" aria-hidden="true">
                  <Heart size={19} />
                </span>
                <div>
                  <div className="account-quick-title">Favourites</div>
                  <div className="account-quick-desc">Saved venues &amp; services</div>
                </div>
              </Link>

              {user?.role === 'HOST' && (
                <Link to="/host/properties" className="account-quick-card">
                  <span className="account-quick-icon" aria-hidden="true">
                    <LayoutDashboard size={19} />
                  </span>
                  <div>
                    <div className="account-quick-title">Host dashboard</div>
                    <div className="account-quick-desc">Manage your venues</div>
                  </div>
                </Link>
              )}

              {user?.role === 'PROVIDER' && (
                <Link to="/provider/services" className="account-quick-card">
                  <span className="account-quick-icon" aria-hidden="true">
                    <LayoutDashboard size={19} />
                  </span>
                  <div>
                    <div className="account-quick-title">Provider dashboard</div>
                    <div className="account-quick-desc">Manage your services</div>
                  </div>
                </Link>
              )}

              {user?.role === 'ADMIN' && (
                <Link to="/admin" className="account-quick-card">
                  <span className="account-quick-icon" aria-hidden="true">
                    <LayoutDashboard size={19} />
                  </span>
                  <div>
                    <div className="account-quick-title">Admin console</div>
                    <div className="account-quick-desc">Moderation, orders &amp; audit logs</div>
                  </div>
                </Link>
              )}
            </div>
          </section>

          <section
            id="notifications"
            className="account-card"
            aria-labelledby="account-notif-heading"
          >
            <div className="account-card-head">
              <h2 id="account-notif-heading" className="account-card-title">
                <Bell size={19} aria-hidden="true" />
                Notifications
                {unreadCount > 0 && <Badge variant="coral">{unreadCount} unread</Badge>}
              </h2>
              {unreadCount > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={handleMarkAllRead}
                >
                  <CheckCheck size={15} aria-hidden="true" />
                  <span>Mark all read</span>
                </button>
              )}
            </div>

            {notifError ? (
              <ErrorMessage
                message="Unable to load your notifications right now."
                onRetry={refetchNotifs}
              />
            ) : notifLoading ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                <Skeleton variant="text" height={48} />
                <Skeleton variant="text" height={48} />
              </div>
            ) : notifications.length === 0 ? (
              <p className="account-sub">
                You are all caught up. Booking confirmations, refunds and review updates will appear
                here.
              </p>
            ) : (
              <ul className="notif-list">
                {notifications.map((n) => (
                  <li key={n.id} className={`notif-item ${!n.is_read ? 'is-unread' : ''}`}>
                    <div>
                      <div className="notif-title">
                        {NOTIFICATION_LABELS[n.event_type] || n.event_type}
                      </div>
                      <div className="notif-meta">
                        {formatDate(n.created_at)}
                        {n.payload?.orderId ? ` · Order ${String(n.payload.orderId).slice(0, 8)}` : ''}
                      </div>
                    </div>
                    {!n.is_read && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => handleMarkRead(n.id)}
                      >
                        Mark read
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      <ConfirmModal
        isOpen={removeAvatarConfirmOpen}
        onClose={() => setRemoveAvatarConfirmOpen(false)}
        onConfirm={handleAvatarRemove}
        title="Remove profile photo?"
        description="Your initials will be shown instead until you upload a new photo."
        confirmLabel="Remove photo"
        confirmVariant="danger"
        loading={uploadingAvatar}
      />
    </div>
  );
}
