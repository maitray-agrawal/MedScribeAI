// @vitest-environment node
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { parseAndValidateSoapJson } from '../adapters/geminiSoapAdapter';
import { createApp } from '../app';
import { buildSampleSoapNote, createTestHarness } from './testHelpers';

describe('Health, Legacy Compatibility & Hardening Controls', () => {
  it('GET /api/health preserves legacy fields and includes version', async () => {
    const { app } = createTestHarness();
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: 'ok',
      app: 'MedScribe Lite',
      version: '1.0.0',
    });
  });

  it('GET /api/v1/health and /api/v1/ready return readiness telemetry without secrets', async () => {
    const { app } = createTestHarness();
    const h = await request(app).get('/api/v1/health');
    expect(h.status).toBe(200);
    expect(h.body.status).toBe('ok');
    expect(h.body.service).toBe('medscribe-api');
    expect(h.body.version).toBe('1.0.0');

    const r = await request(app).get('/api/v1/ready');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      status: 'ready',
      database: 'memory',
      inference: 'local_fallback',
    });
  });

  it('POST /api/medscribe/generate preserves SOAPNote response shape and returns VALIDATION_ERROR on missing inputs', async () => {
    const { app } = createTestHarness();

    const bad = await request(app).post('/api/medscribe/generate').send({ patientInfo: { name: 'A' } });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('Either consultation transcript text or audio input is required.');
    expect(bad.body.code).toBe('VALIDATION_ERROR');

    const ok = await request(app)
      .post('/api/medscribe/generate')
      .send({
        patientInfo: { name: 'Jane', age: 34, sex: 'Female' },
        transcript: 'Patient reports fever for 3 days.',
      });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual(buildSampleSoapNote());
  });

  it('enforces CORS allowlist from FRONTEND_ORIGIN', async () => {
    const { app } = createTestHarness({
      config: { frontendOrigins: ['https://app.medscribe.example'] },
    });

    const allowed = await request(app)
      .get('/api/health')
      .set('Origin', 'https://app.medscribe.example');
    expect(allowed.status).toBe(200);
    expect(allowed.headers['access-control-allow-origin']).toBe('https://app.medscribe.example');

    const blocked = await request(app)
      .get('/api/health')
      .set('Origin', 'https://evil.example.com');
    expect(blocked.status).toBe(403);
    expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
    expect(blocked.body.code).toBe('FORBIDDEN');
  });

  it('enforces lowered JSON body size limit and stricter audio upload limit', async () => {
    const { app } = createTestHarness({
      config: {
        jsonBodyLimit: '1kb',
        audioJsonLimit: '4kb',
        maxAudioBytes: 1024,
      },
    });

    const oversizedGeneral = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'a@b.com', password: 'x'.repeat(2048) });
    expect(oversizedGeneral.status).toBe(413);
    expect(oversizedGeneral.body.code).toBe('PAYLOAD_TOO_LARGE');

    const oversizedAudioJson = await request(app)
      .post('/api/medscribe/generate')
      .send({ transcript: 'a'.repeat(5000) });
    expect(oversizedAudioJson.status).toBe(413);
    expect(oversizedAudioJson.body.code).toBe('PAYLOAD_TOO_LARGE');

    const oversizedAudioBytes = await request(app)
      .post('/api/medscribe/generate')
      .send({ audioBase64: Buffer.alloc(1500, 1).toString('base64') });
    expect(oversizedAudioBytes.status).toBe(413);
    expect(oversizedAudioBytes.body.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('validates Gemini JSON with Zod and returns structured error on malformed model output without crashing', async () => {
    expect(() => parseAndValidateSoapJson('not valid json {')).toThrow();
    expect(() => parseAndValidateSoapJson('{"subjective":{}}')).toThrow();

    const malformedAdapter = {
      isConfigured: () => true,
      generateDraft: async () => {
        return {
          soapNote: parseAndValidateSoapJson('{"broken": true}'),
          modelId: 'gemini-3.6-flash',
          promptVersion: 'v1',
          latencyMs: 5,
        };
      },
    };
    const { app } = createApp({ geminiAdapter: malformedAdapter as never });
    const res = await request(app)
      .post('/api/medscribe/generate')
      .send({ transcript: 'Patient reports cough for 2 days.' });

    expect(res.status).toBe(502);
    expect(res.body.code).toBe('MODEL_UNAVAILABLE');
    expect(res.body.error).toBe('AI model output failed clinical schema validation.');
    expect(res.body.details).toBeUndefined();
    expect(res.body.requestId).toBeTruthy();
  });

  it('sanitizes 500 errors and emits structured logs without request bodies, transcripts, audio, or secrets', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const failingAdapter = {
        isConfigured: () => true,
        generateDraft: async () => {
          throw new Error('upstream sk-secret-key-leak failure with PHI transcript');
        },
      };
      const { app } = createApp({ geminiAdapter: failingAdapter as never });
      const res = await request(app)
        .post('/api/medscribe/generate')
        .send({ transcript: 'Patient John Doe secret clinical transcript PHI' });

      expect(res.status).toBe(502);
      expect(res.body.code).toBe('MODEL_UNAVAILABLE');
      expect(res.body.details).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain('sk-secret-key-leak');
      expect(JSON.stringify(res.body)).not.toContain('John Doe');

      const allLogged = [
        ...infoSpy.mock.calls.flat().map(String),
        ...errSpy.mock.calls.flat().map(String),
      ].join('\n');
      expect(allLogged).toContain('http_request');
      expect(allLogged).not.toContain('John Doe');
      expect(allLogged).not.toContain('sk-secret-key-leak');
      expect(allLogged).not.toContain('secret clinical transcript');
    } finally {
      infoSpy.mockRestore();
      errSpy.mockRestore();
    }
  });
});
