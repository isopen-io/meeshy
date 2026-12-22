import { apiDeps } from '@/lib/api/deps';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';

import type { WithdrawableConsentStorage } from './call-transcription-permission';

/** Le lecteur dont l'accord de transcrire se retient : son identifiant, `guest` sans identité (D-270). Site unique, lu par les appels ET les réglages. */
export function transcriptionConsentScope(): string {
  return resolveViewer({ source: apiDeps.source, session: sessionStore.getState().session }).id ?? 'guest';
}

/** Le stockage de l'appareil où l'accord se retient et d'où il se retire ; `null` s'il est indisponible. Site unique, lu par les appels ET les réglages. */
export function transcriptionConsentStorage(): WithdrawableConsentStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}
