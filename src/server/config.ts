import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

export type StorageMode = 'postgres' | 'memory';

export interface AppConfig {
  nodeEnv: string;
  port: number;
  authSecret: string;
  tokenTtlSeconds: number;
  geminiApiKey: string;
  databaseUrl: string;
  storageMode: StorageMode;
  corsOrigin: string;
  maxAudioBytes: number;
  uploadBaseUrl: string;
}

const WEAK_SECRETS = new Set([
  'secret',
  'changeme',
  'default',
  'password',
  'auth_secret',
  'dev-secret',
  'development-secret',
  'test-secret',
  'medscribe-secret',
  '12345678901234567890123456789012',
]);

let cachedEphemeralSecret: string | null = null;

function getDefaultAuthSecret(): string {
  if (!cachedEphemeralSecret) {
    cachedEphemeralSecret = crypto.randomBytes(32).toString('hex');
  }
  return cachedEphemeralSecret;
}

export function isStrongAuthSecret(secret: string): boolean {
  const trimmed = secret.trim();
  if (trimmed.length < 32) {
    return false;
  }
  if (WEAK_SECRETS.has(trimmed.toLowerCase())) {
    return false;
  }
  // Reject trivial single-character or ultra-low-entropy placeholders
  const uniqueChars = new Set(trimmed);
  if (uniqueChars.size < 8) {
    return false;
  }
  return true;
}

export function isValidPostgresUrl(urlString: string): boolean {
  const trimmed = urlString.trim();
  if (!/^postgres(ql)?:\/\//i.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function validateProductionConfig(config: Pick<AppConfig, 'nodeEnv' | 'authSecret' | 'databaseUrl' | 'storageMode'>): void {
  if (config.nodeEnv.trim().toLowerCase() !== 'production') {
    return;
  }
  if (!isStrongAuthSecret(config.authSecret)) {
    throw new Error(
      'Production startup blocked: AUTH_SECRET must be explicitly set to a strong secret of at least 32 characters.'
    );
  }
  if (config.storageMode === 'memory') {
    throw new Error(
      'Production startup blocked: InMemoryClinicalRepository is not permitted in production.'
    );
  }
  if (!isValidPostgresUrl(config.databaseUrl)) {
    throw new Error(
      'Production startup blocked: DATABASE_URL must be configured with a valid postgres:// or postgresql:// connection string.'
    );
  }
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
  const nodeEnv = (overrides.nodeEnv ?? process.env.NODE_ENV ?? 'development').trim() || 'development';
  const isProduction = nodeEnv.toLowerCase() === 'production';

  const envAuthSecret = process.env.AUTH_SECRET?.trim() || '';
  const explicitAuthSecret = overrides.authSecret !== undefined ? overrides.authSecret.trim() : envAuthSecret;

  const databaseUrl = (overrides.databaseUrl ?? process.env.DATABASE_URL ?? '').trim();

  if (isProduction) {
    if (!explicitAuthSecret) {
      throw new Error(
        'Production startup blocked: AUTH_SECRET environment variable is required.'
      );
    }
    const candidateStorageMode: StorageMode = overrides.storageMode ?? 'postgres';
    const prodConfig: AppConfig = {
      nodeEnv,
      port: overrides.port ?? parsePort(process.env.PORT, 3000),
      authSecret: explicitAuthSecret,
      tokenTtlSeconds: overrides.tokenTtlSeconds ?? 8 * 60 * 60,
      geminiApiKey: overrides.geminiApiKey ?? process.env.GEMINI_API_KEY ?? '',
      databaseUrl,
      storageMode: candidateStorageMode,
      corsOrigin: overrides.corsOrigin ?? process.env.CORS_ORIGIN ?? '',
      maxAudioBytes: overrides.maxAudioBytes ?? 50 * 1024 * 1024,
      uploadBaseUrl:
        overrides.uploadBaseUrl ??
        process.env.UPLOAD_BASE_URL ??
        'https://storage.medscribe.local/uploads',
    };
    validateProductionConfig(prodConfig);
    return prodConfig;
  }

  const resolvedStorageMode: StorageMode =
    overrides.storageMode ?? (databaseUrl ? 'postgres' : 'memory');

  if (resolvedStorageMode === 'postgres' && !isValidPostgresUrl(databaseUrl)) {
    throw new Error(
      'Invalid configuration: storageMode="postgres" requires a valid postgres:// or postgresql:// DATABASE_URL.'
    );
  }

  return {
    nodeEnv,
    port: overrides.port ?? parsePort(process.env.PORT, 3000),
    authSecret: explicitAuthSecret || getDefaultAuthSecret(),
    tokenTtlSeconds: overrides.tokenTtlSeconds ?? 8 * 60 * 60,
    geminiApiKey: overrides.geminiApiKey ?? process.env.GEMINI_API_KEY ?? '',
    databaseUrl,
    storageMode: resolvedStorageMode,
    corsOrigin: overrides.corsOrigin ?? process.env.CORS_ORIGIN ?? '',
    maxAudioBytes: overrides.maxAudioBytes ?? 50 * 1024 * 1024,
    uploadBaseUrl:
      overrides.uploadBaseUrl ??
      process.env.UPLOAD_BASE_URL ??
      'https://storage.medscribe.local/uploads',
  };
}
