import { useSyncExternalStore } from 'react';

import { APP_PREFERENCES_QUERY_KEY } from './me-keys';
import { appQueryClient } from './query-client';
import { suggestedRepliesEnabledIn } from '@/lib/suggested-replies/setting';

/**
 * LE RÉGLAGE DES RÉPONSES SUGGÉRÉES, LU DANS LE CACHE (#22911, D4 #22886, #26795) —
 * jamais sur le réseau : les puces n'attendent aucune lecture. Vit ICI, hors du
 * chemin nommé « suggested-replies » (#26795) : la garde #22905 interdit à ce
 * dernier de citer `@/lib/api/*`, pour que rien de ce qui transporte une
 * SUGGESTION ne puisse jamais y atteindre le réseau ou un stockage durable — un
 * interrupteur de compte n'est pas une suggestion, mais la garde ne fait pas la
 * différence, et son commentaire est explicite : un faux positif se corrige en
 * renommant, jamais en exemptant.
 */
export const suggestedRepliesEnabledFromCache = (): boolean =>
  suggestedRepliesEnabledIn(appQueryClient.getQueryData<{ readonly suggestedRepliesEnabled?: boolean }>(APP_PREFERENCES_QUERY_KEY));

const subscribeCache = (listener: () => void): (() => void) => appQueryClient.getQueryCache().subscribe(listener);

/** Le réglage, VIVANT : le couper dans les réglages (ici ou sur un autre appareil) éteint aussitôt la rangée ouverte. */
export const useSuggestedRepliesEnabledFromCache = (): boolean =>
  useSyncExternalStore(subscribeCache, suggestedRepliesEnabledFromCache, suggestedRepliesEnabledFromCache);
