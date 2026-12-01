import type { PersonalMissionPhase } from './personal-mission-clock';

/**
 * « POUR TOI » SE VOIT (#21268, option A) — deux lectures de la carte de la mission personnelle :
 *
 *   · **sa plage** (`personalWindowLabel`) : « de 17:00 à 20:00 », à l'heure murale du lecteur, dans la langue de
 *     l'interface — lue sur `startsAt` / `endsAt` servis, jamais recalculée ;
 *   · **le geste perdu** (`outsideWindowNoticeShown`) : quand la passerelle dit qu'un geste qui aurait fait avancer
 *     « Pour toi » est arrivé HORS de la plage (`game:missions-updated` `personalOutsideWindow`), la carte le dit
 *     un moment — avant comme après la plage, jamais pendant, jamais une fois la mission faite.
 *
 * L'instant du dernier avis vit dans `personal-outside-window-store.ts` : l'événement arrive par le socket, la carte
 * le lit où qu'elle soit montée.
 */

import { OUTSIDE_WINDOW_NOTICE_MS } from './personal-outside-window-store';

export { OUTSIDE_WINDOW_NOTICE_MS };

export function outsideWindowNoticeShown(params: { readonly at: number | null; readonly phase: PersonalMissionPhase; readonly now: Date }): boolean {
  if (params.at === null || (params.phase !== 'upcoming' && params.phase !== 'missed')) return false;
  // L'horloge de la carte ne bat qu'à la minute : un avis plus récent qu'elle se montre aussitôt. Le magasin l'oublie
  // de lui-même passé le délai, même quand l'horloge s'est arrêtée.
  return params.now.getTime() - params.at < OUTSIDE_WINDOW_NOTICE_MS;
}

export type PersonalWindowLabel = { readonly start: string; readonly end: string };

export function personalWindowLabel(params: {
  readonly startsAt: string;
  readonly endsAt: string;
  readonly language: string;
  /** Le fuseau d'affichage ; absent, celui de l'appareil. */
  readonly timeZone?: string;
}): PersonalWindowLabel | null {
  const startsAt = new Date(params.startsAt);
  const endsAt = new Date(params.endsAt);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) return null;
  const format = new Intl.DateTimeFormat(params.language, {
    hour: '2-digit',
    minute: '2-digit',
    ...(params.timeZone === undefined ? {} : { timeZone: params.timeZone }),
  });
  return { start: format.format(startsAt), end: format.format(endsAt) };
}
