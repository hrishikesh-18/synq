import { sha256Hex } from './sha256';

/** Fingerprint of a string: SHA-256 as 64 hex characters. */
export function hashString(str: string): string {
  return sha256Hex(str);
}

/** First 16 characters, for compact display. */
export const shortHash = (h: string): string => h.slice(0, 16);
