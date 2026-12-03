import { ServerConfig } from '../config/env';
import { MemoryClinicalStore } from './memoryStore';
import { PgClinicalStore } from './pgStore';
import { ClinicalStore } from './store';

export function createStore(config: ServerConfig): ClinicalStore {
  if (config.databaseUrl) {
    return new PgClinicalStore(config.databaseUrl);
  }
  return new MemoryClinicalStore(true);
}
