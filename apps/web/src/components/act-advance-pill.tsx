import { useEffect, useRef } from 'react';

import type { ActAdvance } from '@meeshy/shared/utils/game/act-advance';

import { ENGAGEMENT_PROGRESS_QUERY_KEY } from '@/lib/api/game-state-order';
import { appQueryClient } from '@/lib/api/query-client';
import { useGamePrefs } from '@/lib/game/preferences';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { ACT_ADVANCE_ARMED_MS, actAdvanceAnnouncement, watchActAdvance } from '@/lib/view/act-advance';
import { pillAnnouncementStore, type PillAnnouncementStoreApi } from '@/lib/view/sync-pill-announcements';

type ProgressSource = {
  readonly read: () => unknown;
  readonly subscribe: (listener: () => void) => () => void;
};

/** Le cache de la progression que `game:updated` et `game:missions-updated` tiennent à jour — aucune requête ici. */
const progressCache: ProgressSource = {
  read: () => appQueryClient.getQueryData(ENGAGEMENT_PROGRESS_QUERY_KEY),
  subscribe: (listener) => appQueryClient.getQueryCache().subscribe(listener),
};

/**
 * **L'ACTE QUI AVANCE, DANS LA PASTILLE** (#17367, #25339) — après un envoi qui fait avancer un acte du Rêve, la
 * pastille de synchronisation dit « Acte II · 3 sur 5 », puis cède. Ce n'est plus une capsule à part, posée sous
 * l'en-tête du fil : la pastille est le seul porteur des signaux d'état (miroir de `ConversationActAdvancePill` iOS,
 * devenue ancre invisible), et l'acte y entre dans la famille « Jeu », que l'utilisateur peut couper.
 *
 * `sent` compte les messages partis (le même compte que la flamme de l'en-tête rejoue) : chaque valeur > 0 arme le
 * guet pour `armedMs`. Rien sans envoi, rien sous « Jeu masqué », rien quand l'acte n'avance pas. Le composant ne peint
 * rien : il ANNONCE, et la frappe ne le touche pas.
 */
export function ActAdvancePill({
  sent,
  source = progressCache,
  language,
  armedMs = ACT_ADVANCE_ARMED_MS,
  store = pillAnnouncementStore,
  now = Date.now,
}: {
  readonly sent: number;
  readonly source?: ProgressSource;
  readonly language?: InterfaceLanguage;
  readonly armedMs?: number;
  readonly store?: PillAnnouncementStoreApi;
  readonly now?: () => number;
}) {
  const hidden = useGamePrefs().hidden;
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const languageRef = useRef(language);
  languageRef.current = language;

  useEffect(() => {
    if (sent <= 0) return undefined;
    const onAdvance = (advance: ActAdvance) => {
      if (hiddenRef.current) return;
      store.getState().announce(actAdvanceAnnouncement(advance, languageRef.current ?? currentInterfaceLanguage(), now()));
    };
    const stop = watchActAdvance({ ...source, hidden: () => hiddenRef.current, onAdvance });
    const disarm = setTimeout(stop, armedMs);
    return () => {
      clearTimeout(disarm);
      stop();
    };
  }, [sent, source, armedMs, store, now]);

  return null;
}
