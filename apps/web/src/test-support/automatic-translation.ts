import { afterEach, beforeEach } from 'bun:test';

import { APP_PREFERENCES_QUERY_KEY } from '@/lib/api/me-keys';
import { appQueryClient } from '@/lib/api/query-client';
import { syncAccountDisplayLanguages } from '@/lib/view/account-display-languages';

/**
 * UN LECTEUR QUI A CHOISI LA TRADUCTION AUTOMATIQUE (#26314) — les témoins qui
 * vérifient QUELLE traduction se lit se placent dans ce mode ; sans lui, tout
 * contenu se lit dans sa langue d'origine.
 */
export function withAutomaticTranslation(): void {
  let stop: () => void = () => undefined;
  beforeEach(() => {
    appQueryClient.setQueryData(APP_PREFERENCES_QUERY_KEY, { translationDisplay: 'translated' });
    stop = syncAccountDisplayLanguages();
  });
  afterEach(() => {
    appQueryClient.removeQueries({ queryKey: APP_PREFERENCES_QUERY_KEY });
    stop();
  });
}
