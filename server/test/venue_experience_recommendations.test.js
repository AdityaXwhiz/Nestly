import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import app from '../src/app.js';
import { pool } from '../src/infrastructure/postgres.js';
import { redis } from '../src/infrastructure/redis.js';
import { propertiesRepository } from '../src/modules/properties/repository.js';

const uid = () => crypto.randomUUID().slice(0, 8);

async function registerAndLogin(role, fullName) {
  const email = `vx_${role.toLowerCase()}_${uid()}@example.test`;
  const password = 'Password123!';
  const regRes = await request(app)
    .post('/api/v1/auth/register')
    .send({ email, password, role, full_name: fullName });
  assert.equal(regRes.status, 201);
  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password });
  assert.equal(loginRes.status, 200);
  return {
    token: loginRes.body.accessToken || loginRes.body.token,
    user: loginRes.body.user,
  };
}

describe('Venue Experience & Pre-Selected Recommendations Test Suite', () => {
  let host;
  let provider;
  let propertyId;
  let cateringSvcId;
  let decorSvcId;
  let inactiveSvcId;

  before(async () => {
    host = await registerAndLogin('HOST', 'Rohan Verma');
    provider = await registerAndLogin('PROVIDER', 'Saffron Events Studio');

    const provRes = await request(app)
      .post('/api/v1/providers')
      .set('Authorization', `Bearer ${provider.token}`)
      .send({ business_name: 'Saffron Events Studio' });
    assert.equal(provRes.status, 201);

    const s1 = await request(app)
      .post('/api/v1/services')
      .set('Authorization', `Bearer ${provider.token}`)
      .send({
        title: 'Signature Sunset Catering',
        description: 'Live multi-cuisine banquet stations for outdoor lawns.',
        category: 'catering',
        kind: 'exclusive',
        price_minor: 2400000,
        currency: 'INR',
      });
    assert.equal(s1.status, 201);
    cateringSvcId = s1.body.service.id;

    const s2 = await request(app)
      .post('/api/v1/services')
      .set('Authorization', `Bearer ${provider.token}`)
      .send({
        title: 'Marigold & Fairy Light Styling',
        description: 'Architectural floral canopy and candlelit tablescapes.',
        category: 'decoration',
        kind: 'exclusive',
        price_minor: 1600000,
        currency: 'INR',
      });
    assert.equal(s2.status, 201);
    decorSvcId = s2.body.service.id;

    const s3 = await request(app)
      .post('/api/v1/services')
      .set('Authorization', `Bearer ${provider.token}`)
      .send({
        title: 'Paused Fireworks Show',
        description: 'Temporarily inactive service that must never appear in public recommendations.',
        category: 'lighting_and_sound',
        kind: 'exclusive',
        price_minor: 900000,
        currency: 'INR',
        status: 'INACTIVE',
      });
    assert.equal(s3.status, 201);
    inactiveSvcId = s3.body.service.id;
  });

  after(async () => {
    if (redis.status !== 'end') {
      await redis.quit().catch(() => {});
    }
    await pool.end().catch(() => {});
  });

  it('persists and returns rich venue_experience on property create/get/update and rejects malformed keys', async () => {
    const createRes = await request(app)
      .post('/api/v1/properties')
      .set('Authorization', `Bearer ${host.token}`)
      .send({
        title: 'Cliffside Breeze Estate',
        description: 'Architectural coastal villa designed for sunset weddings and corporate retreats.',
        city: 'Goa',
        location: 'Vagator, Goa',
        property_type: 'villa',
        capacity: 180,
        pricing_minor: 5000000,
        currency: 'INR',
        supported_event_types: ['wedding', 'birthday'],
        venue_experience: {
          tagline: 'Open-air sea-facing estate built for golden-hour vows',
          atmosphere_tags: ['Sea breeze', 'Private lawn'],
          spaces: [
            {
              name: 'Cliffside Sunset Lawn',
              setting: 'outdoor',
              area_sqft: 4800,
              seated_capacity: 140,
              standing_capacity: 180,
              description: 'Levelled grass lawn with hidden 3-phase power boxes overlooking the ocean.',
              photo_index: 0,
              best_for: ['Ceremony', 'Live dining'],
            },
          ],
          event_timeline_sample: [
            {
              time: '4:30 PM',
              title: 'Guest Arrival & Welcome Drinks',
              detail: 'Chilled coconut coolers on the deck as guests arrive.',
              space_name: 'Cliffside Sunset Lawn',
            },
          ],
          house_rules: {
            music_curfew: '10:30 PM outdoor · indoor lounge until midnight',
            parking_slots: 60,
            backup_power: true,
            external_catering_allowed: true,
            wheelchair_accessible: true,
          },
          nearby_landmarks: [
            {
              name: 'Manohar International Airport',
              category: 'airport',
              distance_km: 25.5,
              drive_minutes: 35,
            },
          ],
        },
      });

    assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
    propertyId = createRes.body.property.id;
    assert.equal(createRes.body.property.venue_experience.spaces.length, 1);

    const getRes = await request(app).get(`/api/v1/properties/${propertyId}`);
    assert.equal(getRes.status, 200);
    assert.equal(
      getRes.body.property.venue_experience.tagline,
      'Open-air sea-facing estate built for golden-hour vows',
    );
    assert.equal(getRes.body.property.venue_experience.house_rules.parking_slots, 60);

    // Rejects unknown key inside venue_experience (.strict())
    const badUpdate = await request(app)
      .put(`/api/v1/properties/${propertyId}`)
      .set('Authorization', `Bearer ${host.token}`)
      .send({
        venue_experience: {
          tagline: 'Updated',
          unknown_field: 'nope',
        },
      });
    assert.equal(badUpdate.status, 400);
  });

  it('returns venue-specific pre-selected setups with authoritative server-computed totals and excludes INACTIVE services', async () => {
    await propertiesRepository.setRecommendedServiceLinks(propertyId, [
      {
        service_id: cateringSvcId,
        event_type: 'wedding',
        is_preselected: true,
        host_note: 'Tested on our lawn power pedestals.',
        sort_order: 0,
      },
      {
        service_id: decorSvcId,
        event_type: 'wedding',
        is_preselected: true,
        host_note: 'Sized to frame the cliffside view.',
        sort_order: 1,
      },
      {
        service_id: inactiveSvcId,
        event_type: 'wedding',
        is_preselected: true,
        host_note: 'Must be filtered out because INACTIVE',
        sort_order: 2,
      },
    ]);

    const res = await request(app).get(
      `/api/v1/properties/${propertyId}/recommendations?event_type=wedding`,
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.selected_event_type, 'wedding');
    assert.ok(res.body.active_setup);

    // Only the 2 ACTIVE services appear; INACTIVE service is strictly excluded
    const svcs = res.body.active_setup.services;
    assert.equal(svcs.length, 2);
    assert.ok(!svcs.some((s) => s.id === inactiveSvcId));
    assert.equal(svcs[0].host_note, 'Tested on our lawn power pedestals.');

    // Server-computed integer minor-unit totals (50,000 + 24,000 + 16,000 = 90,000 INR = 9000000 minor)
    assert.equal(res.body.active_setup.venue_per_day_minor, 5000000);
    assert.equal(res.body.active_setup.preselected_services_minor, 4000000);
    assert.equal(res.body.active_setup.estimated_one_day_total_minor, 9000000);
    assert.deepEqual(res.body.active_setup.preselected_service_ids.sort(), [cateringSvcId, decorSvcId].sort());
  });
});
