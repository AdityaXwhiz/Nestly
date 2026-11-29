import crypto from 'node:crypto';
import { PROPERTY_TYPES, SERVICE_CATEGORIES } from '../../config/catalogTypes.js';
import { EVENT_TYPES } from '../../config/eventTypes.js';

export function deterministicUuid(key) {
  const hash = crypto.createHash('sha256').update(key).digest('hex');
  // Set RFC 4122 v4 variant bits deterministically
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    `4${hash.slice(13, 16)}`,
    `${['8', '9', 'a', 'b'][parseInt(hash[16], 16) % 4]}${hash.slice(17, 20)}`,
    hash.slice(20, 32),
  ].join('-');
}

export const DEMO_CUSTOMERS = [
  { email: 'customer@example.test', firstName: 'Aarav', primary: true },
  { email: 'ananya.demo@example.test', firstName: 'Ananya', primary: false },
  { email: 'kabir.demo@example.test', firstName: 'Kabir', primary: false },
  { email: 'meera.demo@example.test', firstName: 'Meera', primary: false },
  { email: 'rohan.demo@example.test', firstName: 'Rohan', primary: false },
  { email: 'priya.demo@example.test', firstName: 'Priya', primary: false },
];

export const DEMO_HOSTS = [
  { email: 'host@example.test', firstName: 'Vikram' },
  { email: 'host2.demo@example.test', firstName: 'Devika' },
  { email: 'host3.demo@example.test', firstName: 'Arjun' },
  { email: 'host4.demo@example.test', firstName: 'Kavita' },
  { email: 'host5.demo@example.test', firstName: 'Siddharth' },
  { email: 'host6.demo@example.test', firstName: 'Neha' },
  { email: 'host7.demo@example.test', firstName: 'Rajesh' },
  { email: 'host8.demo@example.test', firstName: 'Pooja' },
  { email: 'host9.demo@example.test', firstName: 'Karan' },
  { email: 'host10.demo@example.test', firstName: 'Nandini' },
  { email: 'host11.demo@example.test', firstName: 'Ritu' },
  { email: 'host12.demo@example.test', firstName: 'Manish' },
];

export const DEMO_PROVIDERS = [
  {
    email: 'provider@example.test',
    firstName: 'Dev',
    businessName: 'Grand Celebrations Vendor',
    bio: 'Full-service luxury catering, ambient lighting, and bespoke sound production for destination weddings and corporate offsites.',
  },
  {
    email: 'provider2.demo@example.test',
    firstName: 'Zoya',
    businessName: 'Marigold & Brass Decor Co.',
    bio: 'Floral mandaps, brass diya installations, and sustainable botanical styling across Rajasthan, Goa, and Mumbai.',
  },
  {
    email: 'provider3.demo@example.test',
    firstName: 'Raghav',
    businessName: 'Royal Mewar Hospitality & Catering',
    bio: 'Heritage thalis, artisanal chaat bars, and regional feast menus curated by fifth-generation maharajs.',
  },
  {
    email: 'provider4.demo@example.test',
    firstName: 'Tara',
    businessName: 'SugarCraft Couture Patisserie',
    bio: 'Multi-tiered botanical wedding cakes, eggless celebration entremets, and custom dessert tables.',
  },
  {
    email: 'provider5.demo@example.test',
    firstName: 'Ishan',
    businessName: 'Lenscraft Candid Studio',
    bio: 'Editorial wedding photography, documentary portraiture, and fine-art print albums delivered on timeline.',
  },
  {
    email: 'provider6.demo@example.test',
    firstName: 'Nikhil',
    businessName: 'Lumiere Motion Pictures',
    bio: '4K cinema wedding films, drone aerial coverage, and crisp same-day reception teaser edits.',
  },
  {
    email: 'provider7.demo@example.test',
    firstName: 'Samira',
    businessName: 'Pulse & Vinyl Entertainment',
    bio: 'Curated wedding DJs, silent disco headsets, percussionists, and late-night afterparty sets.',
  },
  {
    email: 'provider8.demo@example.test',
    firstName: 'Farhan',
    businessName: 'Raga & Acoustic Collective',
    bio: 'Sufi ensembles, Manganiyar folk artists, string quartets, and unplugged cocktail bands.',
  },
  {
    email: 'provider9.demo@example.test',
    firstName: 'Aisha',
    businessName: 'Bridal Aura & Henna Artistry',
    bio: 'HD bridal makeup studio and organic Rajasthani bridal mehendi artists for sangeet mornings.',
  },
  {
    email: 'provider10.demo@example.test',
    firstName: 'Varun',
    businessName: 'Aether Stage & Concert Audio',
    bio: 'Line-array PA rigs, warm Edison fairy-light canopies, architectural uplighting, and concert trussing.',
  },
  {
    email: 'provider11.demo@example.test',
    firstName: 'Maya',
    businessName: 'Velvet Lounge & Decor Rentals',
    bio: 'Shikara lounge seating, cane dining chairs, glass banquet tables, and weatherproof German hangers.',
  },
  {
    email: 'provider12.demo@example.test',
    firstName: 'Kunal',
    businessName: 'Regal Fleet Guest Transfers',
    bio: 'Chauffeured luxury sedans, airport shuttle coaches, and decorated vintage baraat arrivals.',
  },
];

export const INDIAN_CITIES = [
  {
    city: 'Udaipur',
    state: 'Rajasthan',
    lat: 24.5854,
    lng: 73.7125,
    count: 8,
    neighborhoods: ['Lake Pichola', 'Fateh Sagar', 'Badi Lake', 'Sajjangarh Road', 'Hiran Magri', 'Amberi', 'Shilpgram', 'Bhuwana'],
  },
  {
    city: 'Goa',
    state: 'Goa',
    lat: 15.4909,
    lng: 73.8278,
    count: 8,
    neighborhoods: ['Assagao', 'Candolim', 'Morjim', 'Cavelossim', 'Panaji', 'Anjuna', 'Vagator', 'Benaulim'],
  },
  {
    city: 'Jaipur',
    state: 'Rajasthan',
    lat: 26.9124,
    lng: 75.7873,
    count: 8,
    neighborhoods: ['Amer Road', 'Civil Lines', 'C-Scheme', 'Kukas', 'Bani Park', 'Ajmer Road', 'Malviya Nagar', 'Vaishali Nagar'],
  },
  {
    city: 'Mumbai',
    state: 'Maharashtra',
    lat: 19.076,
    lng: 72.8777,
    count: 8,
    neighborhoods: ['Bandra West', 'Juhu', 'Colaba', 'Worli Sea Face', 'Alibaug Ferry Hub', 'Lower Parel', 'Powai Lake', 'Versova'],
  },
  {
    city: 'Bengaluru',
    state: 'Karnataka',
    lat: 12.9716,
    lng: 77.5946,
    count: 7,
    neighborhoods: ['Indiranagar', 'Sadashivanagar', 'Whitefield', 'Yelahanka', 'Koramangala', 'Devanahalli', 'Lavelle Road'],
  },
  {
    city: 'New Delhi',
    state: 'Delhi',
    lat: 28.6139,
    lng: 77.209,
    count: 7,
    neighborhoods: ['Chhatarpur', 'Mehrauli', 'Chanakyapuri', 'Vasant Kunj', 'Hauz Khas', 'Lutyens Zone', 'Sainik Farms'],
  },
  {
    city: 'Kochi',
    state: 'Kerala',
    lat: 9.9312,
    lng: 76.2673,
    count: 7,
    neighborhoods: ['Fort Kochi', 'Bolgatty Island', 'Willingdon Island', 'Marine Drive', 'Vypeen Beach', 'Kakkanad', 'Panampilly Nagar'],
  },
  {
    city: 'Hyderabad',
    state: 'Telangana',
    lat: 17.385,
    lng: 78.4867,
    count: 7,
    neighborhoods: ['Jubilee Hills', 'Banjara Hills', 'Gachibowli', 'Shamirpet', 'Gandipet Lake', 'Golconda', 'Hitec City'],
  },
];

const VENUE_TYPE_PHOTOS = {
  villa: ['venue-villa-1.jpg', 'venue-villa-2.jpg', 'venue-garden-1.jpg', 'venue-resort-1.jpg'],
  farmhouse: ['venue-farmhouse-1.jpg', 'venue-farmhouse-2.jpg', 'venue-garden-1.jpg', 'venue-villa-1.jpg'],
  banquet_hall: ['venue-banquet-1.jpg', 'venue-banquet-2.jpg', 'venue-lighting-fallback.jpg', 'venue-heritage-1.jpg', 'venue-studio-1.jpg'].filter((f) => !f.includes('fallback')),
  rooftop: ['venue-rooftop-1.jpg', 'venue-rooftop-2.jpg', 'venue-loft-1.jpg', 'venue-villa-2.jpg'],
  beachfront: ['venue-beach-1.jpg', 'venue-beach-2.jpg', 'venue-resort-1.jpg', 'venue-rooftop-2.jpg'],
  heritage: ['venue-heritage-1.jpg', 'venue-heritage-2.jpg', 'venue-banquet-1.jpg', 'venue-garden-1.jpg'],
  garden: ['venue-garden-1.jpg', 'venue-farmhouse-1.jpg', 'venue-farmhouse-2.jpg', 'venue-villa-2.jpg'],
  resort: ['venue-resort-1.jpg', 'venue-beach-1.jpg', 'venue-villa-1.jpg', 'venue-garden-1.jpg'],
  studio: ['venue-studio-1.jpg', 'venue-loft-1.jpg', 'venue-rooftop-1.jpg', 'venue-banquet-2.jpg'],
  loft: ['venue-loft-1.jpg', 'venue-studio-1.jpg', 'venue-rooftop-1.jpg', 'venue-rooftop-2.jpg'],
};

const ALL_PROPERTY_PHOTOS = [
  'venue-villa-1.jpg', 'venue-villa-2.jpg', 'venue-farmhouse-1.jpg', 'venue-farmhouse-2.jpg',
  'venue-banquet-1.jpg', 'venue-banquet-2.jpg', 'venue-rooftop-1.jpg', 'venue-rooftop-2.jpg',
  'venue-beach-1.jpg', 'venue-beach-2.jpg', 'venue-heritage-1.jpg', 'venue-heritage-2.jpg',
  'venue-garden-1.jpg', 'venue-resort-1.jpg', 'venue-studio-1.jpg', 'venue-loft-1.jpg',
];

const PROPERTY_NOUNS_BY_TYPE = {
  villa: ['Villa', 'Retreat', 'Residence', 'Manor'],
  farmhouse: ['Farmhouse', 'Meadow Estate', 'Orchard House', 'Countryside Lawn'],
  banquet_hall: ['Banquet Hall', 'Grand Ballroom', 'Darbar Hall', 'Pavilion'],
  rooftop: ['Sky Terrace', 'Rooftop Lounge', 'Penthouse Deck', 'Starlight Terrace'],
  beachfront: ['Beachfront Villa', 'Cove Pavilion', 'Coastal House', 'Shoreline Deck'],
  heritage: ['Haveli', 'Palace Courtyard', 'Heritage Mahal', 'Fortress House'],
  garden: ['Botanical Lawn', 'Garden Estate', 'Rosewood Courtyard', 'Mughal Garden'],
  resort: ['Lagoon Resort', 'Sanctuary Resort', 'Spa Resort', 'Palm Retreat'],
  studio: ['Atelier Studio', 'Glasshouse Studio', 'Daylight Gallery', 'Boutique Hall'],
  loft: ['Atelier Loft', 'Warehouse Loft', 'Terrace Loft', 'Design Loft'],
};

const PROPERTY_PREFIXES = [
  'Emerald', 'Saffron', 'Aurelia', 'Surya', 'Lotus', 'Amrit', 'Vana', 'Nila',
  'Zaveri', 'Chandni', 'Gulmohar', 'Kaveri', 'Deccan', 'Malabar', 'Aravalli', 'Solstice',
  'Veda', 'Kesar', 'Tamarind', 'Banyan', 'Monsoon', 'Marigold', 'Indigo', 'Serene',
];

const AMENITY_POOL = [
  'wifi', 'pool', 'parking', 'ac', 'kitchen', 'power_backup',
  'bridal_suite', 'outdoor_lawn', 'stage', 'sound_friendly', 'valet', 'wheelchair_access',
];

export function buildDemoProperties() {
  const properties = [];
  let globalIndex = 0;

  for (let cityIdx = 0; cityIdx < INDIAN_CITIES.length; cityIdx++) {
    const c = INDIAN_CITIES[cityIdx];
    for (let i = 0; i < c.count; i++) {
      const idx = globalIndex++;
      // Guarantee featured legacy demos as first Udaipur & Goa listings on host@example.test
      if (cityIdx === 0 && i === 0) {
        properties.push({
          seedKey: 'demo-prop-emerald-lakeside-villa',
          hostEmail: 'host@example.test',
          title: 'Emerald Lakeside Villa',
          description:
            'A serene heritage-styled villa overlooking Lake Pichola with manicured ceremony lawns, stone jharokha balconies, private plunge pool, and indoor pre-function suite ideal for intimate weddings and retreats.',
          location: 'Lake Pichola, Udaipur',
          city: 'Udaipur',
          state: 'Rajasthan',
          property_type: 'villa',
          latitude: 24.5764,
          longitude: 73.6812,
          capacity: 80,
          pricing_minor: 4500000, // ₹45,000/day
          currency: 'INR',
          amenities: ['wifi', 'pool', 'kitchen', 'parking', 'outdoor_lawn', 'bridal_suite'],
          supported_event_types: ['wedding', 'reception', 'anniversary', 'birthday'],
          highlights: ['Lakefront ceremony lawn', 'Private courtyard pool', 'Dedicated bridal suite'],
          photos: ['venue-villa-1.jpg', 'venue-heritage-2.jpg', 'venue-garden-1.jpg', 'venue-villa-2.jpg', 'venue-resort-1.jpg'],
        });
        continue;
      }

      if (cityIdx === 1 && i === 0) {
        properties.push({
          seedKey: 'demo-prop-palm-grove-pavilion',
          hostEmail: 'host@example.test',
          title: 'Palm Grove Pavilion',
          description:
            'Coastal sanctuary surrounded by swaying coconut palms steps from Candolim beach, featuring a breezy oceanfront deck, sunlit reception pergola, and chef prep kitchen.',
          location: 'Candolim, Goa',
          city: 'Goa',
          state: 'Goa',
          property_type: 'beachfront',
          latitude: 15.5181,
          longitude: 73.7626,
          capacity: 120,
          pricing_minor: 3500000, // ₹35,000/day
          currency: 'INR',
          amenities: ['wifi', 'parking', 'outdoor_lawn', 'kitchen', 'sound_friendly', 'pool'],
          supported_event_types: ['wedding', 'reception', 'birthday', 'corporate'],
          highlights: ['Steps from Candolim shore', 'Sunset cocktail lawn', 'Chef prep pantry'],
          photos: ['venue-beach-1.jpg', 'venue-beach-2.jpg', 'venue-resort-1.jpg', 'venue-garden-1.jpg'],
        });
        continue;
      }

      // First 6 listings spread onto primary host@example.test for rich host dashboard, rest across all 12 hosts
      const hostIdx = idx < 6 ? 0 : idx % DEMO_HOSTS.length;
      const propertyType = PROPERTY_TYPES[idx % PROPERTY_TYPES.length];
      const neighborhood = c.neighborhoods[i % c.neighborhoods.length];
      const prefix = PROPERTY_PREFIXES[(cityIdx * 5 + i) % PROPERTY_PREFIXES.length];
      const nounList = PROPERTY_NOUNS_BY_TYPE[propertyType];
      const noun = nounList[(cityIdx + i) % nounList.length];
      const title = `${prefix} ${neighborhood} ${noun}`;

      // Spread points cleanly across +/- 0.045 deg around city coordinates
      const angle = ((idx * 137.5) * Math.PI) / 180;
      const radius = 0.012 + ((idx % 5) * 0.008);
      const latitude = Number((c.lat + Math.sin(angle) * radius).toFixed(6));
      const longitude = Number((c.lng + Math.cos(angle) * radius).toFixed(6));

      const capacityBuckets = [35, 60, 100, 150, 220, 320, 450];
      const capacity = capacityBuckets[(idx + cityIdx) % capacityBuckets.length];

      const priceBandsMinor = [
        1800000, // ₹18,000
        2400000, // ₹24,000
        3200000, // ₹32,000
        4800000, // ₹48,000
        6400000, // ₹64,000
        8500000, // ₹85,000
        11500000, // ₹1,15,000
        16500000, // ₹1,65,000
      ];
      const pricingMinor = priceBandsMinor[(idx * 3 + i) % priceBandsMinor.length];

      const amenityCount = 4 + (idx % 4);
      const amenities = [];
      for (let a = 0; a < amenityCount; a++) {
        amenities.push(AMENITY_POOL[(idx + a * 2) % AMENITY_POOL.length]);
      }

      const eventCount = 3 + (idx % 3);
      const supportedEventTypes = [];
      for (let e = 0; e < eventCount; e++) {
        supportedEventTypes.push(EVENT_TYPES[(idx + e) % EVENT_TYPES.length]);
      }

      const typePhotos = [...(VENUE_TYPE_PHOTOS[propertyType] || []), ...ALL_PROPERTY_PHOTOS];
      const uniquePhotos = [...new Set(typePhotos)];
      const desiredPhotoCount = 3 + (idx % 4); // strictly 3 to 6 photos each
      const photos = uniquePhotos.slice(0, desiredPhotoCount);

      properties.push({
        seedKey: `demo-prop-${c.city.toLowerCase()}-${idx}`,
        hostEmail: DEMO_HOSTS[hostIdx].email,
        title,
        description: `Thoughtfully designed ${propertyType.replace(/_/g, ' ')} located in ${neighborhood}, ${c.city}. Accommodates up to ${capacity} guests with ${amenities.slice(0, 3).join(', ').replace(/_/g, ' ')} and dedicated load-in access for event vendors.`,
        location: `${neighborhood}, ${c.city}`,
        city: c.city,
        state: c.state,
        property_type: propertyType,
        latitude,
        longitude,
        capacity,
        pricing_minor: pricingMinor,
        currency: 'INR',
        amenities: [...new Set(amenities)],
        supported_event_types: [...new Set(supportedEventTypes)],
        highlights: [
          `Located in ${neighborhood}, ${c.city}`,
          `Up to ${capacity} guests`,
          amenities.includes('outdoor_lawn') ? 'Private outdoor celebration space' : 'Climate-controlled event hall',
        ],
        photos,
      });
    }
  }

  return properties;
}

const SERVICE_PHOTOS_BY_CAT = {
  catering: ['service-catering-1.jpg', 'service-catering-2.jpg', 'service-rentals-1.jpg'],
  decoration: ['service-decoration-1.jpg', 'service-decoration-2.jpg', 'venue-garden-1.jpg'],
  cake: ['service-cake-1.jpg', 'service-cake-2.jpg', 'service-catering-1.jpg'],
  photography: ['service-photography-1.jpg', 'service-videography-1.jpg', 'venue-heritage-1.jpg'],
  videography: ['service-videography-1.jpg', 'service-photography-1.jpg', 'service-lighting-1.jpg'],
  music: ['service-dj-1.jpg', 'service-lighting-1.jpg', 'service-live-1.jpg'],
  music_and_dj: ['service-dj-1.jpg', 'service-lighting-1.jpg', 'service-live-1.jpg'],
  live_entertainment: ['service-live-1.jpg', 'service-dj-1.jpg', 'service-lighting-1.jpg'],
  makeup_and_mehendi: ['service-makeup-1.jpg', 'service-decoration-2.jpg', 'service-photography-1.jpg'],
  lighting_and_sound: ['service-lighting-1.jpg', 'service-dj-1.jpg', 'venue-rooftop-1.jpg'],
  rentals: ['service-rentals-1.jpg', 'service-decoration-1.jpg', 'venue-banquet-2.jpg'],
  transport: ['service-transport-1.jpg', 'venue-heritage-1.jpg', 'venue-resort-1.jpg'],
  other: ['service-rentals-1.jpg', 'service-decoration-1.jpg', 'service-lighting-1.jpg'],
};

const CATEGORY_TEMPLATES = {
  catering: [
    'Royal Rajasthani Thali Feast',
    'Coastal Goan Seafood & Grill Bar',
    'Artisan Live Chaat & Street Food Pavilion',
    'Contemporary Pan-Asian Reception Buffet',
    'Awadhi Dum Biryani & Kebab Counter',
    'High-Tea & Artisanal Canapes Service',
    'South Indian Sadhya & Filter Coffee Bar',
    'Jain & Satvik Heritage Wedding Menu',
    'Corporate Working Lunch & Espresso Bar',
    'Midnight Comfort Slider & Chai Cart',
  ],
  decoration: [
    'Marigold & Brass Heritage Mandap Styling',
    'Pastel Botanical Floral Arch & Aisle',
    'Candlelight Glasshouse Reception Tablescape',
    'Bohemian Pampas & Cane Haldi Lounge',
    'Minimalist White Orchid Corporate Stage',
    'Royal Crimson & Jasmine Varmala Backdrop',
    'Floating Lotus Poolside Decor Suite',
    'Rustic Olive & Edison Pergola Draping',
    'Festive Monsoon Terrace Fairy Canopy',
    'Bespoke Sangeet Photobooth & Entrance Tunnel',
  ],
  cake: [
    'Three-Tier Vanilla Bean & Pressed Floral Cake',
    'Belgian Dark Chocolate Hazelnut Celebration Tier',
    'Eggless Rasmalai & Pistachio Fusion Wedding Cake',
    'Artisanal Macaron Tower & Dessert Grazing Table',
    'Monogrammed Champagne Sponge Reception Cake',
    'Mango Mascarpone Summer Milestone Cake',
    'Red Velvet & Cream Cheese Tiered Centerpiece',
    'Petite Cupcake & Madeleine Favor Display',
    'Corporate Branded Celebration Cake Suite',
    'Classic Lemon Elderflower Naked Cake',
  ],
  photography: [
    'Full-Day Candid & Editorial Wedding Coverage',
    'Intimate Couple Pre-Wedding Portrait Session',
    'Sangeet & Mehendi Documentary Team (2 Shooters)',
    'Corporate Summit & Keynote Event Stills',
    'Milestone Birthday & Family Legacy Portrait Pack',
    'Heritage Architecture & Reception Fine-Art Stills',
    'Elopement & Micro-Wedding 6-Hour Coverage',
    'On-Site Polaroid Guestbook & Print Station',
    'Bridal Getting-Ready & First-Look Editorial',
    'Multi-Day Destination Festival Photo Crew',
  ],
  videography: [
    '4K Cinema Feature Film & 3-Min Highlight Reel',
    'Same-Day Sangeet Edit for Reception Screening',
    'Aerial Drone & Gimbal Venue Cinematography',
    'Intimate Elopement Super-8 Inspired Short Film',
    'Corporate Event Aftermovie & Testimonial Cut',
    'Dual-Camera Ceremony + Cocktail Reel Package',
    'Reels & Vertical Social Stories Live Creator',
    'Live Multi-Cam Ceremony Stream Setup',
    'Pre-Wedding Destination Teaser Film',
    'Full Multi-Day Celebration Docuseries',
  ],
  music_and_dj: [
    'Sound & DJ Production',
    'Sunset Vinyl & Tropical House Cocktail DJ',
    'Bollywood & Bhangra High-Energy Sangeet DJ',
    'Silent Disco Three-Channel Afterparty Rig',
    'Corporate Gala DJ & Emcee Lounge Set',
    'Electronic & Afro-House Poolside Set',
    'Wedding Reception First-Dance Audio Mix & DJ',
    'Mehendi Courtyard Acoustic Chillout Set',
    'Club-Grade Pioneer CDJ + Sub-Bass Setup',
    'DJ + Live Dhol Fusion Baraat Package',
  ],
  live_entertainment: [
    'Rajasthani Manganiyar Folk & Sufi Ensemble',
    'Acoustic Indie Trio for Sundowner Cocktails',
    'Classical Flute & Sitar Welcome Duo',
    'Electric Violin & Percussionist Reception Act',
    'Unplugged Bollywood & Ghazal Live Band',
    'Interactive Celebrity Emcee & Game Host',
    'Kerala Chenda Melam & Traditional Welcomers',
    'Jazz & Saxophone Terrace Quartet',
    'Fire-Poi & LED Visual Finale Showcase',
    'Caricature & Live Watercolor Guest Artist',
  ],
  makeup_and_mehendi: [
    'Bridal HD Airbrush & Hair Styling Suite',
    'Organically Sourced Bridal Mehendi Design',
    'Family & Bridesmaid Glam Squad (4 Guests)',
    'Sangeet Glow Saree Draping & Hair Team',
    'Guest Instant Henna Cone Bar (3 Artists)',
    'Groom Styling, Beard & Turban Tying Team',
    'Waterproof Beach Wedding Makeup Kit',
    'Corporate Panel Speaker Touch-Up Artist',
    'Editorial Destination Look Change Package',
    'Traditional South Indian Bridal Muhurtham Styling',
  ],
  lighting_and_sound: [
    'Warm Edison Bulb & String Canopy Package',
    'Full Concert Truss, Moving Heads & HAZE Rig',
    'Architectural Facade LED Uplighting (32 Fixtures)',
    'Bose Line-Array Outdoor Lawn Audio System',
    'Wireless Lapel Mics & Podium AV Suite',
    'Crystal Chandelier & Pin-Spot Dining Illumination',
    'Monogram Gobo Projection & Stage Wash',
    'Poolside Floating LED Orb & Uplight Kit',
    'Silent Whisper Generator & Power Distribution',
    'Custom DMX Timecoded Sangeet Light Show',
  ],
  rentals: [
    'White German Hanger Weatherproof Canopy',
    'Teak Crossback Chairs & Linen Tables (50 Pax)',
    'Cane Boho Cocktail Loungers & Daybeds Set',
    'Velvet Diwan & Brass Side Table Seating',
    'Modular Wooden Dance Floor (24x24 ft)',
    'Outdoor Patio Mist Fans & Evening Heaters',
    'Vintage Bar Counter & Ice Well Setup',
    'LED Video Backdrop Wall & Risers',
    'Acoustic Panel & Mobile VIP Greenroom Pod',
    'Premium Porcelain & Brass Tableware Rental',
  ],
  transport: [
    'Chauffeured Luxury Sedan Arrival Fleet',
    'Decorated Vintage Car Baraat Entry',
    'AC 35-Seater Luxury Guest Shuttle Coach',
    'Airport Meet-and-Greet SUV Transfers',
    'Executive Innova Crysta Hospitality Pool (3 Cars)',
    'Electric Golf Buggy Shuttle for Resort Estates',
    'Valet Marshal & Parking Coordination Team',
    'VIP Tempo Traveller Intercity Charter',
    'Dedicated Artist & Vendor Gear Van',
    'Zero-Wait Dawn Checkout Departure Fleet',
  ],
  other: [
    'On-Site Day-Of Lead Wedding Coordinator Team',
    'Bespoke Handwritten Welcome Hamper Curation',
    'Licensed Event Hospitality & Crowd Stewards',
    'Live Artisanal Filter Coffee & Masala Chai Cart',
    'Zero-Waste Post-Event Compost & Cleanup Crew',
    'Custom Fragrance Candle Bar Guest Favors',
    'Kids Play Corner & Babysitting Hospitality Desk',
    'Valet Umbrella & Monsoon Footwear Concierge',
    'Dedicated Pet-Friendly Event Sitter Team',
    'On-Call Paramedic & First-Aid Hospitality Post',
  ],
};

export function buildDemoServices() {
  const services = [];
  let idx = 0;

  for (let cIdx = 0; cIdx < SERVICE_CATEGORIES.length; cIdx++) {
    const category = SERVICE_CATEGORIES[cIdx];
    const titles = CATEGORY_TEMPLATES[category];

    for (let j = 0; j < titles.length; j++) {
      const globalIdx = idx++;
      const title = titles[j];

      // Preserve canonical seed titles on primary provider@example.test cleanly
      if (title === 'Sound & DJ Production') {
        services.push({
          seedKey: 'demo-svc-sound-dj-production',
          providerEmail: 'provider@example.test',
          title: 'Sound & DJ Production',
          description:
            'Complete high-end acoustic sound system, Pioneer DJ console, wireless ceremony microphones, and dynamic ambient lighting tuned for indoor ballrooms and outdoor lawns.',
          category: 'music', // legacy category preserved for existing seed compatibility; covered under music_and_dj filter
          kind: 'exclusive',
          price_minor: 1500000, // ₹15,000
          currency: 'INR',
          duration_minutes: 300,
          capacity: null,
          tags: ['dj', 'sound', 'sangeet', 'reception'],
          included_items: ['Pioneer DJ console & technician', 'Dual 18-inch subwoofers', '2 wireless handheld microphones', 'Delivery & soundcheck'],
          photos: ['service-dj-1.jpg', 'service-lighting-1.jpg', 'service-live-1.jpg'],
        });
        continue;
      }

      if (cIdx === 0 && j === 0) {
        services.push({
          seedKey: 'demo-svc-artisan-banquet-catering',
          providerEmail: 'provider@example.test',
          title: 'Artisan Banquet Catering',
          description:
            'Farm-to-table multi-course gourmet buffet with live culinary stations, regional Indian specialties, trained uniformed servers, and full chafing & crockery setup.',
          category: 'catering',
          kind: 'capacity',
          price_minor: 80000, // ₹800 per guest/plate
          currency: 'INR',
          duration_minutes: 360,
          capacity: 300,
          tags: ['buffet', 'indian', 'live-counters', 'vegetarian-options'],
          included_items: ['5 starters & 7 mains course spread', '2 live preparation counters', 'Bone china tableware & linens', 'Dedicated banquet captain & stewards'],
          photos: ['service-catering-1.jpg', 'service-catering-2.jpg', 'service-rentals-1.jpg'],
        });
        continue;
      }

      // Distribute first ~10 across primary provider + balanced across all 12 providers
      const providerIdx = globalIdx < 8 ? 0 : (cIdx + j) % DEMO_PROVIDERS.length;
      const isCapacity =
        category === 'catering' ||
        category === 'rentals' ||
        (category === 'cake' && j % 2 === 1) ||
        (category === 'transport' && j % 3 === 0);

      const priceByCat = {
        catering: [75000, 110000, 145000, 190000, 240000],
        decoration: [2200000, 3500000, 5200000, 7500000, 9500000],
        cake: [450000, 750000, 1200000, 1650000],
        photography: [2800000, 4200000, 6500000, 8800000],
        videography: [3200000, 4800000, 7200000, 9500000],
        music_and_dj: [1600000, 2400000, 3600000, 4800000],
        live_entertainment: [1800000, 2800000, 4000000, 5500000],
        makeup_and_mehendi: [1200000, 1800000, 2600000, 3500000],
        lighting_and_sound: [1500000, 2500000, 4200000, 6000000],
        rentals: [95000, 150000, 280000, 450000],
        transport: [650000, 1100000, 1800000, 2600000],
        other: [800000, 1400000, 2200000, 3000000],
      };

      const band = priceByCat[category] || [1000000];
      const priceMinor = band[j % band.length];
      const catPhotos = SERVICE_PHOTOS_BY_CAT[category] || ['service-decoration-1.jpg', 'service-catering-1.jpg'];
      const photoCount = 2 + (globalIdx % 2); // 2-3 photos per service

      services.push({
        seedKey: `demo-svc-${category}-${j}`,
        providerEmail: DEMO_PROVIDERS[providerIdx].email,
        title,
        description: `${title} delivered by ${DEMO_PROVIDERS[providerIdx].businessName}. Designed for seamless coordination across destination venues, corporate events, and family celebrations.`,
        category,
        kind: isCapacity ? 'capacity' : 'exclusive',
        price_minor: priceMinor,
        currency: 'INR',
        duration_minutes: isCapacity ? null : 240 + (j % 3) * 60,
        capacity: isCapacity ? (category === 'catering' ? 400 : 120) : null,
        tags: [category, isCapacity ? 'per-unit' : 'full-event', 'india', j % 2 === 0 ? 'outdoor-ready' : 'indoor-safe'],
        included_items: [
          'Pre-event site coordination call',
          isCapacity ? 'Scalable per-guest / per-unit fulfilment' : 'Dedicated on-site team for the event window',
          'Standard setup and teardown included',
        ],
        photos: catPhotos.slice(0, photoCount),
      });
    }
  }

  return services;
}

export const DEMO_PACKAGES = [
  {
    seedKey: 'demo-pkg-royal-udaipur-wedding',
    name: 'Royal Udaipur Wedding Essentials',
    event_type: 'wedding',
    description: 'Curated wedding core combining gourmet catering, marigold heritage mandap styling, candid editorial photography, and sound & DJ production.',
    coverAsset: 'service-decoration-2.jpg',
    serviceTitles: [
      { title: 'Artisan Banquet Catering', quantity: 50 },
      { title: 'Marigold & Brass Heritage Mandap Styling', quantity: 1 },
      { title: 'Full-Day Candid & Editorial Wedding Coverage', quantity: 1 },
      { title: 'Sound & DJ Production', quantity: 1 },
    ],
  },
  {
    seedKey: 'demo-pkg-coastal-reception',
    name: 'Coastal Sunset Reception Bundle',
    event_type: 'reception',
    description: 'Tailored for beachfront and rooftop cocktail receptions: botanical floral arch, sunset vinyl DJ, fairy-light canopy, and tiered wedding cake.',
    coverAsset: 'venue-beach-1.jpg',
    serviceTitles: [
      { title: 'Pastel Botanical Floral Arch & Aisle', quantity: 1 },
      { title: 'Sunset Vinyl & Tropical House Cocktail DJ', quantity: 1 },
      { title: 'Warm Edison Bulb & String Canopy Package', quantity: 1 },
      { title: 'Three-Tier Vanilla Bean & Pressed Floral Cake', quantity: 1 },
    ],
  },
  {
    seedKey: 'demo-pkg-corporate-summit',
    name: 'Executive Offsite & Summit Pack',
    event_type: 'corporate',
    description: 'Complete corporate event bundle featuring working lunch catering, minimalist keynote stage decor, podium AV audio, and event photography.',
    coverAsset: 'venue-banquet-1.jpg',
    serviceTitles: [
      { title: 'Corporate Working Lunch & Espresso Bar', quantity: 40 },
      { title: 'Minimalist White Orchid Corporate Stage', quantity: 1 },
      { title: 'Wireless Lapel Mics & Podium AV Suite', quantity: 1 },
      { title: 'Corporate Summit & Keynote Event Stills', quantity: 1 },
    ],
  },
  {
    seedKey: 'demo-pkg-garden-milestone',
    name: 'Garden Milestone Celebration Pack',
    event_type: 'birthday',
    description: 'Effortless outdoor milestone celebration: artisanal grazing dessert & cake table, unplugged acoustic band, and warm courtyard string lighting.',
    coverAsset: 'service-cake-2.jpg',
    serviceTitles: [
      { title: 'Artisanal Macaron Tower & Dessert Grazing Table', quantity: 1 },
      { title: 'Acoustic Indie Trio for Sundowner Cocktails', quantity: 1 },
      { title: 'Warm Edison Bulb & String Canopy Package', quantity: 1 },
    ],
  },
  {
    seedKey: 'demo-pkg-baby-shower-brunch',
    name: 'Pastel Courtyard Baby Shower Brunch',
    event_type: 'baby_shower',
    description: 'Warm daytime celebration bundle with high-tea canapes, pastel floral tablescape, and intimate portrait coverage.',
    coverAsset: 'service-decoration-1.jpg',
    serviceTitles: [
      { title: 'High-Tea & Artisanal Canapes Service', quantity: 30 },
      { title: 'Bohemian Pampas & Cane Haldi Lounge', quantity: 1 },
      { title: 'Intimate Couple Pre-Wedding Portrait Session', quantity: 1 },
    ],
  },
];

export const REVIEW_SNIPPETS_POSITIVE = [
  'Seamless event execution from load-in to late-night teardown. Our family felt looked after at every step.',
  'The property courtyard looked even better in person than in the photos, and the host coordinated effortlessly with our caterers.',
  'Spotless preparation, punctual crew, and guests could not stop complimenting the ambience and food.',
  'Super communicative, transparent pricing with no surprises, and great attention to ceremonial timing.',
  'Handled our 140-guest reception smoothly even with a quick afternoon setup turnaround.',
  'Warm hospitality, clean bridal spaces, and stellar acoustic setup across both the lawn and indoor hall.',
];

export const REVIEW_SNIPPETS_GOOD = [
  'Beautiful setting and helpful staff overall. Parking marshals handled the evening rush fairly well.',
  'Great quality and fair value for the event window. Setup took slightly longer than planned, though everything started on time.',
];
