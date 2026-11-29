import {
  UtensilsCrossed,
  Flower2,
  Cake,
  Camera,
  Video,
  Music,
  Sparkles,
  Palette,
  Lightbulb,
  Armchair,
  Heart,
  PartyPopper,
  Briefcase,
  Baby,
  GlassWater,
  Gem,
} from 'lucide-react';

export const EVENT_TYPES = [
  { value: 'wedding', label: 'Wedding', icon: Heart },
  { value: 'birthday', label: 'Birthday', icon: PartyPopper },
  { value: 'corporate', label: 'Corporate', icon: Briefcase },
  { value: 'baby_shower', label: 'Baby shower', icon: Baby },
  { value: 'reception', label: 'Reception', icon: GlassWater },
  { value: 'anniversary', label: 'Anniversary', icon: Gem },
];

export const SERVICE_CATEGORIES = [
  { value: 'catering', label: 'Catering', shortLabel: 'Catering', icon: UtensilsCrossed },
  { value: 'decoration', label: 'Decoration', shortLabel: 'Decoration', icon: Flower2 },
  { value: 'cake', label: 'Cakes & Bakery', shortLabel: 'Cake', icon: Cake },
  { value: 'photography', label: 'Photography', shortLabel: 'Photo', icon: Camera },
  { value: 'videography', label: 'Videography', shortLabel: 'Video', icon: Video },
  { value: 'music_and_dj', label: 'Music & DJ', shortLabel: 'Music & DJ', icon: Music },
  { value: 'live_entertainment', label: 'Live Entertainment', shortLabel: 'Live Acts', icon: Sparkles },
  { value: 'makeup_and_mehendi', label: 'Makeup & Mehendi', shortLabel: 'Makeup', icon: Palette },
  { value: 'lighting_and_sound', label: 'Lighting & Sound', shortLabel: 'Lighting', icon: Lightbulb },
  { value: 'rentals', label: 'Event Rentals', shortLabel: 'Rentals', icon: Armchair },
];

export const PROPERTY_TYPES = [
  { value: 'villa', label: 'Villa' },
  { value: 'farmhouse', label: 'Farmhouse' },
  { value: 'banquet', label: 'Banquet Hall' },
  { value: 'garden', label: 'Garden & Lawn' },
  { value: 'rooftop', label: 'Rooftop' },
  { value: 'heritage', label: 'Heritage' },
  { value: 'resort', label: 'Resort' },
];

export const COMMON_AMENITIES = [
  { value: 'pool', label: 'Swimming pool' },
  { value: 'lawn', label: 'Event lawn' },
  { value: 'parking', label: 'Parking' },
  { value: 'ac', label: 'Air conditioning' },
  { value: 'wifi', label: 'Wi-Fi' },
  { value: 'kitchen', label: 'Commercial kitchen' },
  { value: 'sound_system', label: 'Sound system' },
  { value: 'stage', label: 'Stage' },
  { value: 'backup_power', label: 'Backup power' },
  { value: 'valet', label: 'Valet' },
];

const CATEGORY_MAP = new Map(SERVICE_CATEGORIES.map((c) => [c.value, c]));
CATEGORY_MAP.set('music', SERVICE_CATEGORIES.find((c) => c.value === 'music_and_dj'));

export function getServiceCategoryMeta(category) {
  const key = String(category || '').toLowerCase();
  return (
    CATEGORY_MAP.get(key) || {
      value: key,
      label: formatSlugLabel(key || 'Service'),
      shortLabel: formatSlugLabel(key || 'Service'),
      icon: Sparkles,
    }
  );
}

export function formatSlugLabel(slug) {
  return String(slug || '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Pure guest-favourite eligibility rule (must only appear when rating >= 4.8 AND reviews >= 5).
 */
export function isGuestFavourite(item) {
  if (!item) return false;
  return Number(item.rating_avg || 0) >= 4.8 && Number(item.rating_count || 0) >= 5;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validates search/booking date range (YYYY-MM-DD):
 * - not in the past
 * - end strictly after start
 * - window at most 90 days
 */
export function validateDateRange(from, to) {
  if (!from && !to) return { valid: true, error: null };
  if (!from || !to) {
    return { valid: false, error: 'Choose both a start date and an end date.' };
  }
  if (!ISO_DATE_RE.test(from) || !ISO_DATE_RE.test(to)) {
    return { valid: false, error: 'Dates must be in YYYY-MM-DD format.' };
  }

  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate(),
  ).padStart(2, '0')}`;

  if (from < todayStr) {
    return { valid: false, error: 'Start date cannot be in the past.' };
  }
  if (to <= from) {
    return { valid: false, error: 'End date must be after the start date.' };
  }

  const fromMs = Date.parse(`${from}T00:00:00Z`);
  const toMs = Date.parse(`${to}T00:00:00Z`);
  const diffDays = Math.round((toMs - fromMs) / (24 * 60 * 60 * 1000));
  if (diffDays > 90) {
    return { valid: false, error: 'Date range cannot exceed 90 days.' };
  }
  return { valid: true, error: null, days: diffDays };
}

/**
 * Builds query string carrying chosen dates & guests to venue detail and booking builder.
 */
export function buildDateGuestQuery({ from, to, guests } = {}) {
  const params = new URLSearchParams();
  if (from && ISO_DATE_RE.test(from)) params.set('from', from);
  if (to && ISO_DATE_RE.test(to)) params.set('to', to);
  if (guests && Number(guests) > 0) params.set('guests', String(Math.floor(Number(guests))));
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}
