import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { MapContainer, TileLayer, Marker, Popup, useMapEvents, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Search } from 'lucide-react';
import { formatMoney } from '../../utils/money.js';
import { buildDateGuestQuery } from '../../utils/catalog.js';

function createPricePinIcon(priceText, isActive, isUnavailable) {
  const cls = `nestly-map-pin ${isActive ? 'is-active' : ''} ${
    isUnavailable ? 'is-unavailable' : ''
  }`;
  return L.divIcon({
    className: 'nestly-map-pin-wrapper',
    html: `<span class="${cls}">${priceText}</span>`,
    iconSize: [86, 32],
    iconAnchor: [43, 16],
  });
}

function MapBoundsTracker({ onBoundsMoved }) {
  useMapEvents({
    moveend(event) {
      const map = event.target;
      const bounds = map.getBounds();
      onBoundsMoved({
        north: Number(bounds.getNorth().toFixed(5)),
        south: Number(bounds.getSouth().toFixed(5)),
        east: Number(bounds.getEast().toFixed(5)),
        west: Number(bounds.getWest().toFixed(5)),
      });
    },
  });
  return null;
}

function MapFitToMarkers({ points, hasExplicitBbox }) {
  const map = useMap();

  useEffect(() => {
    if (hasExplicitBbox || points.length === 0) return;
    if (points.length === 1) {
      map.setView([points[0].lat, points[0].lng], 12, { animate: false });
      return;
    }
    const bounds = L.latLngBounds(points.map((p) => [p.lat, p.lng]));
    map.fitBounds(bounds, { padding: [40, 40], maxZoom: 13, animate: false });
  }, [map, points, hasExplicitBbox]);

  return null;
}

export function ResultsMap({
  properties = [],
  unavailableIds = new Set(),
  hoveredId = null,
  dateParams = null,
  hasExplicitBbox = false,
  onSearchArea,
}) {
  const [pendingBounds, setPendingBounds] = useState(null);

  const mappable = useMemo(
    () =>
      properties.filter(
        (p) =>
          p.latitude !== null &&
          p.latitude !== undefined &&
          p.longitude !== null &&
          p.longitude !== undefined &&
          Number.isFinite(Number(p.latitude)) &&
          Number.isFinite(Number(p.longitude)),
      ),
    [properties],
  );

  const points = useMemo(
    () => mappable.map((p) => ({ lat: Number(p.latitude), lng: Number(p.longitude) })),
    [mappable],
  );

  const defaultCenter = points.length > 0 ? [points[0].lat, points[0].lng] : [20.5937, 78.9629];
  const queryStr = dateParams ? buildDateGuestQuery(dateParams) : '';

  return (
    <div className="results-map-container" data-testid="results-map">
      {pendingBounds && (
        <button
          type="button"
          className="results-search-area-btn"
          onClick={() => {
            onSearchArea?.(pendingBounds);
            setPendingBounds(null);
          }}
        >
          <Search size={15} aria-hidden="true" />
          <span>Search this area</span>
        </button>
      )}

      <MapContainer
        center={defaultCenter}
        zoom={points.length > 0 ? 11 : 5}
        scrollWheelZoom
        className="results-leaflet-map"
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />

        <MapFitToMarkers points={points} hasExplicitBbox={hasExplicitBbox} />
        <MapBoundsTracker onBoundsMoved={(b) => setPendingBounds(b)} />

        {mappable.map((prop) => {
          const isUnavail = unavailableIds.has(prop.id);
          const priceLabel = formatMoney(prop.pricing_minor);
          const icon = createPricePinIcon(priceLabel, hoveredId === prop.id, isUnavail);
          return (
            <Marker
              key={prop.id}
              position={[Number(prop.latitude), Number(prop.longitude)]}
              icon={icon}
              title={`${prop.title} — ${priceLabel} per day`}
              alt={`${prop.title} — ${priceLabel} per day`}
            >
              <Popup>
                <div className="map-popup-card">
                  {prop.cover_image_url && (
                    <img
                      src={prop.cover_image_url}
                      alt={prop.title}
                      width={220}
                      height={130}
                      className="map-popup-img"
                    />
                  )}
                  <div className="map-popup-title">{prop.title}</div>
                  <div className="map-popup-meta">
                    {prop.city || prop.location} · {priceLabel} / day
                  </div>
                  {isUnavail && (
                    <div className="map-popup-unavail">Unavailable for your dates</div>
                  )}
                  <Link
                    to={`/properties/${prop.id}${queryStr}`}
                    className="map-popup-link"
                  >
                    View venue
                  </Link>
                </div>
              </Popup>
            </Marker>
          );
        })}
      </MapContainer>
    </div>
  );
}
