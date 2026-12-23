import { afterEach } from 'bun:test';

import { detachCallRingPlayback } from '@/lib/calls/call-ring-playback-live';

/**
 * LA SONNERIE D'UN APPEL NE TRAVERSE PAS LES TÉMOINS (#25965) — elle se branche
 * une fois pour toutes sur le magasin d'appel et ne rend la lecture qu'après
 * `RESUME_AFTER_HANDOFF_MS`. Le témoin suivant partait donc avec un réel et une
 * story encore tenus en silence, selon l'ordre des fichiers (rouge en CI
 * seulement). Elle se débranche entière : lever la seule interruption lui
 * laisserait croire qu'elle la tient encore.
 */
afterEach(() => {
  detachCallRingPlayback();
});
