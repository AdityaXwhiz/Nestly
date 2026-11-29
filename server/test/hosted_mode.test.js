import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import helmet from 'helmet';
import request from 'supertest';

process.env.NODE_ENV = 'test';

const { parseEnv } = await import('../src/config/env.js');
const { buildPgPoolConfig } = await import('../src/infrastructure/postgres.js');
const { buildHostedHelmetOptions, mountClientStatic } = await import('../src/app.js');
const { createMockProviderApp } = await import('../src/infrastructure/payment/mockProvider.js');
const { setupStorage } = await import('../src/infrastructure/s3/setupStorage.js');
const { FakePaymentProvider } = await import('../src/infrastructure/payment/fakeProvider.js');

describe('Free Cloud Hosted Mode (Single-Container Option A)', () => {
  const strongJwt = crypto.randomBytes(32).toString('hex');
  const strongWebhook = crypto.randomBytes(32).toString('hex');

  const hostedBaseEnv = {
    NODE_ENV: 'production',
    PORT: '10000',
    TRUST_PROXY: '1',
    DATABASE_URL: 'postgresql://postgres.ref:StrongPass123@aws-0-ap-south-1.pooler.supabase.com:5432/postgres',
    DB_SSL: 'true',
    DB_SSL_CA_BASE64: Buffer.from('-----BEGIN CERTIFICATE-----\nDEMO_CA\n-----END CERTIFICATE-----\n').toString('base64'),
    REDIS_URL: 'disabled',
    JWT_ACCESS_SECRET: strongJwt,
    PAYMENT_WEBHOOK_SECRET: strongWebhook,
    PAYMENT_PROVIDER: 'mock',
    SERVE_CLIENT: 'true',
    HOSTED_SINGLE_PROCESS: 'true',
    AUTO_MIGRATE: 'true',
    PUBLISHER: 'log',
    AWS_REGION: 'ap-south-1',
    S3_ENDPOINT: 'https://demo1234.storage.supabase.co/storage/v1/s3',
    S3_BUCKET: 'nestly-media',
    S3_FORCE_PATH_STYLE: 'true',
    AWS_ACCESS_KEY_ID: 'supa_key_id',
    AWS_SECRET_ACCESS_KEY: 'supa_secret_key',
    MEDIA_PUBLIC_BASE_URL: 'https://demo1234.supabase.co/storage/v1/object/public/nestly-media',
    RENDER_EXTERNAL_URL: 'https://nestly-demo.onrender.com',
  };

  describe('1. Environment Parsing & Optional Redis', () => {
    it('parses hosted single-container config with REDIS_URL=disabled and merges RENDER_EXTERNAL_URL', () => {
      const res = parseEnv(hostedBaseEnv);
      assert.equal(res.success, true, JSON.stringify(res.error?.issues));
      assert.equal(res.data.REDIS_URL, null);
      assert.equal(res.data.SERVE_CLIENT, true);
      assert.equal(res.data.HOSTED_SINGLE_PROCESS, true);
      assert.equal(res.data.AUTO_MIGRATE, true);
      assert.equal(res.data.OPENSEARCH_ENDPOINT, null);
      assert.ok(res.data.CORS_ORIGINS.includes('https://nestly-demo.onrender.com'));
    });

    it('allows omitting REDIS_URL completely while still rejecting invalid non-redis URLs', () => {
      const { REDIS_URL, ...withoutRedis } = hostedBaseEnv;
      const okRes = parseEnv(withoutRedis);
      assert.equal(okRes.success, true, JSON.stringify(okRes.error?.issues));
      assert.equal(okRes.data.REDIS_URL, null);

      const badRes = parseEnv({ ...hostedBaseEnv, REDIS_URL: 'https://not-redis.example.com' });
      assert.equal(badRes.success, false);
    });
  });

  describe('2. Postgres Strict TLS with DB_SSL_CA_BASE64', () => {
    it('decodes DB_SSL_CA_BASE64 and keeps rejectUnauthorized: true', () => {
      const pem = '-----BEGIN CERTIFICATE-----\nSUPABASE_ROOT_CA\n-----END CERTIFICATE-----\n';
      const cfg = buildPgPoolConfig({
        DATABASE_URL: hostedBaseEnv.DATABASE_URL,
        DB_POOL_MAX: 5,
        DB_SSL: true,
        DB_SSL_CA_BASE64: Buffer.from(pem, 'utf8').toString('base64'),
      });
      assert.equal(cfg.ssl.rejectUnauthorized, true);
      assert.equal(cfg.ssl.ca, pem);
    });
  });

  describe('3. Same-Origin React SPA Serving & Hosted CSP', () => {
    it('serves /config.js, immutable /assets/*, SPA index.html fallback, CSP origins, and keeps /api/* 404 JSON', async () => {
      const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'nestly-client-dist-'));
      fs.mkdirSync(path.join(tmpDist, 'assets'), { recursive: true });
      fs.writeFileSync(path.join(tmpDist, 'index.html'), '<!doctype html><html><body><div id="root">Nestly SPA</div></body></html>');
      fs.writeFileSync(path.join(tmpDist, 'assets', 'app-abc123.js'), 'console.log("ok");');

      try {
        const parsed = parseEnv(hostedBaseEnv).data;
        const testApp = express();
        testApp.use(helmet(buildHostedHelmetOptions(parsed)));
        testApp.get('/api/v1/ping', (_req, res) => res.json({ pong: true }));
        mountClientStatic(testApp, { clientDistDir: tmpDist });
        testApp.use((_req, res) => res.status(404).json({ code: 'NOT_FOUND', message: 'Endpoint not found' }));

        // 1. Runtime /config.js
        const cfgRes = await request(testApp).get('/config.js');
        assert.equal(cfgRes.status, 200);
        assert.match(cfgRes.headers['content-type'], /javascript/);
        assert.match(cfgRes.headers['cache-control'], /no-store/);
        assert.match(cfgRes.text, /API_BASE_URL:\s*"\/api\/v1"/);

        // 2. Hashed /assets/*
        const assetRes = await request(testApp).get('/assets/app-abc123.js');
        assert.equal(assetRes.status, 200);
        assert.match(assetRes.headers['cache-control'], /immutable/);

        // 3. Client-side deep route falls back to index.html with hosted CSP allowing media + OSM tiles
        const spaRes = await request(testApp).get('/properties/12345');
        assert.equal(spaRes.status, 200);
        assert.match(spaRes.headers['content-type'], /text\/html/);
        assert.match(spaRes.headers['cache-control'], /no-store/);
        assert.match(spaRes.text, /Nestly SPA/);

        const csp = spaRes.headers['content-security-policy'] || '';
        assert.ok(csp.includes('https://demo1234.supabase.co'), `Expected media origin in CSP: ${csp}`);
        assert.ok(csp.includes('https://demo1234.storage.supabase.co'), `Expected S3 upload origin in CSP: ${csp}`);
        assert.ok(csp.includes('https://*.tile.openstreetmap.org'), `Expected OSM tiles in CSP: ${csp}`);

        // 4. Unknown API route STILL returns JSON 404 (not HTML)
        const api404 = await request(testApp).get('/api/v1/nonexistent');
        assert.equal(api404.status, 404);
        assert.equal(api404.body.code, 'NOT_FOUND');
      } finally {
        fs.rmSync(tmpDist, { recursive: true, force: true });
      }
    });
  });

  describe('4. Embedded Loopback Mock Payment Provider Webhook Delivery', () => {
    it('delivers an HMAC-SHA256 signed payment.succeeded webhook to the target URL', async () => {
      let receivedWebhook;
      const webhookPromise = new Promise((resolve) => {
        receivedWebhook = resolve;
      });

      const receiverApp = express();
      receiverApp.use(
        express.json({
          verify: (req, _res, buf) => {
            req.rawBody = buf.toString('utf-8');
          },
        }),
      );
      receiverApp.post('/api/v1/payments/webhook', (req, res) => {
        receivedWebhook({
          rawBody: req.rawBody,
          headers: req.headers,
          body: req.body,
        });
        res.status(200).json({ ok: true });
      });

      const receiverSrv = http.createServer(receiverApp);
      await new Promise((r) => receiverSrv.listen(0, '127.0.0.1', r));
      const receiverPort = receiverSrv.address().port;

      const mockApp = createMockProviderApp({
        webhookUrl: `http://127.0.0.1:${receiverPort}/api/v1/payments/webhook`,
        secret: strongWebhook,
      });
      const mockSrv = http.createServer(mockApp);
      await new Promise((r) => mockSrv.listen(0, '127.0.0.1', r));
      const mockPort = mockSrv.address().port;

      try {
        const chargeRes = await fetch(`http://127.0.0.1:${mockPort}/charges`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': 'hosted-test-idem-1',
          },
          body: JSON.stringify({
            amount_minor: 250000,
            currency: 'INR',
            reference: 'ch_hosted_1',
          }),
        });
        assert.equal(chargeRes.status, 200);
        const chargeBody = await chargeRes.json();
        assert.equal(chargeBody.reference, 'ch_hosted_1');

        const webhook = await Promise.race([
          webhookPromise,
          new Promise((_, rej) => setTimeout(() => rej(new Error('Webhook timed out')), 3000)),
        ]);
        assert.equal(webhook.body.type, 'payment.succeeded');
        assert.equal(webhook.body.data.reference, 'ch_hosted_1');

        const verifier = new FakePaymentProvider();
        const verified = verifier.verifyWebhook(webhook.rawBody, webhook.headers, strongWebhook);
        assert.equal(verified.valid, true);
      } finally {
        await new Promise((r) => mockSrv.close(r));
        await new Promise((r) => receiverSrv.close(r));
      }
    });
  });

  describe('5. Managed S3 Gateway Compatibility (setupStorage)', () => {
    it('skips PutBucketPolicy gracefully when storage gateway returns NotImplemented', async () => {
      const seenCommands = [];
      const fakeS3 = {
        send: async (cmd) => {
          const name = cmd.constructor.name;
          seenCommands.push(name);
          if (name === 'PutBucketCorsCommand' || name === 'PutBucketPolicyCommand') {
            const err = new Error('Not Implemented');
            err.name = 'NotImplemented';
            throw err;
          }
          return {};
        },
      };

      await setupStorage({ bucketName: 'nestly-media', client: fakeS3 });
      assert.deepEqual(seenCommands, ['HeadBucketCommand', 'PutBucketCorsCommand', 'PutBucketPolicyCommand']);
    });
  });
});
