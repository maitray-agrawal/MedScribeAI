// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  AdapterExecutionError,
  wrapVersionedASRAdapter,
  wrapVersionedSOAPAdapter,
  wrapVersionedVerifierAdapter,
} from '../adapters/versionedAdapters';
import { buildSampleSoapNote } from './testHelpers';

describe('Ticket B4 Step 2: Versioned Adapters, Validation, Timeouts, Health & needs_review Fallback', () => {
  it('validates Part C ASR, SOAP, and Faithfulness Verifier adapters on valid synthetic inputs', async () => {
    const asr = wrapVersionedASRAdapter(
      {
        transcribe: async () => ({
          rawText: 'Patient reports mild fever for 2 days.',
          detectedLanguage: 'en',
          modelId: 'faster-whisper-small',
          latencyMs: 12,
        }),
      },
      { adapterVersion: 'asr-adapter/1.0.0', modelId: 'faster-whisper-small' }
    );

    const asrHealth = await asr.healthCheck();
    expect(asrHealth.status).toBe('healthy');
    expect(asrHealth.adapterVersion).toBe('asr-adapter/1.0.0');

    const asrRes = await asr.invokeWithNeedsReviewFallback({
      audioUrl: 'clinics/c1/encounters/e1/audio.wav',
      mimeType: 'audio/wav',
    });
    expect(asrRes.status).toBe('ok');
    expect(asrRes.data?.rawText).toContain('mild fever');

    const soap = wrapVersionedSOAPAdapter(
      {
        generateDraft: async () => ({
          soapNote: buildSampleSoapNote(),
          modelId: 'gemini-3.6-flash',
          promptVersion: 'v1',
          latencyMs: 15,
        }),
      },
      { adapterVersion: 'soap-adapter/1.0.0', modelId: 'gemini-3.6-flash' }
    );

    const soapRes = await soap.invokeWithNeedsReviewFallback({
      patientContext: { name: 'Synthetic', age: 30 },
      transcriptText: 'Patient reports mild fever for 2 days.',
    });
    expect(soapRes.status).toBe('ok');
    expect(soapRes.data?.soapNote.subjective.chief_complaint).toBeTruthy();

    const verifier = wrapVersionedVerifierAdapter(
      {
        verify: async () => ({
          items: [
            {
              claimPath: 'subjective.chief_complaint',
              claimText: 'Fever for 2 days',
              section: 'S',
              sourceQuote: 'mild fever for 2 days',
              startOffset: 16,
              endOffset: 37,
              epistemicStatus: 'present',
              temporality: 'current',
              status: 'supported',
            },
          ],
          modelId: 'deterministic-quote-gate',
          latencyMs: 2,
        }),
      },
      { adapterVersion: 'verifier-adapter/1.0.0', modelId: 'deterministic-quote-gate' }
    );

    const verRes = await verifier.invokeWithNeedsReviewFallback({
      transcriptText: 'Patient reports mild fever for 2 days.',
      soapNote: buildSampleSoapNote(),
    });
    expect(verRes.status).toBe('ok');
    expect(verRes.data?.items[0].status).toBe('supported');
  });

  it('rejects invalid input/output schemas and falls back to needs_review without fabricating content', async () => {
    const soapInvalidOut = wrapVersionedSOAPAdapter({
      generateDraft: async () =>
        ({
          soapNote: { broken: true },
          modelId: 'broken-model',
          promptVersion: 'v1',
          latencyMs: 1,
        }) as never,
    });

    // Invalid input (empty transcript)
    const badIn = await soapInvalidOut.invokeWithNeedsReviewFallback({
      patientContext: {},
      transcriptText: '',
    });
    expect(badIn.status).toBe('needs_review');
    expect(badIn.errorCode).toBe('VALIDATION_ERROR');
    expect(badIn.data).toBeNull();

    // Invalid model output schema
    const badOut = await soapInvalidOut.invokeWithNeedsReviewFallback({
      patientContext: { name: 'Synthetic' },
      transcriptText: 'Patient has cough.',
    });
    expect(badOut.status).toBe('needs_review');
    expect(badOut.errorCode).toBe('VALIDATION_ERROR');
    expect(badOut.data).toBeNull();
  });

  it('enforces timeout, reports degraded/unavailable health, and falls back to needs_review cleanly', async () => {
    const slowSoap = wrapVersionedSOAPAdapter(
      {
        generateDraft: async () =>
          new Promise((resolve) =>
            setTimeout(
              () =>
                resolve({
                  soapNote: buildSampleSoapNote(),
                  modelId: 'slow-qwen',
                  promptVersion: 'v1',
                  latencyMs: 200,
                }),
              150
            )
          ),
      },
      {
        adapterVersion: 'soap-adapter/1.0.0',
        modelId: 'slow-qwen',
        timeoutMs: 25,
        checkHealth: async () => false,
      }
    );

    const health = await slowSoap.healthCheck();
    expect(health.status).toBe('unavailable');
    expect(health.errorCode).toBe('MODEL_UNAVAILABLE');

    await expect(
      slowSoap.invokeStrict({
        patientContext: { name: 'Synthetic' },
        transcriptText: 'Cough for 2 days.',
      })
    ).rejects.toBeInstanceOf(AdapterExecutionError);

    const fallback = await slowSoap.invokeWithNeedsReviewFallback({
      patientContext: { name: 'Synthetic' },
      transcriptText: 'Cough for 2 days.',
    });
    expect(fallback.status).toBe('needs_review');
    expect(fallback.errorCode).toBe('TIMEOUT');
    expect(fallback.data).toBeNull();
  });
});
