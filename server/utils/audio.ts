import { HttpError } from '../middleware/errorHandler';

export const DEFAULT_MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB binary

/**
 * Computes decoded byte length of a raw or data-URI base64 string.
 */
export function estimateDecodedBase64Bytes(rawInput: string): number {
  const commaIdx = rawInput.indexOf(',');
  const payload = commaIdx !== -1 && rawInput.slice(0, commaIdx).includes('base64')
    ? rawInput.slice(commaIdx + 1)
    : rawInput;
  const cleaned = payload.replace(/\s+/g, '');
  if (!cleaned) return 0;
  let padding = 0;
  if (cleaned.endsWith('==')) padding = 2;
  else if (cleaned.endsWith('=')) padding = 1;
  return Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding);
}

/**
 * Fails closed with HTTP 413 PAYLOAD_TOO_LARGE if decoded audio exceeds limit.
 */
export function assertAudioBase64WithinLimit(
  audioBase64: string,
  maxAudioBytes: number
): void {
  const byteSize = estimateDecodedBase64Bytes(audioBase64);
  if (byteSize > maxAudioBytes) {
    const maxMb = Math.round((maxAudioBytes / (1024 * 1024)) * 10) / 10;
    throw new HttpError(
      413,
      `Uploaded audio exceeds the maximum ${maxMb} MB limit.`,
      'PAYLOAD_TOO_LARGE'
    );
  }
}

/**
 * Classifies surface script transparently without mutating raw text.
 */
export function detectScriptLabel(text: string): 'Latin' | 'Devanagari' | 'Mixed' {
  const hasDevanagari = /[\u0900-\u097F]/.test(text);
  const hasLatin = /[A-Za-z]/.test(text);
  if (hasDevanagari && hasLatin) return 'Mixed';
  if (hasDevanagari) return 'Devanagari';
  return 'Latin';
}
