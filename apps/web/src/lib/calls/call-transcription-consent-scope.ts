import { apiDeps } from '@/lib/api/deps';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';

/** Le lecteur dont l'accord de transcrire se retient : son identifiant, `guest` sans identité (D-270). Site unique, lu par les appels ET les réglages. */
export function transcriptionConsentScope(): string {
  return resolveViewer({ source: apiDeps.source, session: sessionStore.getState().session }).id ?? 'guest';
}
