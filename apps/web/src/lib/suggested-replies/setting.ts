import { useSyncExternalStore } from 'react';

import { APP_PREFERENCES_QUERY_KEY } from '@/lib/api/me-keys';
import { appQueryClient } from '@/lib/api/query-client';

/**
 * LE RÉGLAGE DES RÉPONSES SUGGÉRÉES (#22911, D4 #22886) — `message.suggestedRepliesEnabled`,
 * le réglage synchronisé du COMPTE, lu dans le cache des préférences (`app-preferences.ts`),
 * jamais sur le réseau : les puces n'attendent aucune lecture. Pas encore lu, absent d'un
 * cache d'avant le réglage, ou servi par un serveur qui l'ignore, il vaut ACTIVÉ ; seul un
 * `false` servi les éteint. Le coordinateur le reçoit par la loi partagée (`enabled`).
 */
export const suggestedRepliesEnabledIn = (preferences: { readonly suggestedRepliesEnabled?: boolean } | undefined): boolean =>
  preferences?.suggestedRepliesEnabled !== false;

export const suggestedRepliesEnabled = (): boolean =>
  suggestedRepliesEnabledIn(appQueryClient.getQueryData<{ readonly suggestedRepliesEnabled?: boolean }>(APP_PREFERENCES_QUERY_KEY));

const subscribeCache = (listener: () => void): (() => void) => appQueryClient.getQueryCache().subscribe(listener);

/** Le réglage, VIVANT : le couper dans les réglages (ici ou sur un autre appareil) éteint aussitôt la rangée ouverte. */
export const useSuggestedRepliesEnabled = (): boolean => useSyncExternalStore(subscribeCache, suggestedRepliesEnabled, suggestedRepliesEnabled);
