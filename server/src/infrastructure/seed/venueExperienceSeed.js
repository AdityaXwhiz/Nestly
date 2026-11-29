/**
 * Deterministic generator for rich "Experience the Venue" walkthrough data
 * and venue-specific pre-selected service recommendations across all 60 seeded venues.
 */

const CITY_LANDMARKS = {
  Goa: [
    { name: 'Manohar International Airport (Mopa)', category: 'airport', distance_km: 26.4, drive_minutes: 38 },
    { name: 'Thivim Railway Station', category: 'transit', distance_km: 14.2, drive_minutes: 24 },
    { name: 'Anjuna & Vagator Coastal Strip', category: 'landmark', distance_km: 4.5, drive_minutes: 11 },
    { name: 'Boutique Beachfront Partner Resorts', category: 'hotel', distance_km: 2.1, drive_minutes: 6 },
  ],
  Jaipur: [
    { name: 'Jaipur International Airport (JAI)', category: 'airport', distance_km: 15.8, drive_minutes: 28 },
    { name: 'Jaipur Junction Railway Station', category: 'transit', distance_km: 11.4, drive_minutes: 22 },
    { name: 'Amer Fort & Jal Mahal Corridor', category: 'landmark', distance_km: 7.2, drive_minutes: 16 },
    { name: 'Heritage Palace Guest Suites Nearby', category: 'hotel', distance_km: 1.8, drive_minutes: 5 },
  ],
  Mumbai: [
    { name: 'Chhatrapati Shivaji Maharaj Intl Airport (BOM)', category: 'airport', distance_km: 12.6, drive_minutes: 27 },
    { name: 'Bandra Terminus & Western Line', category: 'transit', distance_km: 5.4, drive_minutes: 14 },
    { name: 'Arabian Sea Promenade & Bandstand', category: 'landmark', distance_km: 2.8, drive_minutes: 8 },
    { name: 'Bandra-Kurla Luxury Partner Hotels', category: 'hotel', distance_km: 4.1, drive_minutes: 12 },
  ],
  Udaipur: [
    { name: 'Maharana Pratap Airport (UDR)', category: 'airport', distance_km: 24.5, drive_minutes: 36 },
    { name: 'Udaipur City Railway Station', category: 'transit', distance_km: 6.2, drive_minutes: 15 },
    { name: 'Lake Pichola & Fateh Sagar Ghat', category: 'landmark', distance_km: 3.1, drive_minutes: 9 },
    { name: 'Lakeside Haveli Guest Stays', category: 'hotel', distance_km: 1.4, drive_minutes: 4 },
  ],
  Bengaluru: [
    { name: 'Kempegowda International Airport (BLR)', category: 'airport', distance_km: 34.0, drive_minutes: 45 },
    { name: 'Namma Metro Purple Line Station', category: 'transit', distance_km: 4.8, drive_minutes: 12 },
    { name: 'Indiranagar & Botanical Garden Belt', category: 'landmark', distance_km: 5.5, drive_minutes: 15 },
    { name: 'Business & Boutique Partner Hotels', category: 'hotel', distance_km: 2.3, drive_minutes: 7 },
  ],
  Hyderabad: [
    { name: 'Rajiv Gandhi International Airport (HYD)', category: 'airport', distance_km: 27.2, drive_minutes: 34 },
    { name: 'HITEC City Metro Corridor', category: 'transit', distance_km: 5.1, drive_minutes: 13 },
    { name: 'Durgam Cheruvu & Jubilee Hills Vista', category: 'landmark', distance_km: 4.2, drive_minutes: 11 },
    { name: 'Financial District Partner Stays', category: 'hotel', distance_km: 3.0, drive_minutes: 9 },
  ],
  Kochi: [
    { name: 'Cochin International Airport (COK)', category: 'airport', distance_km: 31.5, drive_minutes: 44 },
    { name: 'Ernakulam South Junction & Water Metro', category: 'transit', distance_km: 6.8, drive_minutes: 17 },
    { name: 'Fort Kochi Backwater Waterfront', category: 'landmark', distance_km: 3.6, drive_minutes: 10 },
    { name: 'Waterfront Heritage Guest Resorts', category: 'hotel', distance_km: 1.9, drive_minutes: 6 },
  ],
  'New Delhi': [
    { name: 'Indira Gandhi International Airport (DEL)', category: 'airport', distance_km: 14.4, drive_minutes: 24 },
    { name: 'Delhi Metro Yellow Line Hub', category: 'transit', distance_km: 4.6, drive_minutes: 12 },
    { name: 'Qutab Greens & Chattarpur Estate Belt', category: 'landmark', distance_km: 3.4, drive_minutes: 9 },
    { name: 'South Delhi Boutique Guest Hotels', category: 'hotel', distance_km: 2.7, drive_minutes: 8 },
  ],
};

const TYPE_PROFILES = {
  villa: {
    tagline: 'Private architectural villa estate built for effortless indoor-outdoor celebrations',
    atmosphere: ['Private estate', 'Poolside golden hour', 'Acoustic friendly', 'Dedicated prep suites'],
    spaces: [
      {
        name: 'Signature Poolside Lawn',
        setting: 'outdoor',
        areaFactor: 26,
        seatedRatio: 0.78,
        standingRatio: 1.0,
        description: 'Manicured main lawn framed by palm canopies and ambient festoon hooks — ideal for ceremonies, stages, and long-table dinners.',
        best_for: ['Ceremony', 'Live dining', 'Sunset portraits'],
      },
      {
        name: 'Verandah & Cocktail Deck',
        setting: 'covered',
        areaFactor: 12,
        seatedRatio: 0.45,
        standingRatio: 0.65,
        description: 'Shaded timber deck overlooking the pool with built-in bar counter wiring and breeze-cooled lounge clusters.',
        best_for: ['Welcome drinks', 'Acoustic trio', 'Grazing table'],
      },
      {
        name: 'Grand Living Pavilion',
        setting: 'indoor',
        areaFactor: 14,
        seatedRatio: 0.5,
        standingRatio: 0.7,
        description: 'Climate-controlled double-height living hall with acoustic insulation for late-night playlists or rain backup.',
        best_for: ['After-party', 'Rain backup', 'Intimate speeches'],
      },
      {
        name: 'Bridal & Host Prep Suite',
        setting: 'indoor',
        areaFactor: 5,
        seatedRatio: 0.12,
        standingRatio: 0.18,
        description: 'Private air-conditioned suite with full-length mirrors, steamer stand, vanity lighting, and private entry for artists.',
        best_for: ['Makeup & styling', 'Family lounge', 'Outfit changes'],
      },
    ],
  },
  farmhouse: {
    tagline: 'Expansive green estate with open skies, heritage trees, and effortless vendor access',
    atmosphere: ['Open-sky estate', 'Banyan shade', 'Drive-in vendor access', 'Starlit dining'],
    spaces: [
      {
        name: 'Grand Celebration Meadow',
        setting: 'outdoor',
        areaFactor: 32,
        seatedRatio: 0.85,
        standingRatio: 1.0,
        description: 'Levelled botanical lawn with concealed 3-phase power boxes for mandaps, stage trusses, and buffet islands.',
        best_for: ['Mandap & stage', 'Grand buffet', 'Dance floor'],
      },
      {
        name: 'Orchard Lounge Courtyard',
        setting: 'outdoor',
        areaFactor: 15,
        seatedRatio: 0.5,
        standingRatio: 0.7,
        description: 'Intimate stone-paved courtyard tucked under mature trees — perfect for daytime mehendi, brunch, or welcome hi-tea.',
        best_for: ['Daytime rituals', 'Hi-tea', 'Photo booth'],
      },
      {
        name: 'Glasshouse Rain Pavilion',
        setting: 'covered',
        areaFactor: 14,
        seatedRatio: 0.55,
        standingRatio: 0.72,
        description: 'Covered glass-walled hall with industrial fans and warm chandelier dimming for seamless weather contingency.',
        best_for: ['Sit-down dinner', 'Speeches', 'Weather backup'],
      },
    ],
  },
  banquet_hall: {
    tagline: 'Column-free grand ballroom engineered for high-production celebrations and acoustics',
    atmosphere: ['Climate controlled', 'Column-free sightlines', 'Concert-grade acoustics', 'Valet arrival'],
    spaces: [
      {
        name: 'Main Grand Ballroom',
        setting: 'indoor',
        areaFactor: 22,
        seatedRatio: 0.82,
        standingRatio: 1.0,
        description: '24-foot ceiling column-free ballroom with motorized rigging points, warm cove dimmers, and dedicated stage backdrop wall.',
        best_for: ['Reception', 'Keynotes & summits', 'Gala dinner'],
      },
      {
        name: 'Pre-Function Foyer & Bar',
        setting: 'indoor',
        areaFactor: 10,
        seatedRatio: 0.4,
        standingRatio: 0.65,
        description: 'Marble arrival gallery tailored for guest registration, welcome mocktails, and floral photo installations.',
        best_for: ['Guest welcome', 'Cocktail hour', 'Check-in desk'],
      },
      {
        name: 'Private VIP Green Rooms',
        setting: 'indoor',
        areaFactor: 4,
        seatedRatio: 0.1,
        standingRatio: 0.16,
        description: 'Two lockable hospitality suites backstage with private washrooms and direct service-corridor stage entry.',
        best_for: ['Host family', 'Performers & DJ', 'Makeup artists'],
      },
    ],
  },
  rooftop: {
    tagline: 'Skyline terrace crafted for sunset cocktails, city-light portraits, and curated sound',
    atmosphere: ['360° skyline views', 'Golden-hour deck', 'Built-in bar', 'Elevator access'],
    spaces: [
      {
        name: 'Skyline Panorama Deck',
        setting: 'outdoor',
        areaFactor: 20,
        seatedRatio: 0.72,
        standingRatio: 1.0,
        description: 'Elevated open terrace with perimeter glass balustrades, built-in architectural uplighting, and DJ console booth.',
        best_for: ['Cocktail reception', 'Sunset vows', 'Live DJ set'],
      },
      {
        name: 'Pergola Dining Terrace',
        setting: 'covered',
        areaFactor: 12,
        seatedRatio: 0.55,
        standingRatio: 0.72,
        description: 'Timber-canopy dining lounge with misting fans and Edison string lights designed for seated family dining.',
        best_for: ['Seated dinner', 'Cake cutting', 'Toasts'],
      },
      {
        name: 'Indoor Sky Lounge',
        setting: 'indoor',
        areaFactor: 10,
        seatedRatio: 0.45,
        standingRatio: 0.6,
        description: 'Air-conditioned glass lounge directly adjacent to the deck for late-evening music after outdoor curfew.',
        best_for: ['Late-night lounge', 'VIP bar', 'Rain shelter'],
      },
    ],
  },
  beachfront: {
    tagline: 'Barefoot coastal sanctuary with ocean breeze, sunset backdrop, and private beach deck',
    atmosphere: ['Direct sea breeze', 'Sunset horizon', 'Coastal timber deck', 'Private cabanas'],
    spaces: [
      {
        name: 'Oceanfront Sunset Deck',
        setting: 'outdoor',
        areaFactor: 24,
        seatedRatio: 0.75,
        standingRatio: 1.0,
        description: 'Wide weathered-teak deck overlooking the water — built for barefoot ceremonies, live acoustic sets, and lantern dinners.',
        best_for: ['Sunset ceremony', 'Live acoustic', 'Sea-view dining'],
      },
      {
        name: 'Palm Grove Cocktail Lawn',
        setting: 'outdoor',
        areaFactor: 16,
        seatedRatio: 0.55,
        standingRatio: 0.75,
        description: 'Sandy-edge palm garden wired for live coastal grill counters, tiki bars, and fairy-light canopies.',
        best_for: ['Live BBQ & bar', 'Mehendi brunch', 'Bonfire lounge'],
      },
      {
        name: 'Breeze-Way Pavilion',
        setting: 'covered',
        areaFactor: 12,
        seatedRatio: 0.48,
        standingRatio: 0.65,
        description: 'Thatched open-sided pavilion shielding dining tables and DJ equipment from coastal dew.',
        best_for: ['Covered dining', 'DJ & sound console', 'Cake display'],
      },
    ],
  },
  heritage: {
    tagline: 'Restored heritage courtyard with sandstone arches, royal lighting, and timeless photo frames',
    atmosphere: ['Sandstone arches', 'Royal courtyard', 'Warm architectural glow', 'Timeless portraits'],
    spaces: [
      {
        name: 'Central Darbar Courtyard',
        setting: 'outdoor',
        areaFactor: 25,
        seatedRatio: 0.8,
        standingRatio: 1.0,
        description: 'Symmetrical heritage stone courtyard framed by carved jharokhas — naturally resonant for classical music and royal entries.',
        best_for: ['Royal ceremony', 'Folk performances', 'Grand entry'],
      },
      {
        name: 'Arched Colonnade Gallery',
        setting: 'covered',
        areaFactor: 13,
        seatedRatio: 0.5,
        standingRatio: 0.68,
        description: 'Shaded perimeter arches ideal for live banquet stations, brass-lamp styling, and elder-friendly seating.',
        best_for: ['Banquet counters', 'Elder seating', 'Floral aisles'],
      },
      {
        name: 'Heritage Salon & Suites',
        setting: 'indoor',
        areaFactor: 10,
        seatedRatio: 0.35,
        standingRatio: 0.5,
        description: 'Air-conditioned period drawing room with antique mirrors for portraits, bridal dressing, and private rituals.',
        best_for: ['Editorial portraits', 'Prep suite', 'Intimate dining'],
      },
    ],
  },
  garden: {
    tagline: 'Botanical celebration lawn surrounded by flowering trellises and warm garden lighting',
    atmosphere: ['Botanical canopy', 'Natural daylight', 'Photo-ready pergolas', 'Family friendly'],
    spaces: [
      {
        name: 'Botanical Rose & Pergola Lawn',
        setting: 'outdoor',
        areaFactor: 28,
        seatedRatio: 0.82,
        standingRatio: 1.0,
        description: 'Lush manicured garden anchored by a permanent floral arch pergola and concealed lawn power pedestals.',
        best_for: ['Daytime celebration', 'Floral arch vows', 'Garden brunch'],
      },
      {
        name: 'Glass Conservatory Patio',
        setting: 'covered',
        areaFactor: 13,
        seatedRatio: 0.5,
        standingRatio: 0.68,
        description: 'Sunlit covered conservatory for dessert tables, artisan cake displays, and weather-safe seated dining.',
        best_for: ['Dessert & cake bar', 'Seated lunch', 'Shade lounge'],
      },
      {
        name: 'Firepit Evening Amphitheatre',
        setting: 'outdoor',
        areaFactor: 10,
        seatedRatio: 0.4,
        standingRatio: 0.55,
        description: 'Sunken stone seating circle wrapped in warm Edison string lights for post-dinner acoustic sessions.',
        best_for: ['Acoustic evening', 'Toasts & games', 'Starlit lounge'],
      },
    ],
  },
  resort: {
    tagline: 'Full-service celebration resort with multiple event lawns, pool decks, and hospitality support',
    atmosphere: ['Multi-zone resort', 'On-site hospitality', 'Ample guest parking', 'Dedicated vendor dock'],
    spaces: [
      {
        name: 'Grand Resort Amphitheatre Lawn',
        setting: 'outdoor',
        areaFactor: 30,
        seatedRatio: 0.85,
        standingRatio: 1.0,
        description: 'Flagship multi-tiered lawn designed for large celebrations with dedicated truck-in vendor loading bay.',
        best_for: ['Main reception', 'Live band stage', 'Large weddings'],
      },
      {
        name: 'Infinity Pool Sundowner Deck',
        setting: 'outdoor',
        areaFactor: 15,
        seatedRatio: 0.52,
        standingRatio: 0.72,
        description: 'Resort pool deck outfitted with cabana lounges and underwater accent lighting for welcome mixers.',
        best_for: ['Poolside sundowner', 'Cocktail mixer', 'Sangeet warm-up'],
      },
      {
        name: 'Resort Crystal Hall',
        setting: 'indoor',
        areaFactor: 18,
        seatedRatio: 0.65,
        standingRatio: 0.82,
        description: 'Indoor air-conditioned hall with built-in projector wall, lapel mic system, and buffet staging room.',
        best_for: ['Corporate sessions', 'Indoor banquet', 'Late-night DJ'],
      },
    ],
  },
  studio: {
    tagline: 'Curated architectural studio with gallery lighting, clean acoustics, and modular seating',
    atmosphere: ['Gallery lighting', 'Modular layout', 'Zero noise spillover', 'Plug-and-play AV'],
    spaces: [
      {
        name: 'Main Gallery Loft Floor',
        setting: 'indoor',
        areaFactor: 18,
        seatedRatio: 0.78,
        standingRatio: 1.0,
        description: 'North-facing sunlit studio floor with dimmable track spotlights, acoustic panels, and modular banquet tables.',
        best_for: ['Intimate dinners', 'Brand launches', 'Baby showers'],
      },
      {
        name: 'Courtyard Coffee Terrace',
        setting: 'covered',
        areaFactor: 9,
        seatedRatio: 0.42,
        standingRatio: 0.62,
        description: 'Semi-open atrium terrace suited for artisanal espresso carts, grazing stations, and guest mingling.',
        best_for: ['Coffee & dessert bar', 'Breakout networking', 'Portraits'],
      },
      {
        name: 'Prep & Styling Pantry',
        setting: 'indoor',
        areaFactor: 5,
        seatedRatio: 0.15,
        standingRatio: 0.25,
        description: 'Caterer plating kitchen and stylist dressing nook tucked cleanly behind pocket doors.',
        best_for: ['Caterer plating', 'Cake refrigeration', 'Host storage'],
      },
    ],
  },
  loft: {
    tagline: 'Industrial-chic urban loft with exposed textures, warm pendant glow, and skyline windows',
    atmosphere: ['Industrial chic', 'Warm pendant lighting', 'Built-in sound', 'Central location'],
    spaces: [
      {
        name: 'Open Brick & Timber Loft',
        setting: 'indoor',
        areaFactor: 20,
        seatedRatio: 0.75,
        standingRatio: 1.0,
        description: 'Double-height loft space with floor-to-ceiling factory windows, curated bar island, and plug-in DJ booth.',
        best_for: ['Milestone birthdays', 'Cocktail parties', 'Team offsites'],
      },
      {
        name: 'Mezzanine Lounge Balcony',
        setting: 'indoor',
        areaFactor: 9,
        seatedRatio: 0.35,
        standingRatio: 0.5,
        description: 'Overlooking lounge gallery offering elevated photo angles and a quieter conversation zone.',
        best_for: ['VIP lounge', 'Overhead photography', 'Dessert corner'],
      },
      {
        name: 'Balcony Sunset Terrace',
        setting: 'outdoor',
        areaFactor: 8,
        seatedRatio: 0.3,
        standingRatio: 0.48,
        description: 'Breezy open balcony wrapped in planters and warm fairy lights for golden-hour toasts.',
        best_for: ['Golden-hour drinks', 'Fresh air lounge', 'Welcome shots'],
      },
    ],
  },
};

export function buildVenueExperienceForProperty(spec, idx = 0) {
  const profile = TYPE_PROFILES[spec.property_type] || TYPE_PROFILES.villa;
  const cap = Number(spec.capacity || 100);
  const photoCount = Math.max(1, (spec.photos || []).length);

  const spaces = profile.spaces.map((s, sIdx) => ({
    name: s.name,
    setting: s.setting,
    area_sqft: Math.max(350, Math.round((cap * s.areaFactor) / 50) * 50),
    seated_capacity: Math.max(12, Math.round(cap * s.seatedRatio)),
    standing_capacity: Math.max(18, Math.round(cap * s.standingRatio)),
    description: s.description,
    photo_index: sIdx % photoCount,
    best_for: s.best_for,
  }));

  const primarySpace = spaces[0]?.name || 'Main Event Space';
  const secondarySpace = spaces[1]?.name || primarySpace;
  const indoorSpace = spaces.find((s) => s.setting === 'indoor')?.name || secondarySpace;

  const isIndoorPrimary = spaces[0]?.setting === 'indoor';
  const musicCurfew = isIndoorPrimary
    ? '12:00 AM indoor amplified · zero outdoor spillover'
    : idx % 2 === 0
      ? '10:30 PM outdoor amplified · indoor lounge until 12:30 AM'
      : '10:00 PM outdoor speakers · acoustic & indoor sets until 12:00 AM';

  const event_timeline_sample = [
    {
      time: '12:00 PM',
      title: 'Vendor Load-In & Styling Window',
      detail: 'Dedicated service access opens for florists, decor riggers, and catering setup with full power backup.',
      space_name: primarySpace,
    },
    {
      time: '4:30 PM',
      title: 'Guest Arrival & Welcome Refreshments',
      detail: 'Valet reception and chilled welcome drinks with golden-hour family portraits across the grounds.',
      space_name: secondarySpace,
    },
    {
      time: '6:15 PM',
      title: 'Main Ceremony / Keynote Highlight',
      detail: 'Peak-light celebration moment with unobstructed sightlines and calibrated stage acoustics.',
      space_name: primarySpace,
    },
    {
      time: '8:15 PM',
      title: 'Live Banquet Dinner, Cake & Music',
      detail: 'Full dining service, live entertainment, and seamless indoor transition after outdoor music curfew.',
      space_name: indoorSpace,
    },
  ];

  const house_rules = {
    music_curfew: musicCurfew,
    parking_slots: Math.max(15, Math.min(250, Math.round(cap * 0.45))),
    backup_power: true,
    external_catering_allowed: true,
    alcohol_policy:
      idx % 3 === 0
        ? 'Permitted with standard 1-day state excise permit (host assists)'
        : 'BYO permitted with licensed bartender; no corkage fee on Nestly bookings',
    wheelchair_accessible: spec.property_type !== 'rooftop' || idx % 2 === 0,
    checkin_setup_window: 'Early vendor load-in from 11:00 AM (4 hrs prior included)',
    noise_notes:
      'All Nestly lighting, sound, and DJ partners are pre-briefed on this venue’s acoustic layout and power load.',
  };

  return {
    tagline: profile.tagline,
    atmosphere_tags: profile.atmosphere,
    spaces,
    event_timeline_sample,
    house_rules,
    nearby_landmarks: CITY_LANDMARKS[spec.city] || CITY_LANDMARKS.Goa,
  };
}

const EVENT_CATEGORY_BLUEPRINTS = {
  wedding: {
    preselected: ['catering', 'decoration', 'photography'],
    optional: ['music_and_dj', 'makeup_and_mehendi'],
    notes: {
      catering: 'Sized for this venue’s buffet zone and plating pantry with zero kitchen conflict.',
      decoration: 'Pre-measured for this space’s main focal backdrop and warm evening lighting.',
      photography: 'Experienced capturing golden-hour portraits across this venue’s architecture.',
      music_and_dj: 'Pre-briefed on the venue’s outdoor curfew and sound-check power points.',
      makeup_and_mehendi: 'Sets up cleanly inside the air-conditioned Bridal & Host Prep Suite.',
    },
  },
  reception: {
    preselected: ['catering', 'lighting_and_sound', 'photography'],
    optional: ['live_entertainment', 'decoration'],
    notes: {
      catering: 'High-throughput banquet stations matched to this venue’s guest flow.',
      lighting_and_sound: 'Balanced architectural uplighting and stage acoustics for evening receptions.',
      photography: 'Low-light editorial coverage tuned for evening reception lighting.',
      live_entertainment: 'Acoustic & cocktail ensembles suited for the arrival deck.',
      decoration: 'Statement stage and entrance styling tailored to this space.',
    },
  },
  birthday: {
    preselected: ['decoration', 'cake', 'music_and_dj'],
    optional: ['catering', 'photography'],
    notes: {
      decoration: 'Photo-ready milestone backdrop & lounge styling sized for this space.',
      cake: 'Delivered chilled directly to the venue pantry 2 hours before guest arrival.',
      music_and_dj: 'Curated celebration playlist calibrated to the venue’s speaker layout.',
      catering: 'Interactive grazing tables and live stations guests love for birthdays.',
      photography: 'Candid milestone coverage capturing every toast and cake moment.',
    },
  },
  corporate: {
    preselected: ['catering', 'lighting_and_sound', 'photography'],
    optional: ['rentals', 'videography'],
    notes: {
      catering: 'All-day working lunch, artisanal coffee breaks, and plated evening mixer.',
      lighting_and_sound: 'Crisp wireless lapel mics, podium audio, and presentation rigging.',
      photography: 'Fast-turnaround keynote and team networking stills.',
      rentals: 'Clean modular conference seating and breakout lounge clusters.',
      videography: 'Multi-angle highlight reel ready for internal & social recap.',
    },
  },
  baby_shower: {
    preselected: ['decoration', 'cake', 'photography'],
    optional: ['catering', 'live_entertainment'],
    notes: {
      decoration: 'Soft daytime floral & cane lounge styling built for sunlit spaces.',
      cake: 'Custom artisanal centerpiece cake delivered chilled to the venue.',
      photography: 'Natural-light family and couple portraits across the venue grounds.',
      catering: 'Curated hi-tea, mocktails, and finger-food grazing spreads.',
      live_entertainment: 'Gentle live acoustic backdrop suited for daytime gatherings.',
    },
  },
  anniversary: {
    preselected: ['decoration', 'catering', 'live_entertainment'],
    optional: ['photography', 'cake'],
    notes: {
      decoration: 'Warm candlelit tablescapes and canopy lighting designed for evening elegance.',
      catering: 'Plated multi-course celebratory dinner with bespoke menu cards.',
      live_entertainment: 'Intimate acoustic trio or jazz duo matched to this venue’s acoustics.',
      photography: 'Editorial couple & family celebration portraits.',
      cake: 'Bespoke tiered celebration cake staged for the evening toast.',
    },
  },
  engagement: {
    preselected: ['decoration', 'photography', 'catering'],
    optional: ['music_and_dj', 'videography'],
    notes: {
      decoration: 'Signature ring-exchange backdrop & entrance florals scaled to this venue.',
      photography: 'Golden-hour couple portraits plus full family ceremony coverage.',
      catering: 'Cocktail starters and celebratory dinner stations.',
      music_and_dj: 'Seamless transition from ring ceremony to evening dance floor.',
      videography: 'Cinematic same-week highlight teaser film.',
    },
  },
};

export function buildRecommendedLinksForProperty(prop, servicesByCategory, propIdx = 0) {
  const eventTypes =
    Array.isArray(prop.supportedEventTypes) && prop.supportedEventTypes.length > 0
      ? prop.supportedEventTypes.slice(0, 3)
      : ['wedding', 'birthday', 'corporate'];

  const links = [];

  for (const evType of eventTypes) {
    const bp = EVENT_CATEGORY_BLUEPRINTS[evType] || EVENT_CATEGORY_BLUEPRINTS.wedding;
    const usedIds = new Set();
    let order = 0;

    const pickFromCategory = (category, isPreselected) => {
      const pool = servicesByCategory.get(category) || [];
      if (pool.length === 0) return;
      const chosen = pool[(propIdx + order) % pool.length];
      if (!chosen || usedIds.has(chosen.id)) return;
      usedIds.add(chosen.id);
      links.push({
        service_id: chosen.id,
        event_type: evType,
        is_preselected: isPreselected,
        host_note: bp.notes[category] || `Recommended ${category.replace(/_/g, ' ')} partner for ${prop.title}.`,
        sort_order: order,
      });
      order += 1;
    };

    for (const cat of bp.preselected) {
      pickFromCategory(cat, true);
    }
    for (const cat of bp.optional) {
      pickFromCategory(cat, false);
    }
  }

  return links;
}
