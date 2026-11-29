import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Sparkles,
  CalendarCheck,
  Briefcase,
  Plus,
  Edit3,
  Images,
  Power,
  Upload,
  Star,
  Trash2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { servicesApi } from '../api/services.js';
import { providerApi } from '../api/provider.js';
import { useToast } from '../context/ToastContext.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { formatMoney } from '../utils/money.js';
import { formatDateRange } from '../utils/date.js';
import { SERVICE_CATEGORIES, getServiceCategoryMeta } from '../utils/catalog.js';
import { uploadFileWithProgress } from '../utils/upload.js';
import { getFriendlyErrorMessage } from '../utils/errors.js';
import { ResponsiveImage } from '../components/common/ResponsiveImage.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { Button } from '../components/common/Button.jsx';
import { Chip } from '../components/common/Chip.jsx';
import { Rating } from '../components/common/Rating.jsx';
import { Modal } from '../components/common/Modal.jsx';
import { ConfirmModal } from '../components/common/ConfirmModal.jsx';
import { Skeleton } from '../components/common/Skeleton.jsx';
import { EmptyState } from '../components/common/EmptyState.jsx';
import { ErrorMessage } from '../components/common/ErrorMessage.jsx';
import './ProviderServices.css';

const EMPTY_SERVICE_FORM = {
  id: null,
  title: '',
  description: '',
  category: 'catering',
  kind: 'exclusive',
  price_major: 15000,
  capacity: 25,
  duration_minutes: 360,
  included_items_text: '',
  status: 'ACTIVE',
};

export function ProviderServices() {
  useDocumentTitle('Provider Dashboard');
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const fileInputRef = useRef(null);

  const [activeTab, setActiveTab] = useState('SERVICES');
  const [ordersStatusFilter, setOrdersStatusFilter] = useState('');
  const [ordersPage, setOrdersPage] = useState(1);

  // Profile create/edit form
  const [profileForm, setProfileForm] = useState({ business_name: '', bio: '' });
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState('');

  // Service create/edit modal
  const [serviceModalOpen, setServiceModalOpen] = useState(false);
  const [serviceForm, setServiceForm] = useState(EMPTY_SERVICE_FORM);
  const [savingService, setSavingService] = useState(false);
  const [serviceError, setServiceError] = useState('');

  // Service photo manager modal
  const [photoServiceId, setPhotoServiceId] = useState(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [photoError, setPhotoError] = useState('');
  const [pendingDeleteImage, setPendingDeleteImage] = useState(null);
  const [deletingImage, setDeletingImage] = useState(false);

  // Status toggle confirmation
  const [pendingStatusToggle, setPendingStatusToggle] = useState(null);
  const [togglingStatus, setTogglingStatus] = useState(false);

  const {
    data: providerProfile,
    isLoading: isProfileLoading,
    isError: isProfileError,
    error: profileQueryErr,
    refetch: refetchProfile,
  } = useQuery({
    queryKey: ['provider-profile'],
    queryFn: () => servicesApi.getMyProviderProfile(),
  });

  useEffect(() => {
    if (providerProfile) {
      setProfileForm({
        business_name: providerProfile.business_name || '',
        bio: providerProfile.bio || '',
      });
    }
  }, [providerProfile]);

  const {
    data: services = [],
    isLoading: isServicesLoading,
    isError: isServicesError,
    refetch: refetchServices,
  } = useQuery({
    queryKey: ['provider-services'],
    queryFn: () => servicesApi.getMyServices(),
    enabled: Boolean(providerProfile),
  });

  const {
    data: stats,
    isLoading: statsLoading,
    isError: statsError,
    refetch: refetchStats,
  } = useQuery({
    queryKey: ['provider-stats'],
    queryFn: () => providerApi.getStats(),
    enabled: Boolean(providerProfile),
  });

  const {
    data: ordersData,
    isLoading: ordersLoading,
    isError: ordersError,
    refetch: refetchOrders,
  } = useQuery({
    queryKey: ['provider-orders', ordersStatusFilter, ordersPage],
    queryFn: () =>
      providerApi.listOrders({
        status: ordersStatusFilter || undefined,
        page: ordersPage,
        limit: 15,
      }),
    enabled: Boolean(providerProfile) && activeTab === 'ORDERS',
  });

  const photoService = services.find((s) => s.id === photoServiceId) || null;
  const servicePhotos = Array.isArray(photoService?.images) ? photoService.images : [];

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setProfileError('');
    if (profileForm.business_name.trim().length < 2) {
      setProfileError('Business name must be at least 2 characters.');
      return;
    }
    setSavingProfile(true);
    try {
      const payload = {
        business_name: profileForm.business_name.trim(),
        bio: profileForm.bio.trim() || undefined,
      };
      if (providerProfile) {
        await servicesApi.updateProviderProfile({
          business_name: payload.business_name,
          bio: profileForm.bio.trim() || null,
        });
        showToast('Provider profile updated.', { variant: 'success' });
      } else {
        await servicesApi.createProviderProfile(payload);
        showToast('Provider profile created! You can now publish event services.', {
          variant: 'success',
        });
      }
      await queryClient.invalidateQueries({ queryKey: ['provider-profile'] });
    } catch (err) {
      setProfileError(getFriendlyErrorMessage(err));
    } finally {
      setSavingProfile(false);
    }
  };

  const openCreateService = () => {
    setServiceError('');
    setServiceForm(EMPTY_SERVICE_FORM);
    setServiceModalOpen(true);
  };

  const openEditService = (svc) => {
    setServiceError('');
    setServiceForm({
      id: svc.id,
      title: svc.title || '',
      description: svc.description || '',
      category: svc.category === 'music' ? 'music_and_dj' : svc.category || 'catering',
      kind: svc.kind || 'exclusive',
      price_major: Math.round(Number(svc.price_minor || 0) / 100),
      capacity: svc.capacity || 25,
      duration_minutes: svc.duration_minutes || 360,
      included_items_text: Array.isArray(svc.included_items) ? svc.included_items.join('\n') : '',
      status: svc.status || 'ACTIVE',
    });
    setServiceModalOpen(true);
  };

  const handleSaveService = async (e) => {
    e.preventDefault();
    setServiceError('');
    if (serviceForm.title.trim().length < 3) {
      setServiceError('Service title must be at least 3 characters.');
      return;
    }
    if (serviceForm.description.trim().length < 10) {
      setServiceError('Description must be at least 10 characters.');
      return;
    }

    const includedItems = serviceForm.included_items_text
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    const payload = {
      title: serviceForm.title.trim(),
      description: serviceForm.description.trim(),
      category: serviceForm.category,
      kind: serviceForm.kind,
      price_minor: Math.round(Number(serviceForm.price_major) * 100),
      currency: 'INR',
      duration_minutes: serviceForm.duration_minutes
        ? parseInt(serviceForm.duration_minutes, 10)
        : undefined,
      capacity:
        serviceForm.kind === 'capacity' ? parseInt(serviceForm.capacity, 10) : undefined,
      included_items: includedItems,
      status: serviceForm.status === 'SUSPENDED' ? 'ACTIVE' : serviceForm.status,
    };

    setSavingService(true);
    try {
      if (serviceForm.id) {
        await servicesApi.updateService(serviceForm.id, payload);
        showToast(`Updated "${payload.title}".`, { variant: 'success' });
      } else {
        await servicesApi.createService(payload);
        showToast(`Published "${payload.title}".`, { variant: 'success' });
      }
      await queryClient.invalidateQueries({ queryKey: ['provider-services'] });
      await queryClient.invalidateQueries({ queryKey: ['provider-stats'] });
      setServiceModalOpen(false);
    } catch (err) {
      setServiceError(getFriendlyErrorMessage(err));
    } finally {
      setSavingService(false);
    }
  };

  const handleConfirmToggleStatus = async () => {
    if (!pendingStatusToggle) return;
    setTogglingStatus(true);
    try {
      const nextStatus = pendingStatusToggle.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
      await servicesApi.updateService(pendingStatusToggle.id, { status: nextStatus });
      await queryClient.invalidateQueries({ queryKey: ['provider-services'] });
      await queryClient.invalidateQueries({ queryKey: ['provider-stats'] });
      showToast(
        nextStatus === 'ACTIVE'
          ? `"${pendingStatusToggle.title}" is now active.`
          : `"${pendingStatusToggle.title}" paused.`,
        { variant: 'success' },
      );
      setPendingStatusToggle(null);
    } catch (err) {
      showToast(err?.message || 'Unable to update service status.', { variant: 'error' });
    } finally {
      setTogglingStatus(false);
    }
  };

  const handleUploadServicePhoto = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !photoServiceId) return;

    setPhotoError('');
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) {
      setPhotoError('Only JPEG, PNG, and WebP images are allowed.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setPhotoError('Image size cannot exceed 5 MB.');
      return;
    }

    try {
      setIsUploading(true);
      setUploadPercent(0);
      const { upload_url, image_id } = await servicesApi.requestImageUploadUrl(photoServiceId, {
        content_type: file.type,
        size_bytes: file.size,
      });
      await uploadFileWithProgress({ uploadUrl: upload_url, file, onProgress: setUploadPercent });
      await servicesApi.confirmServiceImage(photoServiceId, image_id);
      await queryClient.invalidateQueries({ queryKey: ['provider-services'] });
      showToast('Service photo uploaded.', { variant: 'success' });
    } catch (err) {
      setPhotoError(getFriendlyErrorMessage(err));
    } finally {
      setIsUploading(false);
      setUploadPercent(0);
    }
  };

  const handleMoveServicePhoto = async (idx, dir) => {
    const target = idx + dir;
    if (target < 0 || target >= servicePhotos.length || !photoServiceId) return;
    const next = [...servicePhotos];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    try {
      await servicesApi.reorderServiceImages(
        photoServiceId,
        next.map((img) => img.id),
      );
      await queryClient.invalidateQueries({ queryKey: ['provider-services'] });
      showToast('Photo order updated.', { variant: 'success' });
    } catch (err) {
      setPhotoError(getFriendlyErrorMessage(err));
    }
  };

  const handleSetServiceCover = async (imageId) => {
    if (!photoServiceId) return;
    try {
      await servicesApi.setServiceCoverImage(photoServiceId, imageId);
      await queryClient.invalidateQueries({ queryKey: ['provider-services'] });
      showToast('Cover photo updated.', { variant: 'success' });
    } catch (err) {
      setPhotoError(getFriendlyErrorMessage(err));
    }
  };

  const handleConfirmDeletePhoto = async () => {
    if (!pendingDeleteImage || !photoServiceId) return;
    setDeletingImage(true);
    try {
      await servicesApi.deleteServiceImage(photoServiceId, pendingDeleteImage.id);
      await queryClient.invalidateQueries({ queryKey: ['provider-services'] });
      setPendingDeleteImage(null);
      showToast('Service photo deleted.', { variant: 'info' });
    } catch (err) {
      setPhotoError(getFriendlyErrorMessage(err));
    } finally {
      setDeletingImage(false);
    }
  };

  if (isProfileLoading) {
    return (
      <div className="container provider-dashboard-page">
        <Skeleton variant="card" height={220} />
      </div>
    );
  }

  if (isProfileError) {
    return (
      <div className="container provider-dashboard-page" style={{ maxWidth: 640 }}>
        <ErrorMessage
          title="Unable to load provider dashboard"
          message={profileQueryErr?.message || 'Could not load your provider profile.'}
          onRetry={refetchProfile}
        />
      </div>
    );
  }

  // Onboarding gate if no provider profile exists yet
  if (!providerProfile) {
    return (
      <div className="container provider-dashboard-page" style={{ maxWidth: 640 }}>
        <div className="dash-panel">
          <Badge variant="saffron-solid">Provider Onboarding</Badge>
          <h1 className="dash-title" style={{ marginTop: '0.6rem' }}>
            Create your service provider profile
          </h1>
          <p className="dash-sub" style={{ marginBottom: '1.25rem' }}>
            Set up your business name and bio to list catering, decor, photography, DJ, or rental
            services directly alongside Nestly venues.
          </p>

          {profileError && <ErrorMessage message={profileError} />}

          <form onSubmit={handleSaveProfile} className="provider-profile-form">
            <div className="auth-field">
              <label htmlFor="prov-name-new" className="auth-label">
                Business name
              </label>
              <input
                id="prov-name-new"
                type="text"
                className="auth-input"
                placeholder="e.g. Saffron Royal Caterers"
                value={profileForm.business_name}
                onChange={(e) => setProfileForm((p) => ({ ...p, business_name: e.target.value }))}
                required
              />
            </div>

            <div className="auth-field">
              <label htmlFor="prov-bio-new" className="auth-label">
                Business bio
              </label>
              <textarea
                id="prov-bio-new"
                rows={4}
                className="auth-input"
                placeholder="Tell customers about your team, specialties, and cities served..."
                value={profileForm.bio}
                onChange={(e) => setProfileForm((p) => ({ ...p, bio: e.target.value }))}
              />
            </div>

            <Button type="submit" variant="saffron" loading={savingProfile}>
              Create provider profile
            </Button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="container provider-dashboard-page">
      <div className="dash-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.35rem' }}>
            <Badge variant="saffron-solid">Verified Event Provider</Badge>
          </div>
          <h1 className="dash-title">{providerProfile.business_name}</h1>
          <p className="dash-sub">
            {providerProfile.bio || 'Manage your event services, gallery photos, and incoming orders.'}
          </p>
        </div>
        <Button variant="coral" className="btn-sm" onClick={openCreateService}>
          <Plus size={16} aria-hidden="true" />
          <span>Add event service</span>
        </Button>
      </div>

      {/* KPI Stat Cards */}
      {statsError ? (
        <ErrorMessage message="Unable to load provider stats." onRetry={refetchStats} />
      ) : (
        <section className="dash-stats-grid" aria-label="Provider summary statistics">
          {statsLoading ? (
            [0, 1, 2, 3].map((i) => <Skeleton key={i} variant="text" height={86} />)
          ) : (
            <>
              <div className="dash-stat-card">
                <span className="dash-stat-label">Confirmed Revenue</span>
                <strong className="dash-stat-value">
                  {formatMoney(stats?.revenue_minor ?? 0, stats?.currency || 'INR')}
                </strong>
                <span className="dash-stat-meta">
                  {stats?.confirmed_bookings ?? 0} confirmed order(s)
                </span>
              </div>
              <div className="dash-stat-card">
                <span className="dash-stat-label">Upcoming Bookings</span>
                <strong className="dash-stat-value">{stats?.upcoming_bookings ?? 0}</strong>
                <span className="dash-stat-meta">
                  {stats?.pending_actions ?? 0} fulfilment action(s) pending
                </span>
              </div>
              <div className="dash-stat-card">
                <span className="dash-stat-label">Active Services</span>
                <strong className="dash-stat-value">
                  {stats?.active_services ?? 0} / {stats?.total_services ?? services.length}
                </strong>
                <span className="dash-stat-meta">
                  {stats?.suspended_services ? `${stats.suspended_services} suspended` : 'Visible in booking builder'}
                </span>
              </div>
              <div className="dash-stat-card">
                <span className="dash-stat-label">Average Rating</span>
                <strong className="dash-stat-value">
                  {stats?.rating_count > 0 ? `${Number(stats.average_rating).toFixed(1)} ★` : 'New'}
                </strong>
                <span className="dash-stat-meta">{stats?.rating_count ?? 0} verified review(s)</span>
              </div>
            </>
          )}
        </section>
      )}

      {/* Tabs */}
      <div className="dash-tabs" role="tablist" aria-label="Provider dashboard sections">
        <Chip
          variant="saffron"
          selected={activeTab === 'SERVICES'}
          onClick={() => setActiveTab('SERVICES')}
          role="tab"
          aria-selected={activeTab === 'SERVICES'}
        >
          <Sparkles size={15} aria-hidden="true" />
          <span>My Services ({services.length})</span>
        </Chip>
        <Chip
          selected={activeTab === 'ORDERS'}
          onClick={() => setActiveTab('ORDERS')}
          role="tab"
          aria-selected={activeTab === 'ORDERS'}
        >
          <CalendarCheck size={15} aria-hidden="true" />
          <span>Incoming Orders</span>
        </Chip>
        <Chip
          selected={activeTab === 'PROFILE'}
          onClick={() => setActiveTab('PROFILE')}
          role="tab"
          aria-selected={activeTab === 'PROFILE'}
        >
          <Briefcase size={15} aria-hidden="true" />
          <span>Business Profile</span>
        </Chip>
      </div>

      {/* TAB 1: SERVICES & PHOTOS */}
      {activeTab === 'SERVICES' && (
        <section aria-label="Your event services">
          {isServicesError && (
            <ErrorMessage message="Could not load your services." onRetry={refetchServices} />
          )}

          {isServicesLoading ? (
            <div className="dash-cards-grid">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} variant="card" />
              ))}
            </div>
          ) : services.length === 0 ? (
            <EmptyState
              title="No event services listed yet"
              description="Add your first service (catering, decor, photography, DJ, or rentals) so customers can pair it with venues."
              actionLabel="Add event service"
              onAction={openCreateService}
            />
          ) : (
            <div className="dash-cards-grid">
              {services.map((svc) => {
                const catMeta = getServiceCategoryMeta(svc.category);
                const photoCount = Array.isArray(svc.images) ? svc.images.length : 0;
                return (
                  <article key={svc.id} className="dash-listing-card">
                    <div className="dash-listing-media">
                      {svc.cover_image_url ? (
                        <ResponsiveImage
                          src={svc.cover_image_url}
                          srcSet={svc.cover_image_srcset || null}
                          sizes="(max-width: 640px) 100vw, 380px"
                          width={480}
                          height={300}
                          alt={svc.title}
                          className="dash-listing-img"
                        />
                      ) : (
                        <div className="dash-listing-placeholder provider-photo-placeholder" aria-hidden="true">
                          <Sparkles size={28} />
                        </div>
                      )}
                      <div className="dash-listing-status-pin">
                        <Badge
                          variant={
                            svc.status === 'ACTIVE'
                              ? 'success'
                              : svc.status === 'SUSPENDED'
                                ? 'danger'
                                : 'neutral'
                          }
                        >
                          {svc.status}
                        </Badge>
                      </div>
                    </div>

                    <div className="dash-listing-body">
                      <div className="dash-listing-top">
                        <Badge variant="saffron-solid">{catMeta.shortLabel}</Badge>
                        <Rating avg={svc.rating_avg} count={svc.rating_count} showCount={false} />
                      </div>
                      <h2 className="dash-listing-title">{svc.title}</h2>
                      <div className="dash-listing-meta">
                        <span>
                          {svc.kind === 'capacity'
                            ? `Capacity · up to ${svc.capacity}/day`
                            : 'Exclusive team'}
                        </span>
                        <span>· {photoCount} photo(s)</span>
                      </div>
                      {svc.status === 'SUSPENDED' && svc.suspension_reason && (
                        <p className="dash-suspension-note">Suspended: {svc.suspension_reason}</p>
                      )}
                      <div className="dash-listing-footer">
                        <div>
                          <strong>{formatMoney(svc.price_minor, svc.currency)}</strong>
                          <span className="dash-unit-suffix">
                            {svc.kind === 'capacity' ? ' / slot' : ' / day'}
                          </span>
                        </div>
                        <div className="dash-listing-actions">
                          <Button
                            variant="saffron"
                            className="btn-sm"
                            onClick={() => {
                              setPhotoError('');
                              setPhotoServiceId(svc.id);
                            }}
                          >
                            <Images size={13} aria-hidden="true" />
                            <span>Photos</span>
                          </Button>
                          <Button variant="outline" className="btn-sm" onClick={() => openEditService(svc)}>
                            <Edit3 size={13} aria-hidden="true" />
                            <span>Edit</span>
                          </Button>
                          {svc.status !== 'SUSPENDED' && (
                            <Button
                              variant="outline"
                              className="btn-sm"
                              onClick={() => setPendingStatusToggle(svc)}
                              aria-label={`${svc.status === 'ACTIVE' ? 'Pause' : 'Activate'} ${svc.title}`}
                            >
                              <Power size={13} aria-hidden="true" />
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: INCOMING ORDERS */}
      {activeTab === 'ORDERS' && (
        <section className="dash-panel" aria-label="Incoming service orders">
          <div className="dash-panel-head">
            <h2 className="dash-panel-title">Incoming service orders</h2>
            <select
              aria-label="Filter provider orders by status"
              className="auth-input"
              style={{ maxWidth: 220 }}
              value={ordersStatusFilter}
              onChange={(e) => {
                setOrdersStatusFilter(e.target.value);
                setOrdersPage(1);
              }}
            >
              <option value="">All statuses</option>
              <option value="CONFIRMED">Confirmed</option>
              <option value="HELD">Held</option>
              <option value="PENDING">Pending</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
          </div>

          {ordersError ? (
            <ErrorMessage message="Could not load incoming orders." onRetry={refetchOrders} />
          ) : ordersLoading ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
              <Skeleton variant="text" height={54} />
              <Skeleton variant="text" height={54} />
            </div>
          ) : (ordersData?.orders || []).length === 0 ? (
            <EmptyState
              title="No orders match this filter"
              description="Bookings that include any of your event services will appear here with slots, quantities, and server subtotals."
            />
          ) : (
            <>
              <div className="dash-table-wrap">
                <table className="dash-table" aria-label="Provider incoming orders">
                  <thead>
                    <tr>
                      <th scope="col">Order</th>
                      <th scope="col">Guest</th>
                      <th scope="col">Booked Services</th>
                      <th scope="col">Event Dates</th>
                      <th scope="col">Status</th>
                      <th scope="col" style={{ textAlign: 'right' }}>Service Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(ordersData?.orders || []).map((ord) => (
                      <tr key={ord.id}>
                        <td style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--font-size-xs)' }}>
                          #{ord.id.slice(0, 8).toUpperCase()}
                        </td>
                        <td>{ord.customer_name}</td>
                        <td>
                          {(ord.items || []).map((it) => (
                            <div key={it.id} style={{ fontSize: 'var(--font-size-xs)' }}>
                              <strong>{it.title}</strong> × {it.quantity}
                              {it.slot ? ` (${it.slot})` : ''}
                            </div>
                          ))}
                        </td>
                        <td>{formatDateRange(ord.during)}</td>
                        <td>
                          <Badge
                            variant={
                              ord.status === 'CONFIRMED'
                                ? 'success'
                                : ord.status === 'CANCELLED' || ord.status === 'FAILED'
                                  ? 'danger'
                                  : 'saffron'
                            }
                          >
                            {ord.status}
                          </Badge>
                        </td>
                        <td style={{ textAlign: 'right', fontWeight: 600 }}>
                          {formatMoney(ord.owner_subtotal_minor, ord.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {(ordersData?.pagination?.has_more || ordersPage > 1) && (
                <div className="pagination-controls">
                  <Button
                    variant="outline"
                    className="btn-sm"
                    disabled={ordersPage <= 1}
                    onClick={() => setOrdersPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <span className="dash-sub">Page {ordersPage}</span>
                  <Button
                    variant="outline"
                    className="btn-sm"
                    disabled={!ordersData?.pagination?.has_more}
                    onClick={() => setOrdersPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* TAB 3: BUSINESS PROFILE */}
      {activeTab === 'PROFILE' && (
        <section className="dash-panel" style={{ maxWidth: 640 }} aria-label="Provider business profile">
          <h2 className="dash-panel-title" style={{ marginBottom: '0.35rem' }}>
            Business profile
          </h2>
          <p className="dash-sub" style={{ marginBottom: '1.15rem' }}>
            Shown on every service page, in the Booking Builder, and on customer booking timelines.
          </p>

          {profileError && <ErrorMessage message={profileError} />}

          <form onSubmit={handleSaveProfile} className="provider-profile-form">
            <div className="auth-field">
              <label htmlFor="prov-name-edit" className="auth-label">
                Business name
              </label>
              <input
                id="prov-name-edit"
                type="text"
                className="auth-input"
                value={profileForm.business_name}
                onChange={(e) => setProfileForm((p) => ({ ...p, business_name: e.target.value }))}
                required
              />
            </div>

            <div className="auth-field">
              <label htmlFor="prov-bio-edit" className="auth-label">
                Bio / Specialties
              </label>
              <textarea
                id="prov-bio-edit"
                rows={4}
                className="auth-input"
                value={profileForm.bio}
                onChange={(e) => setProfileForm((p) => ({ ...p, bio: e.target.value }))}
              />
            </div>

            <div>
              <Button type="submit" variant="teal" loading={savingProfile}>
                Save business profile
              </Button>
            </div>
          </form>
        </section>
      )}

      {/* Create / Edit Service Modal */}
      <Modal
        isOpen={serviceModalOpen}
        onClose={() => !savingService && setServiceModalOpen(false)}
        title={serviceForm.id ? 'Edit event service' : 'Add new event service'}
        titleId="provider-service-modal-title"
        size="lg"
      >
        {serviceError && <ErrorMessage message={serviceError} />}
        <form onSubmit={handleSaveService} className="provider-service-form">
          <div className="auth-field">
            <label htmlFor="svc-form-title" className="auth-label">
              Service title
            </label>
            <input
              id="svc-form-title"
              type="text"
              className="auth-input"
              placeholder="e.g. Royal Live Chaat & Rajasthani Buffet"
              value={serviceForm.title}
              onChange={(e) => setServiceForm((f) => ({ ...f, title: e.target.value }))}
              required
            />
          </div>

          <div className="auth-field">
            <label htmlFor="svc-form-desc" className="auth-label">
              Description
            </label>
            <textarea
              id="svc-form-desc"
              rows={3}
              className="auth-input"
              placeholder="Describe menu/setup, crew size, equipment, and setup window..."
              value={serviceForm.description}
              onChange={(e) => setServiceForm((f) => ({ ...f, description: e.target.value }))}
              required
            />
          </div>

          <div className="wizard-two-col">
            <div className="auth-field">
              <label htmlFor="svc-form-category" className="auth-label">
                Category
              </label>
              <select
                id="svc-form-category"
                className="auth-input"
                value={serviceForm.category}
                onChange={(e) => setServiceForm((f) => ({ ...f, category: e.target.value }))}
              >
                {SERVICE_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="auth-field">
              <label htmlFor="svc-form-kind" className="auth-label">
                Booking model
              </label>
              <select
                id="svc-form-kind"
                className="auth-input"
                value={serviceForm.kind}
                onChange={(e) => setServiceForm((f) => ({ ...f, kind: e.target.value }))}
              >
                <option value="exclusive">Exclusive (1 event per date)</option>
                <option value="capacity">Capacity (multiple slots / plates per day)</option>
              </select>
            </div>
          </div>

          <div className="wizard-two-col">
            <div className="auth-field">
              <label htmlFor="svc-form-price" className="auth-label">
                Price (INR ₹ {serviceForm.kind === 'capacity' ? 'per slot' : 'per day'})
              </label>
              <input
                id="svc-form-price"
                type="number"
                min="0"
                step="50"
                className="auth-input"
                value={serviceForm.price_major}
                onChange={(e) => setServiceForm((f) => ({ ...f, price_major: e.target.value }))}
                required
              />
            </div>

            {serviceForm.kind === 'capacity' ? (
              <div className="auth-field">
                <label htmlFor="svc-form-cap" className="auth-label">
                  Daily capacity (max slots)
                </label>
                <input
                  id="svc-form-cap"
                  type="number"
                  min="1"
                  max="1000"
                  className="auth-input"
                  value={serviceForm.capacity}
                  onChange={(e) => setServiceForm((f) => ({ ...f, capacity: e.target.value }))}
                  required
                />
              </div>
            ) : (
              <div className="auth-field">
                <label htmlFor="svc-form-dur" className="auth-label">
                  Typical duration (minutes)
                </label>
                <input
                  id="svc-form-dur"
                  type="number"
                  min="30"
                  step="30"
                  className="auth-input"
                  value={serviceForm.duration_minutes}
                  onChange={(e) => setServiceForm((f) => ({ ...f, duration_minutes: e.target.value }))}
                />
              </div>
            )}
          </div>

          <div className="auth-field">
            <label htmlFor="svc-form-included" className="auth-label">
              What is included (one item per line)
            </label>
            <textarea
              id="svc-form-included"
              rows={3}
              className="auth-input"
              placeholder={'Dedicated on-site coordinator\nSetup and teardown\nAll standard equipment'}
              value={serviceForm.included_items_text}
              onChange={(e) => setServiceForm((f) => ({ ...f, included_items_text: e.target.value }))}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
            <Button
              type="button"
              variant="outline"
              disabled={savingService}
              onClick={() => setServiceModalOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="coral" loading={savingService}>
              {serviceForm.id ? 'Save changes' : 'Publish service'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Service Photo Manager Modal */}
      <Modal
        isOpen={Boolean(photoServiceId)}
        onClose={() => !isUploading && setPhotoServiceId(null)}
        title={`Photos: ${photoService?.title || 'Event Service'}`}
        titleId="service-photos-modal-title"
        size="lg"
      >
        {photoError && <ErrorMessage message={photoError} />}

        <div className="wizard-upload-box" style={{ marginBottom: '1rem' }}>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleUploadServicePhoto}
            style={{ display: 'none' }}
            aria-label="Upload service photo"
          />
          <Button
            type="button"
            variant="saffron"
            loading={isUploading}
            disabled={servicePhotos.length >= 10}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={15} aria-hidden="true" />
            <span>{isUploading ? `Uploading (${uploadPercent}%)…` : 'Upload photo'}</span>
          </Button>
          <span className="dash-sub">{servicePhotos.length} / 10 photos (JPEG, PNG, WebP up to 5 MB)</span>
        </div>

        {servicePhotos.length === 0 ? (
          <p className="dash-sub">No photos yet. Upload real event photos so customers trust your work.</p>
        ) : (
          <div className="wizard-photos-grid">
            {servicePhotos.map((img, idx) => (
              <div key={img.id} className="wizard-photo-card">
                <div className="wizard-photo-media">
                  <img src={img.url} alt={`Service view ${idx + 1}`} className="wizard-photo-img" />
                  {img.is_cover && (
                    <span className="wizard-cover-badge">
                      <Star size={12} aria-hidden="true" />
                      Cover
                    </span>
                  )}
                </div>
                <div className="wizard-photo-actions">
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={idx === 0}
                    onClick={() => handleMoveServicePhoto(idx, -1)}
                    aria-label={`Move photo ${idx + 1} earlier`}
                  >
                    <ChevronLeft size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={idx === servicePhotos.length - 1}
                    onClick={() => handleMoveServicePhoto(idx, 1)}
                    aria-label={`Move photo ${idx + 1} later`}
                  >
                    <ChevronRight size={14} aria-hidden="true" />
                  </button>
                  {!img.is_cover && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => handleSetServiceCover(img.id)}
                    >
                      Set cover
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setPendingDeleteImage(img)}
                    aria-label={`Delete photo ${idx + 1}`}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>

      <ConfirmModal
        isOpen={Boolean(pendingStatusToggle)}
        onClose={() => setPendingStatusToggle(null)}
        onConfirm={handleConfirmToggleStatus}
        title={
          pendingStatusToggle?.status === 'ACTIVE'
            ? `Pause "${pendingStatusToggle?.title}"?`
            : `Activate "${pendingStatusToggle?.title}"?`
        }
        description={
          pendingStatusToggle?.status === 'ACTIVE'
            ? 'Customers will not be able to add this service to new bookings while paused.'
            : 'This service will be immediately selectable in the Booking Builder.'
        }
        confirmLabel={pendingStatusToggle?.status === 'ACTIVE' ? 'Pause service' : 'Activate service'}
        confirmVariant={pendingStatusToggle?.status === 'ACTIVE' ? 'danger' : 'teal'}
        loading={togglingStatus}
      />

      <ConfirmModal
        isOpen={Boolean(pendingDeleteImage)}
        onClose={() => setPendingDeleteImage(null)}
        onConfirm={handleConfirmDeletePhoto}
        title="Delete service photo?"
        description="This permanently removes the photo from your service listing."
        confirmLabel="Delete photo"
        confirmVariant="danger"
        loading={deletingImage}
      />
    </div>
  );
}
