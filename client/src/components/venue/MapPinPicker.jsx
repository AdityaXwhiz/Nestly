import { useEffect } from 'react';
import { MapContainer, TileLayer, Marker, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const DEFAULT_INDIA_CENTER = [20.5937, 78.9629];

export const CITY_COORDINATES = {
  Goa: [15.4909, 73.8278],
  Jaipur: [26.9124, 75.7873],
  Udaipur: [24.5854, 73.7125],
  Mumbai: [19.076, 72.8777],
  Bengaluru: [12.9716, 77.5946],
  Hyderabad: [17.385, 78.4867],
  Kochi: [9.9312, 76.2673],
  'New Delhi': [28.6139, 77.209],
};

function createPinIcon() {
  return L.divIcon({
    className: 'nestly-pin-picker-icon',
    html: '<span style="display:inline-block;width:20px;height:20px;border-radius:9999px;background:#C93A52;border:3px solid #FFFFFF;box-shadow:0 3px 10px rgba(27,36,48,0.4);"></span>',
    iconSize: [20, 20],
    iconAnchor: [10, 10],
  });
}

function ClickHandler({ onPick }) {
  useMapEvents({
    click(e) {
      onPick(Number(e.latlng.lat.toFixed(5)), Number(e.latlng.lng.toFixed(5)));
    },
  });
  return null;
}

function RecenterOnCoords({ lat, lng }) {
  const map = useMap();
  useEffect(() => {
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      map.setView([lat, lng], Math.max(map.getZoom(), 11), { animate: false });
    }
  }, [lat, lng, map]);
  return null;
}

export function MapPinPicker({ latitude, longitude, onChange }) {
  const hasCoords =
    latitude !== '' &&
    latitude !== null &&
    latitude !== undefined &&
    longitude !== '' &&
    longitude !== null &&
    longitude !== undefined &&
    Number.isFinite(Number(latitude)) &&
    Number.isFinite(Number(longitude));

  const lat = hasCoords ? Number(latitude) : null;
  const lng = hasCoords ? Number(longitude) : null;
  const center = hasCoords ? [lat, lng] : DEFAULT_INDIA_CENTER;

  return (
    <div
      style={{
        height: '290px',
        width: '100%',
        borderRadius: 'var(--radius-lg)',
        overflow: 'hidden',
        border: '1px solid var(--color-line)',
      }}
    >
      <MapContainer
        center={center}
        zoom={hasCoords ? 12 : 5}
        scrollWheelZoom={false}
        style={{ height: '100%', width: '100%' }}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <ClickHandler onPick={(newLat, newLng) => onChange(newLat, newLng)} />
        {hasCoords && <RecenterOnCoords lat={lat} lng={lng} />}
        {hasCoords && (
          <Marker
            position={[lat, lng]}
            icon={createPinIcon()}
            title="Selected venue location pin"
            alt="Selected venue location pin"
          />
        )}
      </MapContainer>
    </div>
  );
}
