import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { axe, toHaveNoViolations } from 'jest-axe';
import { VenueExperienceSection } from '../src/components/venue/VenueExperienceSection.jsx';
import { VenuePreselectedSetup } from '../src/components/venue/VenuePreselectedSetup.jsx';
import { Messages } from '../src/pages/Messages.jsx';
import { messagesApi } from '../src/api/messages.js';

expect.extend(toHaveNoViolations);

const mockProperty = {
  id: 'prop-1',
  title: 'Sunset Courtyard Villa',
  city: 'Goa',
  pricing_minor: 5000000,
  currency: 'INR',
  venue_experience: {
    tagline: 'Open-air sea-facing estate built for golden-hour vows',
    atmosphere_tags: ['Sea breeze', 'Private lawn'],
    spaces: [
      {
        name: 'Signature Poolside Lawn',
        setting: 'outdoor',
        area_sqft: 4800,
        seated_capacity: 140,
        standing_capacity: 180,
        description: 'Manicured main lawn framed by palm canopies.',
        photo_index: 0,
        best_for: ['Ceremony', 'Live dining'],
      },
      {
        name: 'Grand Living Pavilion',
        setting: 'indoor',
        area_sqft: 2200,
        seated_capacity: 80,
        standing_capacity: 110,
        description: 'Air-conditioned hall for late-night playlists or rain backup.',
        photo_index: 1,
        best_for: ['After-party', 'Rain backup'],
      },
    ],
    event_timeline_sample: [
      {
        time: '4:30 PM',
        title: 'Guest Arrival & Welcome Drinks',
        detail: 'Chilled welcome coolers on the timber deck.',
        space_name: 'Signature Poolside Lawn',
      },
    ],
    house_rules: {
      music_curfew: '10:30 PM outdoor · indoor until midnight',
      parking_slots: 60,
      backup_power: true,
      external_catering_allowed: true,
      wheelchair_accessible: true,
    },
    nearby_landmarks: [
      {
        name: 'Manohar International Airport',
        category: 'airport',
        distance_km: 26.4,
        drive_minutes: 38,
      },
    ],
  },
};

const mockImages = [
  { url: 'https://cdn.example.com/p1.webp', srcset: null },
  { url: 'https://cdn.example.com/p2.webp', srcset: null },
];

const mockRecommendations = {
  property_id: 'prop-1',
  default_event_type: 'wedding',
  selected_event_type: 'wedding',
  available_event_types: ['wedding', 'birthday'],
  active_setup: {
    event_type: 'wedding',
    venue_per_day_minor: 5000000,
    preselected_services_minor: 4000000,
    estimated_one_day_total_minor: 9000000,
    currency: 'INR',
    preselected_service_ids: ['svc-1', 'svc-2'],
    services: [
      {
        id: 'svc-1',
        title: 'Artisan Coastal Catering',
        category: 'catering',
        kind: 'exclusive',
        price_minor: 2400000,
        currency: 'INR',
        is_preselected: true,
        host_note: 'Sized for our poolside buffet zone.',
      },
      {
        id: 'svc-2',
        title: 'Marigold Mandap Styling',
        category: 'decoration',
        kind: 'exclusive',
        price_minor: 1600000,
        currency: 'INR',
        is_preselected: true,
        host_note: 'Pre-measured for our sunset lawn.',
      },
      {
        id: 'svc-3',
        title: 'Live Acoustic Trio',
        category: 'live_entertainment',
        kind: 'exclusive',
        price_minor: 1200000,
        currency: 'INR',
        is_preselected: false,
        host_note: 'Great for sunset cocktail hour.',
      },
    ],
  },
  setups: {},
  packages: [],
};
mockRecommendations.setups = {
  wedding: mockRecommendations.active_setup,
  birthday: {
    event_type: 'birthday',
    venue_per_day_minor: 5000000,
    preselected_services_minor: 1200000,
    estimated_one_day_total_minor: 6200000,
    currency: 'INR',
    preselected_service_ids: ['svc-3'],
    services: [
      {
        id: 'svc-3',
        title: 'Live Acoustic Trio',
        category: 'live_entertainment',
        kind: 'exclusive',
        price_minor: 1200000,
        currency: 'INR',
        is_preselected: true,
        host_note: 'Perfect birthday sundowner vibe.',
      },
    ],
  },
};

describe('Venue Experience, Pre-Selected Recommendations & In-App Messages', () => {
  let queryClient;

  beforeEach(() => {
    vi.restoreAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
  });

  it('lets users walk through venue spaces, open space photo in lightbox, ask host, and passes jest-axe', async () => {
    const onOpenLightbox = vi.fn();
    const onMessageHost = vi.fn();

    const { container } = render(
      <VenueExperienceSection
        property={mockProperty}
        images={mockImages}
        onOpenLightbox={onOpenLightbox}
        onMessageHost={onMessageHost}
      />,
    );

    expect(screen.getByText('Walk through the spaces')).toBeInTheDocument();
    expect(screen.getByText('4,800 sq ft')).toBeInTheDocument();
    expect(screen.getByText('140 guests')).toBeInTheDocument();
    expect(screen.getByText('Manohar International Airport')).toBeInTheDocument();

    // Switch to second space tab
    fireEvent.click(screen.getByRole('tab', { name: 'Grand Living Pavilion' }));
    expect(screen.getByText('2,200 sq ft')).toBeInTheDocument();
    expect(screen.getByText(/Air-conditioned hall/i)).toBeInTheDocument();

    // Inspect space opens lightbox at photo_index 1
    fireEvent.click(screen.getByRole('button', { name: /Inspect Grand Living Pavilion/i }));
    expect(onOpenLightbox).toHaveBeenCalledWith(1);

    // Ask host button
    fireEvent.click(screen.getByRole('button', { name: /Ask the host/i }));
    expect(onMessageHost).toHaveBeenCalledTimes(1);

    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  it('renders pre-selected venue setup with server-computed estimate, supports customization, and passes jest-axe', async () => {
    const onApply = vi.fn();
    const onAdd = vi.fn();

    const { container } = render(
      <MemoryRouter>
        <VenuePreselectedSetup
          property={mockProperty}
          recommendations={mockRecommendations}
          onApplySetupAndBook={onApply}
          onAddSetupToPlan={onAdd}
        />
      </MemoryRouter>,
    );

    // Default wedding setup has 2 pre-selected checked items and shows server estimate ₹90,000
    expect(screen.getByTestId('preselected-server-total')).toHaveTextContent(/90,000/);
    expect(screen.getByText('Sized for our poolside buffet zone.')).toBeInTheDocument();

    // Unchecking one item switches away from default estimate (no unverified client math)
    const checkbox = screen.getByRole('checkbox', { name: /Include Marigold Mandap Styling/i });
    expect(checkbox).toBeChecked();
    fireEvent.click(checkbox);
    expect(checkbox).not.toBeChecked();
    expect(screen.getByText(/Exact total computed by server/i)).toBeInTheDocument();

    // Clicking Apply setup & book passes only the remaining checked service
    fireEvent.click(screen.getByRole('button', { name: /Apply setup & book/i }));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply.mock.calls[0][0]).toHaveLength(1);
    expect(onApply.mock.calls[0][0][0].id).toBe('svc-1');

    // Switching to Birthday tab resets to birthday's server pre-selected estimate (₹62,000)
    fireEvent.click(screen.getByRole('tab', { name: 'Birthday' }));
    expect(screen.getByTestId('preselected-server-total')).toHaveTextContent(/62,000/);

    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  it('renders Messages inbox, loads thread, sends reply, and passes jest-axe', async () => {
    const conv = {
      id: 'conv-1',
      context_type: 'PROPERTY',
      context_id: 'prop-1',
      subject: 'Sunset Courtyard Villa',
      last_message_at: new Date().toISOString(),
      last_message_preview: 'Happy to host a walkthrough!',
      unread_count: 1,
      other_participant: {
        id: 'host-1',
        display_name: 'Vikram Kapoor',
        first_name: 'Vikram',
        avatar_url: null,
        role: 'HOST',
      },
      context: {
        type: 'PROPERTY',
        id: 'prop-1',
        title: 'Sunset Courtyard Villa',
        href: '/properties/prop-1',
      },
    };

    vi.spyOn(messagesApi, 'listConversations').mockResolvedValue({
      conversations: [conv],
      unread_count: 1,
      pagination: { page: 1, limit: 40, total: 1, has_more: false },
    });
    vi.spyOn(messagesApi, 'listMessages').mockResolvedValue({
      conversation: { ...conv, unread_count: 0 },
      messages: [
        {
          id: 'm-1',
          conversation_id: 'conv-1',
          sender_id: 'host-1',
          sender_name: 'Vikram Kapoor',
          body: 'Happy to host a walkthrough!',
          created_at: new Date().toISOString(),
          is_mine: false,
        },
      ],
      unread_count: 0,
      pagination: { limit: 80, has_more: false, oldest_cursor: null },
    });
    vi.spyOn(messagesApi, 'sendMessage').mockResolvedValue({
      message: {
        id: 'm-2',
        conversation_id: 'conv-1',
        sender_id: 'cust-1',
        sender_name: 'Aarav Sharma',
        body: 'Saturday at 4 PM works great!',
        created_at: new Date().toISOString(),
        is_mine: true,
      },
    });

    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/messages?c=conv-1']}>
          <Messages />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('messages-stream')).toHaveTextContent('Happy to host a walkthrough!');
    });

    const textarea = screen.getByLabelText('Write a reply');
    fireEvent.change(textarea, { target: { value: 'Saturday at 4 PM works great!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(screen.getByTestId('messages-stream')).toHaveTextContent('Saturday at 4 PM works great!');
    });

    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });
});
