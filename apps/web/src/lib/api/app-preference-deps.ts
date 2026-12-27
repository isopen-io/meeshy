import type { PreferenceActionDeps } from './app-preferences-actions';
import { apiDeps } from './deps';
import { appQueryClient } from './query-client';

/** Les écritures des réglages du compte, liées aux instances de l'application : les écrans de réglages et la feuille de traduction. */
export const preferenceActionDeps = (): PreferenceActionDeps => ({
  ...apiDeps,
  queryClient: appQueryClient,
  isOnline: () => navigator.onLine,
});
