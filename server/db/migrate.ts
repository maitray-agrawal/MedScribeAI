import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { Pool } from 'pg';

dotenv.config({ quiet: true });

export interface MigrationFile {
  version: string;
  filename: string;
  sql: string;
  checksum: string;
}

const REQUIRED_TABLES = [
  'schema_migrations',
  'organizations',
  'clinics',
  'users',
  'clinic_memberships',
  'patients',
  'encounters',
  'consents',
  'audio_assets',
  'transcript_versions',
  'clinical_facts',
  'evidence_spans',
  'soap_note_versions',
  'note_approvals',
  'safety_alerts',
  'billing_suggestions',
  'model_runs',
  'audit_events',
  'model_registry',
];

const REQUIRED_TRIGGERS = [
  'trg_soap_note_versions_immutable',
  'trg_audit_logs_append_only',
  'trg_transcripts_immutable',
  'trg_note_approvals_immutable',
  'trg_audit_events_append_only',
  'trg_transcript_versions_immutable',
];

export function loadMigrations(migrationsDir = path.join(process.cwd(), 'migrations')): MigrationFile[] {
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Migrations directory not found: ${migrationsDir}`);
  }
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  return files.map((filename) => {
    const sql = fs.readFileSync(path.join(migrationsDir, filename), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex');
    const version = filename.replace(/\.sql$/, '');
    return { version, filename, sql, checksum };
  });
}

export function validateMigrationsOffline(migrationsDir?: string): {
  valid: boolean;
  migrations: Array<{ version: string; checksum: string; bytes: number }>;
  missingTables: string[];
  missingTriggers: string[];
} {
  const migrations = loadMigrations(migrationsDir);
  if (migrations.length === 0) {
    throw new Error('No SQL migration files found');
  }

  const combinedSql = migrations.map((m) => m.sql).join('\n');
  const missingTables = REQUIRED_TABLES.filter(
    (tbl) => !new RegExp(`CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+${tbl}\\b`, 'i').test(combinedSql)
  );
  const missingTriggers = REQUIRED_TRIGGERS.filter(
    (trg) => !new RegExp(`CREATE\\s+TRIGGER\\s+${trg}\\b`, 'i').test(combinedSql)
  );

  return {
    valid: missingTables.length === 0 && missingTriggers.length === 0,
    migrations: migrations.map((m) => ({
      version: m.version,
      checksum: m.checksum,
      bytes: Buffer.byteLength(m.sql, 'utf8'),
    })),
    missingTables,
    missingTriggers,
  };
}

export async function runPostgresMigrations(
  databaseUrl: string,
  migrationsDir?: string
): Promise<{ applied: string[]; skipped: string[] }> {
  const migrations = loadMigrations(migrationsDir);
  const pool = new Pool({
    connectionString: databaseUrl,
    ssl:
      databaseUrl.includes('localhost') || databaseUrl.includes('127.0.0.1')
        ? false
        : { rejectUnauthorized: true },
  });

  const applied: string[] = [];
  const skipped: string[] = [];

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        checksum TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const existingRes = await pool.query('SELECT version, checksum FROM schema_migrations');
    const existingMap = new Map<string, string>(
      existingRes.rows.map((r) => [String(r.version), String(r.checksum)])
    );

    for (const mig of migrations) {
      const priorChecksum = existingMap.get(mig.version);
      if (priorChecksum) {
        if (priorChecksum !== mig.checksum) {
          throw new Error(
            `Checksum mismatch for already-applied migration ${mig.version}`
          );
        }
        skipped.push(mig.version);
        continue;
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(mig.sql);
        await client.query(
          'INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)',
          [mig.version, mig.checksum]
        );
        await client.query('COMMIT');
        applied.push(mig.version);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }

    return { applied, skipped };
  } finally {
    await pool.end();
  }
}

async function main() {
  const checkOnly = process.argv.includes('--check');
  const report = validateMigrationsOffline();
  if (!report.valid) {
    console.error('Migration validation failed:', {
      missingTables: report.missingTables,
      missingTriggers: report.missingTriggers,
    });
    process.exit(1);
  }

  console.log(
    `Offline SQL migration check passed (${report.migrations.length} files: ${report.migrations
      .map((m) => `${m.version}[${m.checksum.slice(0, 8)}]`)
      .join(', ')}).`
  );

  if (checkOnly) return;

  // Ticket B3: Use direct DATABASE_URL_DIRECT for migrations (fallback to DATABASE_URL if unset)
  const databaseUrl =
    process.env.DATABASE_URL_DIRECT?.trim() || process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error('DATABASE_URL_DIRECT / DATABASE_URL is not set; skipping live database migration.');
    process.exit(1);
  }

  const res = await runPostgresMigrations(databaseUrl);
  console.log('Database migrations complete:', res);
}

const isDirectRun =
  typeof require !== 'undefined'
    ? require.main === module
    : import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}`;

if (isDirectRun || process.argv[1]?.endsWith('migrate.ts')) {
  main().catch((err) => {
    console.error('Migration CLI error:', err instanceof Error ? err.message : 'unknown error');
    process.exit(1);
  });
}
