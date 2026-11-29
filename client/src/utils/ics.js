/**
 * Pure client-side RFC 5545 (.ics) calendar event builder for Nestly bookings.
 */

function escapeIcsText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function formatIcsUtcStamp(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '19700101T000000Z';
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

/**
 * Parse a PostgreSQL tstzrange string like '["2026-12-20 00:00:00+00","2026-12-22 00:00:00+00")'
 * into { start: Date, end: Date } or null.
 */
export function parseDuringRange(during) {
  if (!during) return null;
  if (typeof during === 'object' && during.start && during.end) {
    const start = new Date(during.start);
    const end = new Date(during.end);
    return !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())
      ? { start, end }
      : null;
  }
  if (typeof during !== 'string') return null;
  const trimmed = during.trim();
  const inner = trimmed.replace(/^[([[]/, '').replace(/[)\]]$/, '');
  const parts = inner.split(',');
  if (parts.length < 2) return null;
  const rawStart = parts[0].replace(/^"|"$/g, '').trim();
  const rawEnd = parts[1].replace(/^"|"$/g, '').trim();
  const start = new Date(rawStart);
  const end = new Date(rawEnd);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  return { start, end };
}

/**
 * Build an RFC 5545 .ics string for a Nestly order.
 */
export function buildOrderIcs(order, { now = new Date() } = {}) {
  const range = parseDuringRange(order?.during);
  const start = range?.start || new Date(order?.created_at || now);
  const end = range?.end || new Date(start.getTime() + 24 * 60 * 60 * 1000);

  const items = Array.isArray(order?.items) ? order.items : [];
  const venueItem = items.find((i) => i.resource_type === 'PROPERTY');
  const serviceItems = items.filter((i) => i.resource_type === 'SERVICE');

  const summary = venueItem?.title
    ? `Nestly Event: ${venueItem.title}`
    : `Nestly Booking #${String(order?.id || '').slice(0, 8)}`;

  const location =
    order?.property_location ||
    order?.property_city ||
    venueItem?.location ||
    venueItem?.city ||
    '';

  const descLines = [
    `Order Reference: #${String(order?.id || '').slice(0, 8).toUpperCase()}`,
    `Status: ${order?.status || 'CONFIRMED'}`,
    `Guests: ${order?.guest_count || 1}`,
  ];
  if (venueItem) {
    descLines.push(`Venue: ${venueItem.title}`);
  }
  if (serviceItems.length > 0) {
    descLines.push('Booked Event Services:');
    for (const svc of serviceItems) {
      const providerPart = svc.provider_business_name ? ` (${svc.provider_business_name})` : '';
      const slotPart = svc.slot ? ` on ${svc.slot}` : '';
      descLines.push(`- ${svc.title}${providerPart} x${svc.quantity}${slotPart}`);
    }
  }
  descLines.push('Managed on Nestly Marketplace.');

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Nestly Marketplace//Event Itinerary//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:nestly-order-${order?.id || 'booking'}@nestly.local`,
    `DTSTAMP:${formatIcsUtcStamp(now)}`,
    `DTSTART:${formatIcsUtcStamp(start)}`,
    `DTEND:${formatIcsUtcStamp(end)}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    ...(location ? [`LOCATION:${escapeIcsText(location)}`] : []),
    `DESCRIPTION:${escapeIcsText(descLines.join('\n'))}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return `${lines.join('\r\n')}\r\n`;
}

/**
 * Trigger a browser download of the generated .ics file.
 */
export function downloadOrderIcs(order) {
  const icsContent = buildOrderIcs(order);
  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `nestly-booking-${String(order?.id || 'event').slice(0, 8)}.ics`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return icsContent;
}
