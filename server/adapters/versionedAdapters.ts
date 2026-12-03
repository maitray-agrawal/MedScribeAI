import { z, ZodType } from 'zod';
import { SOAPNotePayload, SOAPNoteSchema } from '../types/clinical';
import {
  ASRAdapter,
  FaithfulnessVerifierAdapter,
  PatientContextInput,
  SOAPGeneratorAdapter,
} from './types';

export type AdapterErrorCode = 'VALIDATION_ERROR' | 'TIMEOUT' | 'MODEL_UNAVAILABLE';

export class AdapterExecutionError extends Error {
  readonly code: AdapterErrorCode;
  readonly adapterName: string;
  readonly adapterVersion: string;

  constructor(
    code: AdapterErrorCode,
    message: string,
    adapterName: string,
    adapterVersion: string
  ) {
    super(message);
    this.code = code;
    this.adapterName = adapterName;
    this.adapterVersion = adapterVersion;
  }
}

export interface AdapterHealthStatus {
  adapterName: string;
  adapterVersion: string;
  modelId: string;
  status: 'healthy' | 'degraded' | 'unavailable';
  latencyMs: number;
  errorCode?: AdapterErrorCode;
}

export interface AdapterOutcome<T> {
  status: 'ok' | 'needs_review';
  adapterVersion: string;
  modelId: string;
  data: T | null;
  fallbackReason?: string;
  errorCode?: AdapterErrorCode;
  latencyMs: number;
}

export interface VersionedAdapterConfig<I, O> {
  adapterName: string;
  adapterVersion: string;
  modelId: string;
  timeoutMs: number;
  inputSchema: ZodType<I>;
  outputSchema: ZodType<O>;
  execute: (input: I) => Promise<O>;
  checkHealth?: () => Promise<boolean>;
}

export const ASRInputSchema = z.object({
  audioUrl: z.string().min(1).optional(),
  audioBase64: z.string().min(1).optional(),
  mimeType: z.string().min(1),
  languageHint: z.string().optional(),
}).refine((v) => Boolean(v.audioUrl || v.audioBase64), {
  message: 'audioUrl or audioBase64 is required',
});

export const ASROutputSchema = z.object({
  rawText: z.string().min(1),
  detectedLanguage: z.string().nullable().optional(),
  modelId: z.string().min(1),
  latencyMs: z.number().nonnegative(),
});

export const SOAPInputSchema = z.object({
  patientContext: z.record(z.string(), z.unknown()),
  transcriptText: z.string().min(1),
  extractedEntities: z.unknown().optional(),
});

export const SOAPOutputSchema = z.object({
  soapNote: SOAPNoteSchema,
  modelId: z.string().min(1),
  promptVersion: z.string().min(1),
  latencyMs: z.number().nonnegative(),
});

export const VerifierInputSchema = z.object({
  transcriptText: z.string().min(1),
  soapNote: SOAPNoteSchema,
});

export const VerifierOutputSchema = z.object({
  items: z.array(
    z.object({
      claimPath: z.string().min(1),
      claimText: z.string().min(1),
      section: z.enum(['S', 'O', 'A', 'P']),
      sourceQuote: z.string().nullable(),
      startOffset: z.number().int().nullable(),
      endOffset: z.number().int().nullable(),
      epistemicStatus: z.enum(['present', 'absent', 'uncertain']),
      temporality: z.enum(['current', 'past', 'planned', 'unknown']),
      status: z.enum(['supported', 'unknown', 'contradicted']),
      reason: z.string().optional(),
    })
  ),
  modelId: z.string().min(1),
  latencyMs: z.number().nonnegative(),
});

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  adapterName: string,
  adapterVersion: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(
            new AdapterExecutionError(
              'TIMEOUT',
              `Adapter ${adapterName}@${adapterVersion} timed out after ${timeoutMs}ms`,
              adapterName,
              adapterVersion
            )
          );
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Versioned adapter wrapper providing:
 * - Strict input/output Zod validation
 * - Deterministic timeout guard
 * - Structured errors
 * - Health check
 * - Safe fallback to `needs_review` with `data: null` (NEVER fabricated clinical content)
 */
export class VersionedModelAdapter<I, O> {
  readonly adapterName: string;
  readonly adapterVersion: string;
  readonly modelId: string;
  private readonly timeoutMs: number;
  private readonly inputSchema: ZodType<I>;
  private readonly outputSchema: ZodType<O>;
  private readonly executeFn: (input: I) => Promise<O>;
  private readonly checkHealthFn?: () => Promise<boolean>;

  constructor(cfg: VersionedAdapterConfig<I, O>) {
    this.adapterName = cfg.adapterName;
    this.adapterVersion = cfg.adapterVersion;
    this.modelId = cfg.modelId;
    this.timeoutMs = cfg.timeoutMs;
    this.inputSchema = cfg.inputSchema;
    this.outputSchema = cfg.outputSchema;
    this.executeFn = cfg.execute;
    this.checkHealthFn = cfg.checkHealth;
  }

  async invokeStrict(rawInput: I): Promise<O> {
    const parsedIn = this.inputSchema.safeParse(rawInput);
    if (!parsedIn.success) {
      throw new AdapterExecutionError(
        'VALIDATION_ERROR',
        `Invalid input for ${this.adapterName}@${this.adapterVersion}`,
        this.adapterName,
        this.adapterVersion
      );
    }

    let rawOutput: O;
    try {
      rawOutput = await withTimeout(
        this.executeFn(parsedIn.data),
        this.timeoutMs,
        this.adapterName,
        this.adapterVersion
      );
    } catch (err) {
      if (err instanceof AdapterExecutionError) throw err;
      throw new AdapterExecutionError(
        'MODEL_UNAVAILABLE',
        `Model execution failed in ${this.adapterName}@${this.adapterVersion}`,
        this.adapterName,
        this.adapterVersion
      );
    }

    const parsedOut = this.outputSchema.safeParse(rawOutput);
    if (!parsedOut.success) {
      throw new AdapterExecutionError(
        'VALIDATION_ERROR',
        `Invalid output schema from ${this.adapterName}@${this.adapterVersion}`,
        this.adapterName,
        this.adapterVersion
      );
    }

    return parsedOut.data;
  }

  /**
   * Executes adapter and falls back to `needs_review` with `data: null` on failure/timeout.
   * Never fabricates clinical content.
   */
  async invokeWithNeedsReviewFallback(rawInput: I): Promise<AdapterOutcome<O>> {
    const t0 = Date.now();
    try {
      const data = await this.invokeStrict(rawInput);
      return {
        status: 'ok',
        adapterVersion: this.adapterVersion,
        modelId: this.modelId,
        data,
        latencyMs: Date.now() - t0,
      };
    } catch (err) {
      const adapterErr =
        err instanceof AdapterExecutionError
          ? err
          : new AdapterExecutionError(
              'MODEL_UNAVAILABLE',
              'Adapter execution failed',
              this.adapterName,
              this.adapterVersion
            );
      return {
        status: 'needs_review',
        adapterVersion: this.adapterVersion,
        modelId: this.modelId,
        data: null,
        fallbackReason: adapterErr.message,
        errorCode: adapterErr.code,
        latencyMs: Date.now() - t0,
      };
    }
  }

  async healthCheck(): Promise<AdapterHealthStatus> {
    const t0 = Date.now();
    try {
      const healthy = this.checkHealthFn ? await this.checkHealthFn() : true;
      return {
        adapterName: this.adapterName,
        adapterVersion: this.adapterVersion,
        modelId: this.modelId,
        status: healthy ? 'healthy' : 'unavailable',
        latencyMs: Date.now() - t0,
        errorCode: healthy ? undefined : 'MODEL_UNAVAILABLE',
      };
    } catch {
      return {
        adapterName: this.adapterName,
        adapterVersion: this.adapterVersion,
        modelId: this.modelId,
        status: 'unavailable',
        latencyMs: Date.now() - t0,
        errorCode: 'MODEL_UNAVAILABLE',
      };
    }
  }
}

export function wrapVersionedASRAdapter(
  adapter: ASRAdapter,
  options: { adapterVersion?: string; modelId?: string; timeoutMs?: number; checkHealth?: () => Promise<boolean> } = {}
) {
  return new VersionedModelAdapter({
    adapterName: 'ASRAdapter',
    adapterVersion: options.adapterVersion || 'asr-adapter/1.0.0',
    modelId: options.modelId || 'unverified-asr',
    timeoutMs: options.timeoutMs ?? 15000,
    inputSchema: ASRInputSchema,
    outputSchema: ASROutputSchema,
    execute: (input) =>
      adapter.transcribe({
        audioUrl: input.audioUrl,
        audioBase64: input.audioBase64,
        mimeType: input.mimeType,
        languageHint: input.languageHint,
      }),
    checkHealth: options.checkHealth,
  });
}

export function wrapVersionedSOAPAdapter(
  adapter: SOAPGeneratorAdapter,
  options: { adapterVersion?: string; modelId?: string; timeoutMs?: number; checkHealth?: () => Promise<boolean> } = {}
) {
  return new VersionedModelAdapter({
    adapterName: 'SOAPGeneratorAdapter',
    adapterVersion: options.adapterVersion || 'soap-adapter/1.0.0',
    modelId: options.modelId || 'gemini-3.6-flash',
    timeoutMs: options.timeoutMs ?? 20000,
    inputSchema: SOAPInputSchema,
    outputSchema: SOAPOutputSchema,
    execute: (input) =>
      adapter.generateDraft({
        patientContext: input.patientContext as PatientContextInput,
        transcriptText: input.transcriptText,
      }),
    checkHealth: options.checkHealth,
  });
}

export function wrapVersionedVerifierAdapter(
  adapter: FaithfulnessVerifierAdapter,
  options: { adapterVersion?: string; modelId?: string; timeoutMs?: number; checkHealth?: () => Promise<boolean> } = {}
) {
  return new VersionedModelAdapter({
    adapterName: 'FaithfulnessVerifierAdapter',
    adapterVersion: options.adapterVersion || 'verifier-adapter/1.0.0',
    modelId: options.modelId || 'deterministic-quote-gate',
    timeoutMs: options.timeoutMs ?? 10000,
    inputSchema: VerifierInputSchema,
    outputSchema: VerifierOutputSchema,
    execute: (input) =>
      adapter.verify({
        transcriptText: input.transcriptText,
        soapNote: input.soapNote as SOAPNotePayload,
      }),
    checkHealth: options.checkHealth,
  });
}
