// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateMigrationsOffline } from '../db/migrate';

describe('Migrations, OpenAPI Contract, Model Registry & Render Deployment Config', () => {
  it('validates all SQL migrations, 18 reconciled tables, and immutability triggers offline', () => {
    const report = validateMigrationsOffline();
    expect(report.valid).toBe(true);
    expect(report.migrations.length).toBeGreaterThanOrEqual(3);
    expect(report.missingTables).toEqual([]);
    expect(report.missingTriggers).toEqual([]);
  });

  it('verifies contracts/openapi.yaml documents ClinicalFact, NoteVersion, standard error codes, and endpoints', () => {
    const openapi = fs.readFileSync(path.join(process.cwd(), 'contracts', 'openapi.yaml'), 'utf8');
    const requiredItems = [
      'ClinicalFact:',
      'NoteVersion:',
      'NOT_APPROVED',
      'STALE_VERSION',
      'QUOTE_MISMATCH',
      'UNAUTHORIZED',
      'FORBIDDEN',
      'VALIDATION_ERROR',
      'MODEL_UNAVAILABLE',
      '/api/health:',
      '/api/medscribe/generate:',
      '/api/v1/health:',
      '/api/v1/ready:',
      '/api/v1/auth/login:',
      '/api/v1/auth/logout:',
      '/api/v1/auth/me:',
      '/api/v1/clinics/{clinicId}/patients:',
      '/api/v1/clinics/{clinicId}/encounters:',
      '/api/v1/encounters/{encounterId}/transcribe:',
      '/api/v1/encounters/{encounterId}/generate-draft:',
      '/api/v1/encounters/{encounterId}/draft:',
      '/api/v1/encounters/{encounterId}/approve:',
      '/api/v1/encounters/{encounterId}/versions/{versionId}/fhir:',
      '/api/v1/clinics/{clinicId}/audit-logs:',
    ];
    for (const item of requiredItems) {
      expect(openapi).toContain(item);
    }

    const adapterCode = fs.readFileSync(
      path.join(process.cwd(), 'server', 'adapters', 'geminiSoapAdapter.ts'),
      'utf8'
    );
    expect(adapterCode).not.toContain('aistudio-build');
  });

  it('verifies models/registry.json flags Render free-tier transformer limits and DEC-05', () => {
    const raw = fs.readFileSync(path.join(process.cwd(), 'models', 'registry.json'), 'utf8');
    const reg = JSON.parse(raw);
    expect(reg.render_free_tier_ram_mb).toBe(512);
    expect(reg.render_free_tier_can_host_transformers).toBe(false);
    const lid = reg.models.find((m: { id: string }) => m.id === 'lid_xlsr_free');
    expect(lid.flag).toBe('ENABLE_LANG_ID=false');
  });

  it('verifies render.yaml exists and keeps secrets sync: false', () => {
    const renderYaml = fs.readFileSync(path.join(process.cwd(), 'render.yaml'), 'utf8');
    expect(renderYaml).toContain('healthCheckPath: /api/v1/health');
    expect(renderYaml).toContain('NODE_ENV');
    expect(renderYaml).toContain('sync: false');
  });
});
