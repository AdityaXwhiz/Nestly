import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

function createVenueMarkerIcon() {
  return L.divIcon({
    className: 'nestly-venue-pin-wrap',
    html: '<span style="display:inline-block;width:18px;height:18px;border-radius:9999px;background:#0F766E;border:3px solid #FFFFFF;box-shadow:0 2px 8px rgba(27,36,48,0.35);"></span>',
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });
}

export function VenueLocationMap({ latitude, longitude, title, city }) {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  return (
    <div
      style={{
        height: '320px',
        width: '100%',
        borderRadius: 'var(--radius-lg)',
        overflow: 'hidden',
        border: '1px solid var(--color-line)',
      }}
    >
      <MapContainer center={[lat, lng]} zoom={13} scrollWheelZoom={false} style={{ height: '100%', width: '100%' }}>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <Marker
          position={[lat, lng]}
          icon={createVenueMarkerIcon()}
          title={title || 'Venue location'}
          alt={title || 'Venue location'}
        >
          <Popup>
            <strong>{title}</strong>
            {city ? <div>{city}</div> : null}
          </Popup>
        </Marker>
      </MapContainer>
    </div>
  );
}
