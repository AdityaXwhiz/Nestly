import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Building2, Calendar } from 'lucide-react';
import { usersApi } from '../api/users.js';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { Avatar } from '../components/common/Avatar.jsx';
import { Rating } from '../components/common/Rating.jsx';
import { VenueCard } from '../components/common/VenueCard.jsx';
import { Skeleton } from '../components/common/Skeleton.jsx';
import { ErrorMessage } from '../components/common/ErrorMessage.jsx';
import { EmptyState } from '../components/common/EmptyState.jsx';
import { formatDate } from '../utils/date.js';
import './HostProfile.css';

export function HostProfile() {
  const { id } = useParams();

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['host', 'detail', id],
    queryFn: () => usersApi.getPublicHostDetail(id),
    enabled: Boolean(id),
    retry: false,
  });

  const host = data?.host || null;
  const listings = data?.listings || [];
  useDocumentTitle(host ? `${host.first_name} — Host Profile` : 'Host Profile');

  if (isLoading) {
    return (
      <div className="container host-profile-page">
        <Skeleton variant="card" style={{ maxWidth: 520 }} />
      </div>
    );
  }

  if (isError || !host) {
    return (
      <div className="container host-profile-page" style={{ maxWidth: 600 }}>
        <ErrorMessage
          title="Host profile not found"
          message={error?.message || 'This host profile is unavailable.'}
        />
        <div style={{ marginTop: '1rem' }}>
          <Link to="/properties" className="btn btn-outline">
            Browse all venues
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="container host-profile-page">
      <div style={{ marginBottom: '1rem' }}>
        <Link to="/properties" className="venue-back-link">
          <ArrowLeft size={16} aria-hidden="true" />
          <span>Back to venues</span>
        </Link>
      </div>

      <section className="host-profile-hero" aria-label="Host summary">
        <Avatar src={host.avatar_url} name={host.first_name} size="xl" />
        <div>
          <h1 className="host-profile-name">Hosted by {host.first_name}</h1>
          <div className="host-profile-stats">
            <Rating avg={host.rating_avg} count={host.rating_count} />
            <span>
              <Building2 size={15} style={{ verticalAlign: '-2px', marginRight: 4 }} aria-hidden="true" />
              {host.listing_count} active {host.listing_count === 1 ? 'venue' : 'venues'}
            </span>
            {host.member_since && (
              <span>
                <Calendar size={15} style={{ verticalAlign: '-2px', marginRight: 4 }} aria-hidden="true" />
                Hosting since {formatDate(host.member_since, { month: 'long', year: 'numeric' })}
              </span>
            )}
          </div>
        </div>
      </section>

      <section aria-labelledby="host-venues-heading">
        <h2
          id="host-venues-heading"
          style={{ margin: '0 0 1.25rem', fontSize: 'var(--font-size-xl)', fontWeight: 600 }}
        >
          Venues by {host.first_name}
        </h2>

        {listings.length === 0 ? (
          <EmptyState
            title="No active venues listed right now"
            description="Check back soon or browse other event spaces across India."
            actionLabel="Explore venues"
            actionTo="/properties"
          />
        ) : (
          <div className="host-listings-grid">
            {listings.map((venue) => (
              <VenueCard
                key={venue.id}
                venue={venue}
                showServicesHint
                priceSuffix="/ day"
                headingLevel="h3"
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
