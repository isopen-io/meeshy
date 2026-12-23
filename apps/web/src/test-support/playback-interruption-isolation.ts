import { afterEach } from 'bun:test';

import { mediaCoordinator } from '@/lib/view/media-coordinator';

/**
 * UNE LECTURE INTERROMPUE NE TRAVERSE PAS LES TÉMOINS (#25965) — le
 * coordinateur des médias est un singleton de module, et la sonnerie d'un
 * appel s'y branche une fois pour toutes (`call-ring-playback-live.ts`) : la
 * fin d'un appel ne rend la lecture qu'après `RESUME_AFTER_HANDOFF_MS`. Le
 * témoin suivant partait donc avec un réel et une story tenus en silence, selon
 * l'ordre des fichiers (rouge en CI seulement). Chaque témoin rend les siennes.
 */
const held = new Set<() => void>();
const interrupt = mediaCoordinator.interrupt;

Object.assign(mediaCoordinator, {
  interrupt: () => {
    const release = interrupt();
    const end = () => {
      held.delete(end);
      release();
    };
    held.add(end);
    return end;
  },
});

afterEach(() => {
  for (const end of [...held]) end();
});
