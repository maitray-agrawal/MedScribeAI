import dotenv from 'dotenv';

dotenv.config({ quiet: true });

export interface ServerConfig {
  port: number;
  nodeEnv: string;
  appVersion: string;
  databaseUrl: string | undefined;
  databaseUrlDirect: string | undefined;
  authSecret: string;
  geminiApiKey: string;
  geminiModel: string;
  frontendOrigins: string[];
  inferenceBaseUrl: string | undefined;
  inferenceApiKey: string | undefined;
  soapProvider: 'gemini' | 'qwen' | 'auto';
  enableLangId: boolean;
  enableTranscriptPostprocessing: boolean;
  serveFrontend: boolean;
  jsonBodyLimit: string;
  audioJsonLimit: string;
  maxAudioBytes: number;
  rateLimitMax: number;
  rateLimitWindowMs: number;
  audioUploadBaseUrl: string;
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return value.trim().toLowerCase() === 'true';
}

export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const nodeEnv = env.NODE_ENV || 'development';
  const port = Number.parseInt(env.PORT || '3000', 10) || 3000;
  const origins = (env.FRONTEND_ORIGIN || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  const authSecret =
    env.AUTH_SECRET ||
    (nodeEnv === 'production'
      ? ''
      : 'medscribe-dev-only-secret-change-in-production');

  const soapProviderRaw = (env.SOAP_PROVIDER || 'auto').toLowerCase();
  const soapProvider: 'gemini' | 'qwen' | 'auto' =
    soapProviderRaw === 'gemini' || soapProviderRaw === 'qwen' ? soapProviderRaw : 'auto';

  return {
    port,
    nodeEnv,
    appVersion: env.APP_VERSION?.trim() || '1.0.0',
    databaseUrl: env.DATABASE_URL?.trim() || undefined,
    databaseUrlDirect: env.DATABASE_URL_DIRECT?.trim() || undefined,
    authSecret,
    geminiApiKey: env.GEMINI_API_KEY?.trim() || '',
    geminiModel: env.GEMINI_MODEL?.trim() || 'gemini-3.6-flash',
    frontendOrigins: origins,
    inferenceBaseUrl: env.INFERENCE_BASE_URL?.trim() || undefined,
    inferenceApiKey: env.INFERENCE_API_KEY?.trim() || undefined,
    soapProvider,
    // DEC-05: Language ID is optional, flag-guarded, non-blocking
    enableLangId: parseBool(env.ENABLE_LANG_ID, false),
    // Transcript postprocessing is disabled by default
    enableTranscriptPostprocessing: parseBool(env.ENABLE_TRANSCRIPT_POSTPROCESSING, false),
    serveFrontend: parseBool(env.SERVE_FRONTEND, true),
    jsonBodyLimit: env.JSON_BODY_LIMIT?.trim() || '1mb',
    audioJsonLimit: env.AUDIO_JSON_LIMIT?.trim() || '16mb',
    maxAudioBytes: Number.parseInt(env.MAX_AUDIO_BYTES || String(10 * 1024 * 1024), 10) || 10 * 1024 * 1024,
    rateLimitMax: Number.parseInt(env.RATE_LIMIT_MAX || '120', 10) || 120,
    rateLimitWindowMs: Number.parseInt(env.RATE_LIMIT_WINDOW_MS || '60000', 10) || 60000,
    audioUploadBaseUrl: env.AUDIO_UPLOAD_BASE_URL?.trim() || 'https://storage.medscribe.invalid/upload',
  };
}
