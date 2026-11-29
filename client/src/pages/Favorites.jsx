import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Heart, Building2, Sparkles } from 'lucide-react';
import { favoritesApi } from '../api/favorites.js';
import { useFavorites } from '../context/FavoritesContext.jsx';
import { useEventPlan } from '../context/EventPlanContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { ResponsiveImage } from '../components/common/ResponsiveImage.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { Button } from '../components/common/Button.jsx';
import { Chip } from '../components/common/Chip.jsx';
import { Price } from '../components/common/Price.jsx';
import { Skeleton } from '../components/common/Skeleton.jsx';
import { EmptyState } from '../components/common/EmptyState.jsx';
import { ErrorMessage } from '../components/common/ErrorMessage.jsx';
import { getServiceCategoryMeta } from '../utils/catalog.js';
import './Favorites.css';

export function Favorites() {
  useDocumentTitle('Favourites');
  const [tab, setTab] = useState('PROPERTY');
  const { toggleFavorite } = useFavorites();
  const { addService, isServiceInPlan, openDrawer } = useEventPlan();
  const { showToast } = useToast();

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['favorites', 'page'],
    queryFn: () => favoritesApi.listFavorites({ limit: 50 }),
  });

  const allFavorites = data?.favorites || [];
  const venues = allFavorites.filter((f) => f.resource_type === 'PROPERTY');
  const services = allFavorites.filter((f) => f.resource_type === 'SERVICE');
  const activeItems = tab === 'PROPERTY' ? venues : services;

  return (
    <div className="container favorites-page">
      <div className="favorites-header">
        <div>
          <h1 className="favorites-title">Your favourites</h1>
          <p className="favorites-sub">
            Shortlist venues and event services so you can book your celebration faster.
          </p>
        </div>
      </div>

      <div className="favorites-tabs" role="group" aria-label="Favourite categories">
        <Chip
          selected={tab === 'PROPERTY'}
          onClick={() => setTab('PROPERTY')}
        >
          <Building2 size={15} aria-hidden="true" />
          <span>Venues ({venues.length})</span>
        </Chip>
        <Chip
          variant="saffron"
          selected={tab === 'SERVICE'}
          onClick={() => setTab('SERVICE')}
        >
          <Sparkles size={15} aria-hidden="true" />
          <span>Event services ({services.length})</span>
        </Chip>
      </div>

      {isError && (
        <ErrorMessage
          message={error?.message || 'Unable to load your favourites.'}
          onRetry={refetch}
        />
      )}

      {isLoading ? (
        <div className="favorites-grid">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} variant="card" />
          ))}
        </div>
      ) : activeItems.length === 0 ? (
        <EmptyState
          title={tab === 'PROPERTY' ? 'No saved venues yet' : 'No saved event services yet'}
          description={
            tab === 'PROPERTY'
              ? 'Tap the heart on any venue while browsing to keep it here.'
              : 'Tap the heart on catering, decor, photography or DJ services to build your shortlist.'
          }
          actionLabel={tab === 'PROPERTY' ? 'Explore venues' : 'Explore services'}
          actionTo={tab === 'PROPERTY' ? '/properties' : '/services'}
        />
      ) : (
        <div className="favorites-grid">
          {activeItems.map((fav) => {
            const item = fav.item || fav.resource || {};
            const isProp = fav.resource_type === 'PROPERTY';
            const title = item.title || (isProp ? 'Saved venue' : 'Saved service');
            const detailHref = isProp
              ? `/properties/${fav.resource_id}`
              : `/services/${fav.resource_id}`;
            const catMeta = !isProp ? getServiceCategoryMeta(item.category) : null;

            return (
              <article key={`${fav.resource_type}-${fav.resource_id}`} className="fav-card">
                <div className="fav-card-media">
                  <Link to={detailHref} style={{ display: 'block', width: '100%', height: '100%' }}>
                    <ResponsiveImage
                      src={item.cover_image_url || null}
                      srcSet={item.cover_image_srcset || null}
                      sizes="(max-width: 640px) 92vw, 380px"
                      alt={title}
                      width={480}
                      height={360}
                      className="fav-card-img"
                    />
                  </Link>
                  <button
                    type="button"
                    className="venue-card-fav-btn is-favorited"
                    onClick={() =>
                      toggleFavorite(fav.resource_type, fav.resource_id, {
                        currentHint: true,
                        label: title,
                      })
                    }
                    aria-pressed="true"
                    aria-label={`Remove ${title} from favourites`}
                  >
                    <Heart size={18} aria-hidden="true" />
                  </button>
                </div>

                <div className="fav-card-body">
                  {catMeta && (
                    <div>
                      <Badge variant="saffron">{catMeta.label}</Badge>
                    </div>
                  )}
                  <h2 className="fav-card-title">
                    <Link to={detailHref} style={{ color: 'inherit', textDecoration: 'none' }}>
                      {title}
                    </Link>
                  </h2>
                  <div className="fav-card-meta">
                    {isProp ? item.city || item.location || 'India' : item.provider_business_name || 'Event service'}
                  </div>
                  <div className="fav-card-footer">
                    {Number.isSafeInteger(Number(isProp ? item.pricing_minor : item.price_minor)) && (
                      <Price
                        amountMinor={Number(isProp ? item.pricing_minor : item.price_minor)}
                        suffix={!isProp && item.kind === 'capacity' ? '/ slot' : '/ day'}
                      />
                    )}
                    <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                      {!isProp && (
                        <Button
                          variant={isServiceInPlan(fav.resource_id) ? 'secondary' : 'saffron'}
                          className="btn-sm"
                          onClick={() => {
                            addService({ ...item, id: fav.resource_id });
                            showToast(`Added "${title}" to your event plan`, { variant: 'success' });
                            openDrawer();
                          }}
                        >
                          {isServiceInPlan(fav.resource_id) ? 'In plan' : 'Add to plan'}
                        </Button>
                      )}
                      <Link to={detailHref} className="btn btn-teal btn-sm">
                        {isProp ? 'View venue' : 'View service'}
                      </Link>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
