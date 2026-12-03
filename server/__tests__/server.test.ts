// @vitest-environment node
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import { parseAndValidateSoapJson } from '../services/geminiSoapService';
import { sanitizeLogFields } from '../utils/logger';
import { buildSampleSoapNote } from './testHelpers';

describe('Ticket B1 Step 2: Modular Express Server Hardening (server/__tests__/server.test.ts)', () => {
  it('GET /api/health returns 200 with status, app, and version', async () => {
    const { app } = createApp();
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.app).toBe('MedScribe Lite');
    expect(res.body.version).toBeTruthy();
  });

  it('returns 400 VALIDATION_ERROR when both transcript and audioBase64 are missing', async () => {
    const { app } = createApp();
    const res = await request(app)
      .post('/api/medscribe/generate')
      .send({ patientInfo: { name: 'Synthetic Patient', age: 30 } });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(res.body.error).toBe('Either consultation transcript text or audio input is required.');
  });

  it('enforces CORS allowlist from FRONTEND_ORIGIN', async () => {
    const { app } = createApp({
      config: { frontendOrigins: ['https://medscribe-ai.vercel.app'] },
    });

    const allowed = await request(app)
      .get('/api/health')
      .set('Origin', 'https://medscribe-ai.vercel.app');
    expect(allowed.status).toBe(200);
    expect(allowed.headers['access-control-allow-origin']).toBe(
      'https://medscribe-ai.vercel.app'
    );

    const rejected = await request(app)
      .get('/api/health')
      .set('Origin', 'https://untrusted.example.com');
    expect(rejected.status).toBe(403);
    expect(rejected.headers['access-control-allow-origin']).toBeUndefined();
    expect(rejected.body.code).toBe('FORBIDDEN');
  });

  it('rejects oversized payload with 413 PAYLOAD_TOO_LARGE', async () => {
    const { app } = createApp({
      config: { jsonBodyLimit: '1kb', audioJsonLimit: '2kb', maxAudioBytes: 512 },
    });

    const tooLargeBody = await request(app)
      .post('/api/medscribe/generate')
      .send({ transcript: 'a'.repeat(3000) });
    expect(tooLargeBody.status).toBe(413);
    expect(tooLargeBody.body.code).toBe('PAYLOAD_TOO_LARGE');

    const tooLargeAudio = await request(app)
      .post('/api/medscribe/generate')
      .send({ audioBase64: Buffer.alloc(1024, 1).toString('base64') });
    expect(tooLargeAudio.status).toBe(413);
    expect(tooLargeAudio.body.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('handles malformed Gemini JSON cleanly without crashing or leaking err.message', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});

    try {
      const malformedModel = {
        isConfigured: () => true,
        generateDraft: async () => ({
          soapNote: parseAndValidateSoapJson('{not valid json'),
          modelId: 'gemini-3.6-flash',
          promptVersion: 'v1',
          latencyMs: 5,
        }),
      };

      const { app } = createApp({ geminiAdapter: malformedModel as never });
      const res = await request(app)
        .post('/api/medscribe/generate')
        .send({ transcript: 'Synthetic patient sensitive transcript text.' });

      expect(res.status).toBe(502);
      expect(res.body.code).toBe('MODEL_UNAVAILABLE');
      expect(res.body.details).toBeUndefined();
      expect(res.body.requestId).toBeTruthy();

      const logged = [
        ...errSpy.mock.calls.flat().map(String),
        ...infoSpy.mock.calls.flat().map(String),
      ].join('\n');
      expect(logged).not.toContain('Synthetic patient sensitive transcript text');

      // Sanitizer strips transcript/audio/secret keys
      const sanitized = sanitizeLogFields({
        transcript: 'PHI',
        audioBase64: 'AAA',
        GEMINI_API_KEY: 'secret',
        statusCode: 200,
      });
      expect(sanitized.transcript).toBe('[REDACTED]');
      expect(sanitized.audioBase64).toBe('[REDACTED]');
      expect(sanitized.GEMINI_API_KEY).toBe('[REDACTED]');
      expect(sanitized.statusCode).toBe(200);
    } finally {
      errSpy.mockRestore();
      infoSpy.mockRestore();
    }
  });

  it('preserves POST /api/medscribe/generate valid response shape', async () => {
    const sample = buildSampleSoapNote();
    const { app } = createApp({
      geminiAdapter: {
        isConfigured: () => true,
        generateDraft: async () => ({
          soapNote: sample,
          modelId: 'gemini-3.6-flash',
          promptVersion: 'v1',
          latencyMs: 8,
        }),
      } as never,
    });
    const res = await request(app)
      .post('/api/medscribe/generate')
      .send({ transcript: 'Fever for 3 days.' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(sample);
  });
});
