import { ClinicalIEAdapter, ConceptNormalizerAdapter } from '../adapters/types';
import { ClinicalStore } from '../db/store';
import { ClinicalEntity, ConceptCandidate } from '../types/clinical';

export class ExtractionService {
  constructor(
    private readonly store: ClinicalStore,
    private readonly ieAdapter: ClinicalIEAdapter,
    private readonly normalizerAdapter: ConceptNormalizerAdapter
  ) {}

  async extractAndNormalize(input: {
    encounterId: string;
    transcriptText: string;
    languageCode?: string | null;
  }): Promise<{ entities: ClinicalEntity[]; candidates: ConceptCandidate[] }> {
    const ieRes = await this.ieAdapter.extract({
      transcriptText: input.transcriptText,
      languageCode: input.languageCode,
    });
    await this.store.recordModelRun({
      encounterId: input.encounterId,
      stage: 'ie',
      adapterName: 'ClinicalIEAdapter',
      modelId: ieRes.modelId,
      checkpointVersion: null,
      promptVersion: null,
      latencyMs: ieRes.latencyMs,
      status: 'ok',
    });

    const normRes = await this.normalizerAdapter.normalize({ entities: ieRes.entities });
    await this.store.recordModelRun({
      encounterId: input.encounterId,
      stage: 'normalize',
      adapterName: 'ConceptNormalizerAdapter',
      modelId: normRes.modelId,
      checkpointVersion: null,
      promptVersion: null,
      latencyMs: normRes.latencyMs,
      status: 'ok',
    });

    return {
      entities: ieRes.entities,
      candidates: normRes.candidates.map((c) => ({ ...c, isCandidateOnly: true as const })),
    };
  }
}
