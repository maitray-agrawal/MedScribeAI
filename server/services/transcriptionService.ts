import { randomUUID } from 'node:crypto';
import {
  ASRAdapter,
  LanguageIdAdapter,
  PostprocessorAdapter,
} from '../adapters/types';
import { ServerConfig } from '../config/env';
import { ClinicalStore } from '../db/store';
import { HttpError } from '../middleware/security';
import { SessionClaims } from '../types/auth';
import { TranscriptRecord } from '../types/clinical';
import { AuditService } from './auditService';
import { assertAudioBase64WithinLimit } from '../utils/audio';

export class TranscriptionService {
  constructor(
    private readonly config: ServerConfig,
    private readonly store: ClinicalStore,
    private readonly asrAdapter: ASRAdapter,
    private readonly langIdAdapter: LanguageIdAdapter,
    private readonly postprocessorAdapter: PostprocessorAdapter,
    private readonly audit: AuditService
  ) {}

  async issueUploadUrl(
    encounterId: string,
    input: { mimeType: string; sizeBytes: number; sha256?: string },
    actor: SessionClaims,
    clientIp?: string
  ) {
    const encounter = await this.store.getEncounter(encounterId);
    if (!encounter) throw new HttpError(404, 'Encounter not found', 'NOT_FOUND');
    if (actor.role !== 'super_admin' && encounter.clinicId !== actor.clinicId) {
      throw new HttpError(403, 'Cross-clinic access forbidden', 'TENANT_FORBIDDEN');
    }
    if (input.sizeBytes > this.config.maxAudioBytes) {
      const maxMb = Math.round((this.config.maxAudioBytes / (1024 * 1024)) * 10) / 10;
      throw new HttpError(413, `Audio file size exceeds the maximum ${maxMb} MB limit.`, 'PAYLOAD_TOO_LARGE');
    }

    const storageKey = `clinics/${encounter.clinicId}/encounters/${encounter.id}/${randomUUID()}`;
    const asset = await this.store.createAudioAsset({
      encounterId: encounter.id,
      storageKey,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      sha256: input.sha256 ?? null,
    });

    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const uploadUrl = `${this.config.audioUploadBaseUrl.replace(/\/$/, '')}/${storageKey}?asset=${asset.id}&expires=${encodeURIComponent(expiresAt)}`;

    await this.audit.log({
      clinicId: encounter.clinicId,
      actorUserId: actor.sub,
      actorRole: actor.role,
      action: 'audio.upload_url_issued',
      resourceType: 'audio_asset',
      resourceId: asset.id,
      metadata: { mimeType: input.mimeType, sizeBytes: input.sizeBytes },
      clientIp,
    });

    return {
      audioAssetId: asset.id,
      storageKey: asset.storageKey,
      uploadUrl,
      expiresAt,
    };
  }

  async createTranscript(
    encounterId: string,
    input: {
      manualText?: string;
      audioAssetId?: string;
      audioBase64?: string;
      audioMimeType?: string;
      languageHint?: string;
    },
    actor: SessionClaims,
    clientIp?: string
  ): Promise<TranscriptRecord> {
    const encounter = await this.store.getEncounter(encounterId);
    if (!encounter) throw new HttpError(404, 'Encounter not found', 'NOT_FOUND');
    if (actor.role !== 'super_admin' && encounter.clinicId !== actor.clinicId) {
      throw new HttpError(403, 'Cross-clinic access forbidden', 'TENANT_FORBIDDEN');
    }

    let rawText = '';
    let sourceType: 'manual' | 'asr' = 'manual';
    let languageCode: string | null = input.languageHint ?? null;
    let audioAssetId: string | null = input.audioAssetId ?? null;

    if (input.manualText && input.manualText.trim()) {
      // Manual transcript bypasses ASR completely
      rawText = input.manualText.trim();
      sourceType = 'manual';
    } else {
      if (input.audioBase64) {
        assertAudioBase64WithinLimit(input.audioBase64, this.config.maxAudioBytes);
      }
      sourceType = 'asr';
      let mimeType = input.audioMimeType || 'audio/webm';
      let audioUrl: string | undefined;
      if (audioAssetId) {
        const asset = await this.store.getAudioAsset(audioAssetId);
        if (!asset || asset.encounterId !== encounter.id) {
          throw new HttpError(404, 'Audio asset not found for encounter', 'AUDIO_ASSET_NOT_FOUND');
        }
        mimeType = asset.mimeType;
        audioUrl = asset.storageKey;
      }

      const asrResult = await this.asrAdapter.transcribe({
        audioBase64: input.audioBase64,
        audioUrl,
        mimeType,
        languageHint: input.languageHint,
      });
      rawText = asrResult.rawText;
      languageCode = asrResult.detectedLanguage ?? languageCode;

      await this.store.recordModelRun({
        encounterId: encounter.id,
        stage: 'asr',
        adapterName: 'ASRAdapter',
        modelId: asrResult.modelId,
        checkpointVersion: null,
        promptVersion: null,
        latencyMs: asrResult.latencyMs,
        status: 'ok',
      });
    }

    // DEC-05: Language ID is optional, flag-guarded, strictly non-blocking
    if (this.config.enableLangId) {
      try {
        const langRes = await this.langIdAdapter.detect({ text: rawText, audioBase64: input.audioBase64 });
        if (!languageCode && langRes.languageCode) {
          languageCode = langRes.languageCode;
        }
        await this.store.recordModelRun({
          encounterId: encounter.id,
          stage: 'langid',
          adapterName: 'LanguageIdAdapter',
          modelId: langRes.modelId,
          checkpointVersion: null,
          promptVersion: null,
          latencyMs: langRes.latencyMs,
          status: 'ok',
        });
      } catch {
        await this.store.recordModelRun({
          encounterId: encounter.id,
          stage: 'langid',
          adapterName: 'LanguageIdAdapter',
          modelId: 'non-blocking-skipped',
          checkpointVersion: null,
          promptVersion: null,
          latencyMs: 0,
          status: 'skipped',
        });
      }
    }

    // Transcript postprocessing is disabled by default
    let postprocessedText: string | null = null;
    if (this.config.enableTranscriptPostprocessing) {
      const ppRes = await this.postprocessorAdapter.postprocess({ rawText, languageCode });
      postprocessedText = ppRes.postprocessedText;
      await this.store.recordModelRun({
        encounterId: encounter.id,
        stage: 'postprocess',
        adapterName: 'PostprocessorAdapter',
        modelId: ppRes.modelId,
        checkpointVersion: null,
        promptVersion: null,
        latencyMs: ppRes.latencyMs,
        status: 'ok',
      });
    }

    const transcript = await this.store.createTranscript({
      encounterId: encounter.id,
      audioAssetId,
      sourceType,
      languageCode,
      rawText,
      postprocessedText,
    });

    await this.audit.log({
      clinicId: encounter.clinicId,
      actorUserId: actor.sub,
      actorRole: actor.role,
      action: 'transcript.create',
      resourceType: 'transcript',
      resourceId: transcript.id,
      metadata: {
        encounterId: encounter.id,
        sourceType: transcript.sourceType,
        versionNumber: transcript.versionNumber,
      },
      clientIp,
    });

    return transcript;
  }
}
