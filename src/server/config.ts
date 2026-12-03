import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

export interface AppConfig {
  nodeEnv: string;
  port: number;
  authSecret: string;
  tokenTtlSeconds: number;
  geminiApiKey: string;
  databaseUrl: string;
  corsOrigin: string;
  maxAudioBytes: number;
  uploadBaseUrl: string;
}

let cachedEphemeralSecret: string | null = null;

function getDefaultAuthSecret(): string {
  if (!cachedEphemeralSecret) {
    cachedEphemeralSecret = crypto.randomBytes(32).toString('hex');
  }
  return cachedEphemeralSecret;
}

export function parsePort(rawPort: string | undefined, fallback = 3000): number {
  if (!rawPort) return fallback;
  const parsed = Number.parseInt(rawPort, 10);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 65535) {
    return fallback;
  }
  return parsed;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const nodeEnv = overrides.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const envAuthSecret = process.env.AUTH_SECRET?.trim();

  if (!envAuthSecret && !overrides.authSecret && nodeEnv === 'production') {
    console.warn(
      'AUTH_SECRET is not configured in production; using an ephemeral per-process secret.'
    );
  }

  return {
    nodeEnv,
    port: overrides.port ?? parsePort(process.env.PORT, 3000),
    authSecret: overrides.authSecret ?? (envAuthSecret || getDefaultAuthSecret()),
    tokenTtlSeconds: overrides.tokenTtlSeconds ?? 8 * 60 * 60,
    geminiApiKey: overrides.geminiApiKey ?? process.env.GEMINI_API_KEY ?? '',
    databaseUrl: overrides.databaseUrl ?? process.env.DATABASE_URL ?? '',
    corsOrigin: overrides.corsOrigin ?? process.env.CORS_ORIGIN ?? '',
    maxAudioBytes: overrides.maxAudioBytes ?? 50 * 1024 * 1024,
    uploadBaseUrl:
      overrides.uploadBaseUrl ??
      process.env.UPLOAD_BASE_URL ??
      'https://storage.medscribe.local/uploads',
  };
}
