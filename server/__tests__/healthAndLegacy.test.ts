// @vitest-environment node
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { buildSampleSoapNote, createTestHarness } from './testHelpers';

describe('Health & Legacy Compatibility Endpoints', () => {
  it('GET /api/health preserves exact legacy shape', async () => {
    const { app } = createTestHarness();
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', app: 'MedScribe Lite' });
  });

  it('GET /api/v1/health and /api/v1/ready return readiness telemetry without secrets', async () => {
    const { app } = createTestHarness();
    const h = await request(app).get('/api/v1/health');
    expect(h.status).toBe(200);
    expect(h.body.status).toBe('ok');
    expect(h.body.service).toBe('medscribe-api');

    const r = await request(app).get('/api/v1/ready');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      status: 'ready',
      database: 'memory',
      inference: 'local_fallback',
    });
  });

  it('POST /api/medscribe/generate preserves SOAPNote response shape and validates inputs', async () => {
    const { app } = createTestHarness();

    const bad = await request(app).post('/api/medscribe/generate').send({ patientInfo: { name: 'A' } });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('Either consultation transcript text or audio input is required.');

    const ok = await request(app)
      .post('/api/medscribe/generate')
      .send({
        patientInfo: { name: 'Jane', age: 34, sex: 'Female' },
        transcript: 'Patient reports fever for 3 days.',
      });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual(buildSampleSoapNote());
  });

  it('POST /api/medscribe/generate sanitizes 500 errors without leaking internal details or secrets', async () => {
    const failingAdapter = {
      isConfigured: () => true,
      generateDraft: async () => {
        throw new Error('upstream sk-secret-key-leak failure with PHI transcript');
      },
    };
    const { app } = createApp({ geminiAdapter: failingAdapter as never });
    const res = await request(app)
      .post('/api/medscribe/generate')
      .send({ transcript: 'Patient John Doe has sensitive PHI.' });

    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Failed to generate SOAP note from clinical transcript.');
    expect(res.body.details).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('sk-secret-key-leak');
    expect(JSON.stringify(res.body)).not.toContain('John Doe');
  });
});
