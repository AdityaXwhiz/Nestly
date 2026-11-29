import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Upload,
  Star,
  Trash2,
  ChevronLeft,
  ChevronRight,
  MapPin,
  Home as HomeIcon,
  Trees,
  Building2,
  Sun,
  Waves,
  Landmark,
  Flower2,
  Palmtree,
  Camera,
  Warehouse,
} from 'lucide-react';
import { propertiesApi } from '../api/properties.js';
import { uploadFileWithProgress } from '../utils/upload.js';
import { getFriendlyErrorMessage } from '../utils/errors.js';
import { EVENT_TYPES, COMMON_AMENITIES } from '../utils/catalog.js';
import { useToast } from '../context/ToastContext.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { MapPinPicker, CITY_COORDINATES } from '../components/venue/MapPinPicker.jsx';
import { Button } from '../components/common/Button.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { Chip } from '../components/common/Chip.jsx';
import { Spinner } from '../components/common/Spinner.jsx';
import { ErrorMessage } from '../components/common/ErrorMessage.jsx';
import { ConfirmModal } from '../components/common/ConfirmModal.jsx';
import './HostPropertyForm.css';

const WIZARD_STEPS = [
  { id: 1, label: 'Type & Basics' },
  { id: 2, label: 'Location & Pin' },
  { id: 3, label: 'Capacity & Price' },
  { id: 4, label: 'Amenities' },
  { id: 5, label: 'Photos & Publish' },
];

const WIZARD_PROPERTY_TYPES = [
  { value: 'villa', label: 'Villa', icon: HomeIcon },
  { value: 'farmhouse', label: 'Farmhouse', icon: Trees },
  { value: 'banquet_hall', label: 'Banquet Hall', icon: Building2 },
  { value: 'rooftop', label: 'Rooftop', icon: Sun },
  { value: 'beachfront', label: 'Beachfront', icon: Waves },
  { value: 'heritage', label: 'Heritage', icon: Landmark },
  { value: 'garden', label: 'Garden & Lawn', icon: Flower2 },
  { value: 'resort', label: 'Resort', icon: Palmtree },
  { value: 'studio', label: 'Studio', icon: Camera },
  { value: 'loft', label: 'Loft', icon: Warehouse },
];

export function HostPropertyForm() {
  const { id: routePropertyId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const fileInputRef = useRef(null);

  const [createdId, setCreatedId] = useState(null);
  const activePropertyId =
    routePropertyId && routePropertyId !== 'new' ? routePropertyId : createdId;
  const isNew = !activePropertyId;

  useDocumentTitle(isNew ? 'Add New Venue' : 'Edit Venue');

  const [step, setStep] = useState(1);
  const [formData, setFormData] = useState({
    property_type: 'villa',
    title: '',
    description: '',
    supported_event_types: ['wedding', 'birthday'],
    city: 'Goa',
    state: 'Goa',
    location: '',
    latitude: CITY_COORDINATES.Goa[0],
    longitude: CITY_COORDINATES.Goa[1],
    capacity: 80,
    price_major: 25000,
    highlights: [],
    amenities: ['wifi', 'parking'],
    status: 'ACTIVE',
  });

  const [customAmenity, setCustomAmenity] = useState('');
  const [customHighlight, setCustomHighlight] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [stepError, setStepError] = useState('');

  // Photo state
  const [isUploading, setIsUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [imageError, setImageError] = useState('');
  const [pendingDeleteImage, setPendingDeleteImage] = useState(null);
  const [deletingImage, setDeletingImage] = useState(false);

  const { data: property, isLoading } = useQuery({
    queryKey: ['property-edit', activePropertyId],
    queryFn: async () => {
      const mine = await propertiesApi.getMyProperties();
      const found = mine.find((p) => p.id === activePropertyId);
      return found || propertiesApi.getPropertyById(activePropertyId);
    },
    enabled: Boolean(activePropertyId),
  });

  useEffect(() => {
    if (property) {
      const minor = property.pricing_minor ?? property.price_minor;
      setFormData({
        property_type: property.property_type || 'villa',
        title: property.title || '',
        description: property.description || '',
        supported_event_types: Array.isArray(property.supported_event_types)
          ? property.supported_event_types
          : [],
        city: property.city || '',
        state: property.state || '',
        location: property.location || '',
        latitude: property.latitude ?? '',
        longitude: property.longitude ?? '',
        capacity: property.capacity || 50,
        price_major: minor ? Math.round(Number(minor) / 100) : 10000,
        highlights: Array.isArray(property.highlights) ? property.highlights : [],
        amenities: Array.isArray(property.amenities) ? property.amenities : [],
        status: property.status || 'ACTIVE',
      });
    }
  }, [property]);

  const setField = (key, value) => {
    setFormData((prev) => ({ ...prev, [key]: value }));
    if (stepError) setStepError('');
  };

  const toggleInArray = (key, value) => {
    setFormData((prev) => {
      const list = Array.isArray(prev[key]) ? prev[key] : [];
      const next = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
      return { ...prev, [key]: next };
    });
  };

  const handleCityPreset = (cityName) => {
    const coords = CITY_COORDINATES[cityName];
    setFormData((prev) => ({
      ...prev,
      city: cityName,
      location: prev.location || cityName,
      ...(coords ? { latitude: coords[0], longitude: coords[1] } : {}),
    }));
  };

  const validateCurrentStep = (targetStep = step) => {
    if (targetStep === 1) {
      if (formData.title.trim().length < 3) {
        setStepError('Please enter a venue title of at least 3 characters.');
        return false;
      }
      if (formData.description.trim().length < 10) {
        setStepError('Please add a description of at least 10 characters.');
        return false;
      }
    }
    if (targetStep === 2) {
      if (!formData.city.trim() && !formData.location.trim()) {
        setStepError('Please provide a city or venue address.');
        return false;
      }
    }
    if (targetStep === 3) {
      const cap = parseInt(formData.capacity, 10);
      const price = Number(formData.price_major);
      if (!Number.isFinite(cap) || cap < 1) {
        setStepError('Capacity must be at least 1 guest.');
        return false;
      }
      if (!Number.isFinite(price) || price < 0) {
        setStepError('Please enter a valid price per day in INR.');
        return false;
      }
    }
    setStepError('');
    return true;
  };

  const buildPayload = (statusOverride = null) => {
    const hasLat = formData.latitude !== '' && formData.latitude !== null && Number.isFinite(Number(formData.latitude));
    const hasLng = formData.longitude !== '' && formData.longitude !== null && Number.isFinite(Number(formData.longitude));
    return {
      title: formData.title.trim(),
      description: formData.description.trim(),
      property_type: formData.property_type,
      city: formData.city.trim() || undefined,
      state: formData.state.trim(),
      location: formData.location.trim() || formData.city.trim(),
      latitude: hasLat && hasLng ? Number(formData.latitude) : null,
      longitude: hasLat && hasLng ? Number(formData.longitude) : null,
      capacity: parseInt(formData.capacity, 10),
      pricing_minor: Math.round(Number(formData.price_major) * 100),
      currency: 'INR',
      amenities: formData.amenities,
      highlights: formData.highlights,
      supported_event_types: formData.supported_event_types,
      status: statusOverride || (formData.status === 'SUSPENDED' ? 'ACTIVE' : formData.status),
    };
  };

  const persistListing = async ({ statusOverride = null, redirectAfter = false } = {}) => {
    if (!validateCurrentStep(1) || !validateCurrentStep(2) || !validateCurrentStep(3)) {
      return null;
    }
    setIsSaving(true);
    setStepError('');
    try {
      const payload = buildPayload(statusOverride);
      if (isNew) {
        const created = await propertiesApi.createProperty(payload);
        setCreatedId(created.id);
        await queryClient.invalidateQueries({ queryKey: ['host-properties'] });
        await queryClient.invalidateQueries({ queryKey: ['host-stats'] });
        if (redirectAfter) {
          showToast(`"${created.title}" published!`, { variant: 'success' });
          navigate('/host/properties');
        } else {
          showToast('Draft created! Now add photos and publish when ready.', { variant: 'success' });
        }
        return created;
      }

      const updated = await propertiesApi.updateProperty(activePropertyId, payload);
      await queryClient.invalidateQueries({ queryKey: ['host-properties'] });
      await queryClient.invalidateQueries({ queryKey: ['host-stats'] });
      await queryClient.invalidateQueries({ queryKey: ['property-edit', activePropertyId] });
      showToast(
        statusOverride === 'ACTIVE'
          ? `"${updated.title}" is now published!`
          : statusOverride === 'INACTIVE'
            ? `"${updated.title}" saved as draft.`
            : 'Venue details saved.',
        { variant: 'success' },
      );
      if (redirectAfter) {
        navigate('/host/properties');
      }
      return updated;
    } catch (err) {
      setStepError(getFriendlyErrorMessage(err));
      return null;
    } finally {
      setIsSaving(false);
    }
  };

  const handleNextStep = async () => {
    if (!validateCurrentStep(step)) return;
    if (step === 4 && isNew) {
      const created = await persistListing({ statusOverride: 'INACTIVE', redirectAfter: false });
      if (created) {
        setStep(5);
      }
      return;
    }
    setStep((s) => Math.min(5, s + 1));
  };

  const handleFileSelect = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activePropertyId) return;

    setImageError('');
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      setImageError('Only JPEG, PNG, and WebP images are allowed.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setImageError('Image size cannot exceed 5 MB.');
      return;
    }

    try {
      setIsUploading(true);
      setUploadPercent(0);
      const { upload_url, image_id } = await propertiesApi.requestImageUploadUrl(activePropertyId, {
        content_type: file.type,
        size_bytes: file.size,
      });
      await uploadFileWithProgress({
        uploadUrl: upload_url,
        file,
        onProgress: setUploadPercent,
      });
      await propertiesApi.confirmPropertyImage(activePropertyId, image_id);
      await queryClient.invalidateQueries({ queryKey: ['property-edit', activePropertyId] });
      await queryClient.invalidateQueries({ queryKey: ['host-properties'] });
      showToast('Photo uploaded and verified.', { variant: 'success' });
    } catch (err) {
      setImageError(getFriendlyErrorMessage(err));
    } finally {
      setIsUploading(false);
      setUploadPercent(0);
    }
  };

  const images = Array.isArray(property?.images) ? property.images : [];

  const handleMoveImage = async (index, direction) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= images.length || !activePropertyId) return;
    const nextOrder = [...images];
    const [moved] = nextOrder.splice(index, 1);
    nextOrder.splice(targetIdx, 0, moved);
    try {
      await propertiesApi.reorderPropertyImages(
        activePropertyId,
        nextOrder.map((img) => img.id),
      );
      await queryClient.invalidateQueries({ queryKey: ['property-edit', activePropertyId] });
      showToast('Photo order updated.', { variant: 'success' });
    } catch (err) {
      setImageError(getFriendlyErrorMessage(err));
    }
  };

  const handleSetCover = async (imageId) => {
    if (!activePropertyId) return;
    try {
      await propertiesApi.setPropertyCoverImage(activePropertyId, imageId);
      await queryClient.invalidateQueries({ queryKey: ['property-edit', activePropertyId] });
      await queryClient.invalidateQueries({ queryKey: ['host-properties'] });
      showToast('Cover photo updated.', { variant: 'success' });
    } catch (err) {
      setImageError(getFriendlyErrorMessage(err));
    }
  };

  const handleConfirmDeleteImage = async () => {
    if (!pendingDeleteImage || !activePropertyId) return;
    setDeletingImage(true);
    try {
      await propertiesApi.deletePropertyImage(activePropertyId, pendingDeleteImage.id);
      await queryClient.invalidateQueries({ queryKey: ['property-edit', activePropertyId] });
      await queryClient.invalidateQueries({ queryKey: ['host-properties'] });
      setPendingDeleteImage(null);
      showToast('Photo removed.', { variant: 'info' });
    } catch (err) {
      setImageError(getFriendlyErrorMessage(err));
    } finally {
      setDeletingImage(false);
    }
  };

  if (!isNew && isLoading && !property) {
    return (
      <div className="container" style={{ paddingBlock: '4rem', textAlign: 'center' }}>
        <Spinner size="lg" message="Loading venue details..." />
      </div>
    );
  }

  return (
    <div className="container wizard-page">
      <div className="wizard-top">
        <Link to="/host/properties" className="venue-back-link">
          <ArrowLeft size={16} aria-hidden="true" />
          <span>Back to Host Dashboard</span>
        </Link>
        <h1 className="wizard-title">
          {isNew ? 'Create a new venue listing' : `Edit: ${property?.title || 'Venue'}`}
        </h1>
      </div>

      {/* Stepper Bar */}
      <nav aria-label="Listing wizard steps" className="wizard-stepper">
        {WIZARD_STEPS.map((s) => {
          const isActive = step === s.id;
          const isCompleted = step > s.id;
          const canJump = !isNew || s.id <= step;
          return (
            <button
              key={s.id}
              type="button"
              className={`wizard-step-pill ${isActive ? 'is-active' : ''} ${isCompleted ? 'is-done' : ''}`}
              disabled={!canJump}
              onClick={() => canJump && setStep(s.id)}
              aria-current={isActive ? 'step' : undefined}
            >
              <span className="wizard-step-num">
                {isCompleted ? <Check size={13} aria-hidden="true" /> : s.id}
              </span>
              <span>{s.label}</span>
            </button>
          );
        })}
      </nav>

      {stepError && <ErrorMessage message={stepError} />}

      <div className="wizard-card">
        {/* STEP 1: TYPE & BASICS */}
        {step === 1 && (
          <div className="wizard-section">
            <h2 className="wizard-section-title">1. Choose venue type &amp; basics</h2>
            <p className="dash-sub">
              Pick the category that best fits your space and tell event planners what makes it special.
            </p>

            <div className="wizard-type-grid" role="radiogroup" aria-label="Property type">
              {WIZARD_PROPERTY_TYPES.map((pt) => {
                const Icon = pt.icon;
                const selected = formData.property_type === pt.value;
                return (
                  <button
                    key={pt.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`wizard-type-tile ${selected ? 'is-selected' : ''}`}
                    onClick={() => setField('property_type', pt.value)}
                  >
                    <Icon size={20} aria-hidden="true" />
                    <span>{pt.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="auth-field">
              <label htmlFor="wiz-title" className="auth-label">
                Venue title
              </label>
              <input
                id="wiz-title"
                type="text"
                className="auth-input"
                placeholder="e.g. Emerald Heritage Courtyard & Lawn"
                value={formData.title}
                onChange={(e) => setField('title', e.target.value)}
                required
              />
            </div>

            <div className="auth-field">
              <label htmlFor="wiz-desc" className="auth-label">
                Description
              </label>
              <textarea
                id="wiz-desc"
                rows={4}
                className="auth-input"
                placeholder="Describe indoor/outdoor spaces, vendor load-in access, parking, and atmosphere..."
                value={formData.description}
                onChange={(e) => setField('description', e.target.value)}
                required
              />
            </div>

            <div className="auth-field">
              <span className="auth-label">Supported event types</span>
              <div className="wizard-chips-wrap">
                {EVENT_TYPES.map((evt) => (
                  <Chip
                    key={evt.value}
                    selected={formData.supported_event_types.includes(evt.value)}
                    onClick={() => toggleInArray('supported_event_types', evt.value)}
                  >
                    {evt.label}
                  </Chip>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* STEP 2: LOCATION & MAP PIN */}
        {step === 2 && (
          <div className="wizard-section">
            <h2 className="wizard-section-title">2. Location &amp; map pin</h2>
            <p className="dash-sub">
              Pick a city preset or click anywhere on the map to drop an exact pin for your venue.
            </p>

            <div className="wizard-chips-wrap">
              {Object.keys(CITY_COORDINATES).map((cityName) => (
                <Chip
                  key={cityName}
                  selected={formData.city === cityName}
                  onClick={() => handleCityPreset(cityName)}
                >
                  <MapPin size={13} aria-hidden="true" />
                  <span>{cityName}</span>
                </Chip>
              ))}
            </div>

            <div className="wizard-two-col">
              <div className="auth-field">
                <label htmlFor="wiz-city" className="auth-label">
                  City
                </label>
                <input
                  id="wiz-city"
                  type="text"
                  className="auth-input"
                  value={formData.city}
                  onChange={(e) => setField('city', e.target.value)}
                  placeholder="e.g. Udaipur"
                  required
                />
              </div>
              <div className="auth-field">
                <label htmlFor="wiz-state" className="auth-label">
                  State
                </label>
                <input
                  id="wiz-state"
                  type="text"
                  className="auth-input"
                  value={formData.state}
                  onChange={(e) => setField('state', e.target.value)}
                  placeholder="e.g. Rajasthan"
                />
              </div>
            </div>

            <div className="auth-field">
              <label htmlFor="wiz-location" className="auth-label">
                Neighbourhood / Street address
              </label>
              <input
                id="wiz-location"
                type="text"
                className="auth-input"
                value={formData.location}
                onChange={(e) => setField('location', e.target.value)}
                placeholder="e.g. Fateh Sagar Lake Road, Udaipur"
                required
              />
            </div>

            <MapPinPicker
              latitude={formData.latitude}
              longitude={formData.longitude}
              onChange={(lat, lng) =>
                setFormData((prev) => ({ ...prev, latitude: lat, longitude: lng }))
              }
            />

            <div className="wizard-coords-row">
              <span className="dash-sub">
                {formData.latitude !== '' && formData.longitude !== ''
                  ? `Selected pin: ${Number(formData.latitude).toFixed(4)}, ${Number(formData.longitude).toFixed(4)}`
                  : 'Click on the map above to drop a pin.'}
              </span>
              {formData.latitude !== '' && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setFormData((prev) => ({ ...prev, latitude: '', longitude: '' }))}
                >
                  Clear pin
                </button>
              )}
            </div>
          </div>
        )}

        {/* STEP 3: CAPACITY & PRICE PER DAY */}
        {step === 3 && (
          <div className="wizard-section">
            <h2 className="wizard-section-title">3. Capacity &amp; price per day</h2>
            <p className="dash-sub">
              Pricing on Nestly is strictly <strong>per day</strong> in INR. Event services are priced
              separately by verified service providers.
            </p>

            <div className="wizard-two-col">
              <div className="auth-field">
                <label htmlFor="wiz-capacity" className="auth-label">
                  Maximum guests
                </label>
                <input
                  id="wiz-capacity"
                  type="number"
                  min="1"
                  max="5000"
                  className="auth-input"
                  value={formData.capacity}
                  onChange={(e) => setField('capacity', e.target.value)}
                  required
                />
              </div>

              <div className="auth-field">
                <label htmlFor="wiz-price" className="auth-label">
                  Price per day (INR ₹)
                </label>
                <input
                  id="wiz-price"
                  type="number"
                  min="0"
                  step="100"
                  className="auth-input"
                  value={formData.price_major}
                  onChange={(e) => setField('price_major', e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="auth-field">
              <label htmlFor="wiz-highlight-input" className="auth-label">
                Venue highlights (optional, up to 12)
              </label>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <input
                  id="wiz-highlight-input"
                  type="text"
                  className="auth-input"
                  placeholder="e.g. Dedicated vendor load-in gate"
                  value={customHighlight}
                  onChange={(e) => setCustomHighlight(e.target.value)}
                />
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    const val = customHighlight.trim();
                    if (!val || formData.highlights.includes(val)) return;
                    setField('highlights', [...formData.highlights, val]);
                    setCustomHighlight('');
                  }}
                >
                  Add
                </Button>
              </div>
              {formData.highlights.length > 0 && (
                <div className="wizard-chips-wrap" style={{ marginTop: '0.6rem' }}>
                  {formData.highlights.map((hl) => (
                    <Chip
                      key={hl}
                      selected
                      onClick={() =>
                        setField(
                          'highlights',
                          formData.highlights.filter((x) => x !== hl),
                        )
                      }
                    >
                      {hl} ×
                    </Chip>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* STEP 4: AMENITIES */}
        {step === 4 && (
          <div className="wizard-section">
            <h2 className="wizard-section-title">4. Amenities &amp; facilities</h2>
            <p className="dash-sub">
              Select everything available at your venue so planners and service teams can prepare smoothly.
            </p>

            <div className="wizard-chips-wrap">
              {COMMON_AMENITIES.map((am) => (
                <Chip
                  key={am.value}
                  selected={formData.amenities.includes(am.value)}
                  onClick={() => toggleInArray('amenities', am.value)}
                >
                  {am.label}
                </Chip>
              ))}
            </div>

            <div className="auth-field" style={{ maxWidth: 420 }}>
              <label htmlFor="wiz-custom-amenity" className="auth-label">
                Add another amenity
              </label>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <input
                  id="wiz-custom-amenity"
                  type="text"
                  className="auth-input"
                  placeholder="e.g. Green room"
                  value={customAmenity}
                  onChange={(e) => setCustomAmenity(e.target.value)}
                />
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    const val = customAmenity.trim().toLowerCase();
                    if (!val || formData.amenities.includes(val)) return;
                    setField('amenities', [...formData.amenities, val]);
                    setCustomAmenity('');
                  }}
                >
                  Add
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* STEP 5: PHOTOS & PUBLISH */}
        {step === 5 && (
          <div className="wizard-section">
            <div className="dash-panel-head" style={{ marginBottom: 0 }}>
              <div>
                <h2 className="wizard-section-title">5. Photos, reorder, cover &amp; publish</h2>
                <p className="dash-sub">
                  Upload up to 10 verified photos (JPEG, PNG or WebP, max 5 MB each). Pick your
                  cover photo and reorder how they appear in the gallery.
                </p>
              </div>
              <Badge variant={property?.status === 'ACTIVE' ? 'success' : 'neutral'}>
                {property?.status || formData.status}
              </Badge>
            </div>

            {imageError && <ErrorMessage message={imageError} />}

            <div className="wizard-upload-box">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleFileSelect}
                style={{ display: 'none' }}
                aria-label="Upload venue photo"
              />
              <Button
                type="button"
                variant="secondary"
                loading={isUploading}
                disabled={images.length >= 10}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={15} aria-hidden="true" />
                <span>{isUploading ? `Uploading (${uploadPercent}%)…` : 'Upload photo'}</span>
              </Button>
              <span className="dash-sub">{images.length} / 10 photos uploaded</span>
            </div>

            {images.length === 0 ? (
              <p className="dash-sub">No photos uploaded yet. Adding at least 3 photos boosts inquiries.</p>
            ) : (
              <div className="wizard-photos-grid">
                {images.map((img, idx) => (
                  <div key={img.id} className="wizard-photo-card">
                    <div className="wizard-photo-media">
                      <img src={img.url} alt={`Venue view ${idx + 1}`} className="wizard-photo-img" />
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
                        onClick={() => handleMoveImage(idx, -1)}
                        aria-label={`Move photo ${idx + 1} earlier`}
                      >
                        <ChevronLeft size={14} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        disabled={idx === images.length - 1}
                        onClick={() => handleMoveImage(idx, 1)}
                        aria-label={`Move photo ${idx + 1} later`}
                      >
                        <ChevronRight size={14} aria-hidden="true" />
                      </button>
                      {!img.is_cover && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleSetCover(img.id)}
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
          </div>
        )}

        {/* Wizard Footer Navigation */}
        <div className="wizard-footer">
          <div>
            {step > 1 && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setStep((s) => Math.max(1, s - 1))}
                disabled={isSaving}
              >
                <ArrowLeft size={15} aria-hidden="true" />
                <span>Back</span>
              </Button>
            )}
          </div>

          <div className="wizard-footer-right">
            {!isNew && step < 5 && (
              <Button
                type="button"
                variant="secondary"
                loading={isSaving}
                onClick={() => persistListing({ redirectAfter: false })}
              >
                Save changes
              </Button>
            )}

            {step < 5 ? (
              <Button type="button" variant="teal" loading={isSaving} onClick={handleNextStep}>
                <span>{step === 4 && isNew ? 'Save draft & add photos' : 'Next step'}</span>
                <ArrowRight size={15} aria-hidden="true" />
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  loading={isSaving}
                  onClick={() => persistListing({ statusOverride: 'INACTIVE', redirectAfter: true })}
                >
                  Save as draft
                </Button>
                <Button
                  type="button"
                  variant="coral"
                  loading={isSaving}
                  onClick={() => persistListing({ statusOverride: 'ACTIVE', redirectAfter: true })}
                >
                  Publish venue
                </Button>
              </>
            )}
          </div>
        </div>
      </div>

      <ConfirmModal
        isOpen={Boolean(pendingDeleteImage)}
        onClose={() => setPendingDeleteImage(null)}
        onConfirm={handleConfirmDeleteImage}
        title="Delete this photo?"
        description="This permanently removes the photo from your venue gallery."
        confirmLabel="Delete photo"
        confirmVariant="danger"
        loading={deletingImage}
      />
    </div>
  );
}
