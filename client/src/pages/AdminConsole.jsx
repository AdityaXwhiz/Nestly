import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ShieldAlert,
  Users,
  Building2,
  Sparkles,
  Receipt,
  FileSearch,
  RotateCcw,
} from 'lucide-react';
import { adminApi } from '../api/admin.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { formatMoney } from '../utils/money.js';
import { formatDate, formatDateRange } from '../utils/date.js';
import { getFriendlyErrorMessage } from '../utils/errors.js';
import { Badge } from '../components/common/Badge.jsx';
import { Button } from '../components/common/Button.jsx';
import { Chip } from '../components/common/Chip.jsx';
import { Skeleton } from '../components/common/Skeleton.jsx';
import { EmptyState } from '../components/common/EmptyState.jsx';
import { ErrorMessage } from '../components/common/ErrorMessage.jsx';
import { ConfirmModal } from '../components/common/ConfirmModal.jsx';
import './AdminConsole.css';

export function AdminConsole() {
  useDocumentTitle('Admin Console');
  const { user: currentAdmin } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState('USERS');

  // Users filters
  const [userRole, setUserRole] = useState('');
  const [userStatus, setUserStatus] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [usersPage, setUsersPage] = useState(1);

  // Listing moderation filters
  const [listingKind, setListingKind] = useState('PROPERTY');
  const [listingStatus, setListingStatus] = useState('');
  const [listingSearch, setListingSearch] = useState('');
  const [listingsPage, setListingsPage] = useState(1);

  // Orders filters
  const [orderStatus, setOrderStatus] = useState('');
  const [orderDate, setOrderDate] = useState('');
  const [ordersPage, setOrdersPage] = useState(1);

  // Audit filters
  const [auditEntity, setAuditEntity] = useState('');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditDate, setAuditDate] = useState('');
  const [auditPage, setAuditPage] = useState(1);

  // Confirmation modal state for ALL moderation / destructive actions
  const [pendingAction, setPendingAction] = useState(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState('');

  // Queries
  const usersQuery = useQuery({
    queryKey: ['admin-users', userRole, userStatus, userSearch, usersPage],
    queryFn: () =>
      adminApi.listUsers({
        role: userRole || undefined,
        status: userStatus || undefined,
        search: userSearch.trim() || undefined,
        page: usersPage,
        limit: 15,
      }),
    enabled: activeTab === 'USERS',
  });

  const propertiesQuery = useQuery({
    queryKey: ['admin-properties', listingStatus, listingSearch, listingsPage],
    queryFn: () =>
      adminApi.listProperties({
        status: listingStatus || undefined,
        q: listingSearch.trim() || undefined,
        page: listingsPage,
        limit: 15,
      }),
    enabled: activeTab === 'MODERATION' && listingKind === 'PROPERTY',
  });

  const servicesQuery = useQuery({
    queryKey: ['admin-services', listingStatus, listingSearch, listingsPage],
    queryFn: () =>
      adminApi.listServices({
        status: listingStatus || undefined,
        q: listingSearch.trim() || undefined,
        page: listingsPage,
        limit: 15,
      }),
    enabled: activeTab === 'MODERATION' && listingKind === 'SERVICE',
  });

  const ordersQuery = useQuery({
    queryKey: ['admin-orders', orderStatus, orderDate, ordersPage],
    queryFn: () =>
      adminApi.listOrders({
        status: orderStatus || undefined,
        date: orderDate || undefined,
        page: ordersPage,
        limit: 15,
      }),
    enabled: activeTab === 'ORDERS',
  });

  const auditQuery = useQuery({
    queryKey: ['admin-audit', auditEntity, auditSearch, auditDate, auditPage],
    queryFn: () =>
      adminApi.listAuditLogs({
        entity: auditEntity || undefined,
        search: auditSearch.trim() || undefined,
        date: auditDate || undefined,
        page: auditPage,
        limit: 20,
      }),
    enabled: activeTab === 'AUDIT',
  });

  const openActionModal = (config) => {
    setActionError('');
    setPendingAction(config);
  };

  const handleConfirmAction = async (reason) => {
    if (!pendingAction) return;
    setActionLoading(true);
    setActionError('');
    try {
      if (pendingAction.type === 'USER_SUSPEND') {
        await adminApi.suspendUser(pendingAction.id, reason);
        await queryClient.invalidateQueries({ queryKey: ['admin-users'] });
        showToast('User suspended and sessions revoked.', { variant: 'success' });
      } else if (pendingAction.type === 'USER_REACTIVATE') {
        await adminApi.reactivateUser(pendingAction.id, reason);
        await queryClient.invalidateQueries({ queryKey: ['admin-users'] });
        showToast('User reactivated.', { variant: 'success' });
      } else if (pendingAction.type === 'PROPERTY_MODERATE') {
        await adminApi.moderateProperty(pendingAction.id, {
          status: pendingAction.targetStatus,
          reason,
        });
        await queryClient.invalidateQueries({ queryKey: ['admin-properties'] });
        showToast(`Venue marked ${pendingAction.targetStatus}.`, { variant: 'success' });
      } else if (pendingAction.type === 'SERVICE_MODERATE') {
        await adminApi.moderateService(pendingAction.id, {
          status: pendingAction.targetStatus,
          reason,
        });
        await queryClient.invalidateQueries({ queryKey: ['admin-services'] });
        showToast(`Service marked ${pendingAction.targetStatus}.`, { variant: 'success' });
      } else if (pendingAction.type === 'ORDER_CANCEL') {
        await adminApi.cancelOrder(pendingAction.id, { reason });
        await queryClient.invalidateQueries({ queryKey: ['admin-orders'] });
        showToast('Order cancelled with 100% admin refund.', { variant: 'success' });
      } else if (pendingAction.type === 'REFUND_RETRY') {
        await adminApi.retryRefund(pendingAction.id, { reason });
        await queryClient.invalidateQueries({ queryKey: ['admin-orders'] });
        showToast('Refund retry triggered.', { variant: 'success' });
      }

      await queryClient.invalidateQueries({ queryKey: ['admin-audit'] });
      setPendingAction(null);
    } catch (err) {
      setActionError(getFriendlyErrorMessage(err));
    } finally {
      setActionLoading(false);
    }
  };

  const activeListingQuery = listingKind === 'PROPERTY' ? propertiesQuery : servicesQuery;
  const activeListings =
    listingKind === 'PROPERTY'
      ? propertiesQuery.data?.properties || []
      : servicesQuery.data?.services || [];

  return (
    <div className="container admin-page">
      <div className="dash-header">
        <div>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '0.35rem' }}>
            <Badge variant="coral">
              <ShieldAlert size={12} aria-hidden="true" />
              Administrator
            </Badge>
          </div>
          <h1 className="dash-title">Admin operations console</h1>
          <p className="dash-sub">
            Moderate accounts and listings with mandatory audit reasons, oversee orders &amp; refunds,
            and inspect the immutable audit trail.
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="dash-tabs" role="tablist" aria-label="Admin console sections">
        <Chip
          selected={activeTab === 'USERS'}
          onClick={() => setActiveTab('USERS')}
          role="tab"
          aria-selected={activeTab === 'USERS'}
        >
          <Users size={15} aria-hidden="true" />
          <span>Users</span>
        </Chip>
        <Chip
          selected={activeTab === 'MODERATION'}
          onClick={() => setActiveTab('MODERATION')}
          role="tab"
          aria-selected={activeTab === 'MODERATION'}
        >
          <Building2 size={15} aria-hidden="true" />
          <span>Listing Moderation</span>
        </Chip>
        <Chip
          selected={activeTab === 'ORDERS'}
          onClick={() => setActiveTab('ORDERS')}
          role="tab"
          aria-selected={activeTab === 'ORDERS'}
        >
          <Receipt size={15} aria-hidden="true" />
          <span>Orders &amp; Refunds</span>
        </Chip>
        <Chip
          selected={activeTab === 'AUDIT'}
          onClick={() => setActiveTab('AUDIT')}
          role="tab"
          aria-selected={activeTab === 'AUDIT'}
        >
          <FileSearch size={15} aria-hidden="true" />
          <span>Audit Logs</span>
        </Chip>
      </div>

      {/* TAB 1: USERS */}
      {activeTab === 'USERS' && (
        <section className="dash-panel" aria-label="User management">
          <div className="admin-filter-bar">
            <input
              type="search"
              className="auth-input"
              aria-label="Search users by email or name"
              placeholder="Search email or name..."
              value={userSearch}
              onChange={(e) => {
                setUserSearch(e.target.value);
                setUsersPage(1);
              }}
            />
            <select
              aria-label="Filter users by role"
              className="auth-input"
              value={userRole}
              onChange={(e) => {
                setUserRole(e.target.value);
                setUsersPage(1);
              }}
            >
              <option value="">All roles</option>
              <option value="CUSTOMER">Customer</option>
              <option value="HOST">Host</option>
              <option value="PROVIDER">Provider</option>
              <option value="ADMIN">Admin</option>
            </select>
            <select
              aria-label="Filter users by status"
              className="auth-input"
              value={userStatus}
              onChange={(e) => {
                setUserStatus(e.target.value);
                setUsersPage(1);
              }}
            >
              <option value="">All statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="SUSPENDED">Suspended</option>
            </select>
          </div>

          {usersQuery.isError ? (
            <ErrorMessage
              message={usersQuery.error?.message || 'Unable to load users.'}
              onRetry={usersQuery.refetch}
            />
          ) : usersQuery.isLoading ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
              <Skeleton variant="text" height={52} />
              <Skeleton variant="text" height={52} />
            </div>
          ) : (usersQuery.data?.users || []).length === 0 ? (
            <EmptyState
              title="No users match those filters"
              description="Try clearing the search query or changing the role/status filter."
            />
          ) : (
            <>
              <div className="dash-table-wrap">
                <table className="dash-table" aria-label="Marketplace users">
                  <thead>
                    <tr>
                      <th scope="col">User</th>
                      <th scope="col">Role</th>
                      <th scope="col">Status</th>
                      <th scope="col">Joined</th>
                      <th scope="col" style={{ textAlign: 'right' }}>Moderation</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(usersQuery.data?.users || []).map((u) => {
                      const isSelf = u.id === currentAdmin?.id;
                      return (
                        <tr key={u.id}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{u.full_name || 'Nestly Member'}</div>
                            <div className="dash-stat-meta">{u.email}</div>
                            {u.suspension_reason && (
                              <div className="dash-suspension-note">{u.suspension_reason}</div>
                            )}
                          </td>
                          <td>
                            <Badge variant={u.role === 'ADMIN' ? 'coral' : 'teal'}>{u.role}</Badge>
                          </td>
                          <td>
                            <Badge variant={u.status === 'ACTIVE' ? 'success' : 'danger'}>
                              {u.status}
                            </Badge>
                          </td>
                          <td>{formatDate(u.created_at)}</td>
                          <td style={{ textAlign: 'right' }}>
                            {isSelf ? (
                              <span className="dash-stat-meta">Current session</span>
                            ) : u.status === 'ACTIVE' ? (
                              <Button
                                variant="danger"
                                className="btn-sm"
                                onClick={() =>
                                  openActionModal({
                                    type: 'USER_SUSPEND',
                                    id: u.id,
                                    title: `Suspend ${u.email}?`,
                                    description:
                                      'Suspending revokes all active refresh sessions and blocks API access within the auth cache TTL.',
                                    confirmLabel: 'Suspend user',
                                    confirmVariant: 'danger',
                                  })
                                }
                              >
                                Suspend
                              </Button>
                            ) : (
                              <Button
                                variant="teal"
                                className="btn-sm"
                                onClick={() =>
                                  openActionModal({
                                    type: 'USER_REACTIVATE',
                                    id: u.id,
                                    title: `Reactivate ${u.email}?`,
                                    description: 'Restores account access for this user.',
                                    confirmLabel: 'Reactivate user',
                                    confirmVariant: 'teal',
                                  })
                                }
                              >
                                Reactivate
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {(usersQuery.data?.pagination?.has_more || usersPage > 1) && (
                <div className="pagination-controls">
                  <Button
                    variant="outline"
                    className="btn-sm"
                    disabled={usersPage <= 1}
                    onClick={() => setUsersPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <span className="dash-sub">Page {usersPage}</span>
                  <Button
                    variant="outline"
                    className="btn-sm"
                    disabled={!usersQuery.data?.pagination?.has_more}
                    onClick={() => setUsersPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* TAB 2: LISTING MODERATION */}
      {activeTab === 'MODERATION' && (
        <section className="dash-panel" aria-label="Listing moderation">
          <div className="admin-subtabs">
            <Chip
              selected={listingKind === 'PROPERTY'}
              onClick={() => {
                setListingKind('PROPERTY');
                setListingsPage(1);
              }}
            >
              <Building2 size={14} aria-hidden="true" />
              <span>Venues</span>
            </Chip>
            <Chip
              variant="saffron"
              selected={listingKind === 'SERVICE'}
              onClick={() => {
                setListingKind('SERVICE');
                setListingsPage(1);
              }}
            >
              <Sparkles size={14} aria-hidden="true" />
              <span>Event Services</span>
            </Chip>
          </div>

          <div className="admin-filter-bar">
            <input
              type="search"
              className="auth-input"
              aria-label={`Search ${listingKind === 'PROPERTY' ? 'venues' : 'services'}`}
              placeholder={
                listingKind === 'PROPERTY'
                  ? 'Search venue title or city...'
                  : 'Search service title or category...'
              }
              value={listingSearch}
              onChange={(e) => {
                setListingSearch(e.target.value);
                setListingsPage(1);
              }}
            />
            <select
              aria-label="Filter listings by status"
              className="auth-input"
              value={listingStatus}
              onChange={(e) => {
                setListingStatus(e.target.value);
                setListingsPage(1);
              }}
            >
              <option value="">All statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="SUSPENDED">Suspended</option>
              <option value="INACTIVE">Inactive</option>
            </select>
          </div>

          {activeListingQuery.isError ? (
            <ErrorMessage
              message={activeListingQuery.error?.message || 'Unable to load listings.'}
              onRetry={activeListingQuery.refetch}
            />
          ) : activeListingQuery.isLoading ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
              <Skeleton variant="text" height={54} />
              <Skeleton variant="text" height={54} />
            </div>
          ) : activeListings.length === 0 ? (
            <EmptyState
              title="No listings match those filters"
              description="Try changing the status filter or clearing your search."
            />
          ) : (
            <>
              <div className="dash-table-wrap">
                <table className="dash-table" aria-label="Listings moderation table">
                  <thead>
                    <tr>
                      <th scope="col">Listing</th>
                      <th scope="col">{listingKind === 'PROPERTY' ? 'City' : 'Category / Provider'}</th>
                      <th scope="col">Price</th>
                      <th scope="col">Status</th>
                      <th scope="col" style={{ textAlign: 'right' }}>Moderation</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeListings.map((item) => {
                      const isSuspended = item.status === 'SUSPENDED';
                      const priceMinor =
                        listingKind === 'PROPERTY'
                          ? (item.pricing_minor ?? item.price_minor)
                          : item.price_minor;
                      return (
                        <tr key={item.id}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{item.title}</div>
                            {item.suspension_reason && (
                              <div className="dash-suspension-note">
                                Reason: {item.suspension_reason}
                              </div>
                            )}
                          </td>
                          <td>
                            {listingKind === 'PROPERTY'
                              ? item.city || item.location
                              : `${item.category}${item.provider_business_name ? ` · ${item.provider_business_name}` : ''}`}
                          </td>
                          <td>{formatMoney(priceMinor, item.currency)}</td>
                          <td>
                            <Badge
                              variant={
                                item.status === 'ACTIVE'
                                  ? 'success'
                                  : isSuspended
                                    ? 'danger'
                                    : 'neutral'
                              }
                            >
                              {item.status}
                            </Badge>
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            {isSuspended ? (
                              <Button
                                variant="teal"
                                className="btn-sm"
                                onClick={() =>
                                  openActionModal({
                                    type:
                                      listingKind === 'PROPERTY'
                                        ? 'PROPERTY_MODERATE'
                                        : 'SERVICE_MODERATE',
                                    id: item.id,
                                    targetStatus: 'ACTIVE',
                                    title: `Reactivate "${item.title}"?`,
                                    description:
                                      'Restores this listing to ACTIVE status and reindexes it for public discovery.',
                                    confirmLabel: 'Reactivate',
                                    confirmVariant: 'teal',
                                  })
                                }
                              >
                                Reactivate
                              </Button>
                            ) : (
                              <Button
                                variant="danger"
                                className="btn-sm"
                                onClick={() =>
                                  openActionModal({
                                    type:
                                      listingKind === 'PROPERTY'
                                        ? 'PROPERTY_MODERATE'
                                        : 'SERVICE_MODERATE',
                                    id: item.id,
                                    targetStatus: 'SUSPENDED',
                                    title: `Suspend "${item.title}"?`,
                                    description:
                                      'Removes this listing from search and blocks new bookings. Your reason is recorded in the audit log.',
                                    confirmLabel: 'Suspend listing',
                                    confirmVariant: 'danger',
                                  })
                                }
                              >
                                Suspend
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {(activeListingQuery.data?.pagination?.has_more || listingsPage > 1) && (
                <div className="pagination-controls">
                  <Button
                    variant="outline"
                    className="btn-sm"
                    disabled={listingsPage <= 1}
                    onClick={() => setListingsPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <span className="dash-sub">Page {listingsPage}</span>
                  <Button
                    variant="outline"
                    className="btn-sm"
                    disabled={!activeListingQuery.data?.pagination?.has_more}
                    onClick={() => setListingsPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* TAB 3: ORDERS & REFUNDS */}
      {activeTab === 'ORDERS' && (
        <section className="dash-panel" aria-label="Orders and refunds oversight">
          <div className="admin-filter-bar">
            <select
              aria-label="Filter orders by status"
              className="auth-input"
              value={orderStatus}
              onChange={(e) => {
                setOrderStatus(e.target.value);
                setOrdersPage(1);
              }}
            >
              <option value="">All statuses</option>
              <option value="CONFIRMED">Confirmed</option>
              <option value="HELD">Held</option>
              <option value="PENDING">Pending</option>
              <option value="CANCELLING">Cancelling</option>
              <option value="CANCELLED">Cancelled</option>
              <option value="FAILED">Failed</option>
            </select>
            <input
              type="date"
              aria-label="Filter orders by created date"
              className="auth-input"
              value={orderDate}
              onChange={(e) => {
                setOrderDate(e.target.value);
                setOrdersPage(1);
              }}
            />
          </div>

          {ordersQuery.isError ? (
            <ErrorMessage
              message={ordersQuery.error?.message || 'Unable to load orders.'}
              onRetry={ordersQuery.refetch}
            />
          ) : ordersQuery.isLoading ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
              <Skeleton variant="text" height={56} />
              <Skeleton variant="text" height={56} />
            </div>
          ) : (ordersQuery.data?.orders || []).length === 0 ? (
            <EmptyState
              title="No orders match those filters"
              description="Adjust the status or date filter to inspect marketplace orders."
            />
          ) : (
            <>
              <div className="dash-table-wrap">
                <table className="dash-table" aria-label="Admin orders and refunds">
                  <thead>
                    <tr>
                      <th scope="col">Order</th>
                      <th scope="col">Dates</th>
                      <th scope="col">Total</th>
                      <th scope="col">Status</th>
                      <th scope="col">Payment / Refunds</th>
                      <th scope="col" style={{ textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(ordersQuery.data?.orders || []).map((ord) => {
                      const canAdminCancel = ['PENDING', 'HELD', 'CONFIRMED'].includes(ord.status);
                      const failedRefunds = (ord.refunds || []).filter((r) => r.status === 'FAILED');
                      return (
                        <tr key={ord.id}>
                          <td>
                            <div style={{ fontFamily: 'var(--font-mono)', fontWeight: 600, fontSize: 'var(--font-size-xs)' }}>
                              #{ord.id.slice(0, 8).toUpperCase()}
                            </div>
                            <div className="dash-stat-meta">{formatDate(ord.created_at)}</div>
                          </td>
                          <td>{formatDateRange(ord.during)}</td>
                          <td style={{ fontWeight: 600 }}>
                            {formatMoney(ord.total_amount_minor, ord.currency)}
                          </td>
                          <td>
                            <Badge
                              variant={
                                ord.status === 'CONFIRMED'
                                  ? 'success'
                                  : ord.status === 'FAILED' || ord.status === 'CANCELLED'
                                    ? 'danger'
                                    : 'saffron'
                              }
                            >
                              {ord.status}
                            </Badge>
                          </td>
                          <td>
                            <div style={{ fontSize: 'var(--font-size-xs)' }}>
                              {ord.payment ? `Payment: ${ord.payment.status}` : 'Unpaid'}
                            </div>
                            {(ord.refunds || []).map((ref) => (
                              <div key={ref.id} className="dash-stat-meta">
                                Refund {ref.id.slice(0, 6)}: {ref.status} ({formatMoney(ref.amount_minor, ord.currency)})
                              </div>
                            ))}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <div style={{ display: 'inline-flex', gap: '0.4rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                              {failedRefunds.map((ref) => (
                                <Button
                                  key={ref.id}
                                  variant="saffron"
                                  className="btn-sm"
                                  onClick={() =>
                                    openActionModal({
                                      type: 'REFUND_RETRY',
                                      id: ref.id,
                                      title: `Retry failed refund ${ref.id.slice(0, 8)}?`,
                                      description: `Re-attempts refund of ${formatMoney(ref.amount_minor, ord.currency)} and logs an audit entry.`,
                                      confirmLabel: 'Retry refund',
                                      confirmVariant: 'teal',
                                    })
                                  }
                                >
                                  <RotateCcw size={13} aria-hidden="true" />
                                  <span>Retry refund</span>
                                </Button>
                              ))}
                              {canAdminCancel && (
                                <Button
                                  variant="danger"
                                  className="btn-sm"
                                  onClick={() =>
                                    openActionModal({
                                      type: 'ORDER_CANCEL',
                                      id: ord.id,
                                      title: `Admin-cancel order #${ord.id.slice(0, 8).toUpperCase()}?`,
                                      description:
                                        'Admin cancellations immediately release all venue & service inventory and issue a 100% refund if paid.',
                                      confirmLabel: 'Cancel order (100% refund)',
                                      confirmVariant: 'danger',
                                    })
                                  }
                                >
                                  Admin cancel
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {(ordersQuery.data?.pagination?.has_more || ordersPage > 1) && (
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
                    disabled={!ordersQuery.data?.pagination?.has_more}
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

      {/* TAB 4: AUDIT LOG VIEWER */}
      {activeTab === 'AUDIT' && (
        <section className="dash-panel" aria-label="Append-only audit log viewer">
          <div className="admin-filter-bar">
            <input
              type="search"
              className="auth-input"
              aria-label="Search audit logs"
              placeholder="Search reason, action, or request ID..."
              value={auditSearch}
              onChange={(e) => {
                setAuditSearch(e.target.value);
                setAuditPage(1);
              }}
            />
            <select
              aria-label="Filter audit logs by entity"
              className="auth-input"
              value={auditEntity}
              onChange={(e) => {
                setAuditEntity(e.target.value);
                setAuditPage(1);
              }}
            >
              <option value="">All entities</option>
              <option value="USER">User</option>
              <option value="PROPERTY">Property</option>
              <option value="SERVICE">Service</option>
              <option value="ORDER">Order</option>
              <option value="REFUND">Refund</option>
              <option value="REVIEW">Review</option>
              <option value="PACKAGE">Package</option>
            </select>
            <input
              type="date"
              aria-label="Filter audit logs by date"
              className="auth-input"
              value={auditDate}
              onChange={(e) => {
                setAuditDate(e.target.value);
                setAuditPage(1);
              }}
            />
          </div>

          {auditQuery.isError ? (
            <ErrorMessage
              message={auditQuery.error?.message || 'Unable to load audit logs.'}
              onRetry={auditQuery.refetch}
            />
          ) : auditQuery.isLoading ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
              <Skeleton variant="text" height={60} />
              <Skeleton variant="text" height={60} />
            </div>
          ) : (auditQuery.data?.audit_logs || []).length === 0 ? (
            <EmptyState
              title="No audit log entries yet"
              description="Every admin moderation, cancellation, and refund retry writes an immutable audit row here."
            />
          ) : (
            <>
              <div className="audit-list">
                {(auditQuery.data?.audit_logs || []).map((log) => (
                  <article key={log.id} className="audit-row">
                    <div className="audit-row-top">
                      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                        <Badge variant="teal">{log.action}</Badge>
                        <Badge variant="neutral">
                          {log.entity}
                          {log.entity_id ? ` · ${String(log.entity_id).slice(0, 8)}` : ''}
                        </Badge>
                      </div>
                      <span className="dash-stat-meta">{formatDate(log.created_at)}</span>
                    </div>
                    {log.reason && (
                      <p className="audit-reason">
                        <strong>Reason:</strong> {log.reason}
                      </p>
                    )}
                    <div className="audit-meta">
                      <span>Actor: {log.actor_id ? String(log.actor_id).slice(0, 8) : 'System'}</span>
                      {log.request_id && <span>Request: {log.request_id}</span>}
                    </div>
                    {(log.before_state || log.after_state) && (
                      <details className="audit-diff">
                        <summary>View before / after state</summary>
                        <pre>
                          {JSON.stringify(
                            { before: log.before_state, after: log.after_state },
                            null,
                            2,
                          )}
                        </pre>
                      </details>
                    )}
                  </article>
                ))}
              </div>

              {(auditQuery.data?.pagination?.has_more || auditPage > 1) && (
                <div className="pagination-controls">
                  <Button
                    variant="outline"
                    className="btn-sm"
                    disabled={auditPage <= 1}
                    onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <span className="dash-sub">Page {auditPage}</span>
                  <Button
                    variant="outline"
                    className="btn-sm"
                    disabled={!auditQuery.data?.pagination?.has_more}
                    onClick={() => setAuditPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      <ConfirmModal
        isOpen={Boolean(pendingAction)}
        onClose={() => !actionLoading && setPendingAction(null)}
        onConfirm={handleConfirmAction}
        title={pendingAction?.title || 'Confirm moderation action'}
        description={pendingAction?.description || ''}
        confirmLabel={pendingAction?.confirmLabel || 'Confirm'}
        confirmVariant={pendingAction?.confirmVariant || 'danger'}
        requireReason
        loading={actionLoading}
        error={actionError}
      />
    </div>
  );
}
