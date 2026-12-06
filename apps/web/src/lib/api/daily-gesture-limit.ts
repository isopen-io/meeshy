import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

import type { ApiFailure } from './http';

/**
 * **LE REFUS D'UN GESTE AU-DELÀ DE SA LIMITE DU JOUR** (#9670, passerelle #9584).
 *
 * La passerelle sert `429` + `code` stable (`DAILY_COMMENT_LIMIT`,
 * `DAILY_REACTION_LIMIT`) + `resetAt` (minuit du jour civil du compte), par REST
 * comme par socket (`services/gateway/src/utils/daily-gesture-refusal.ts`). Son
 * texte n'est qu'un repli, en français : le client compose sa phrase dans la
 * langue d'interface, comme iOS (`DailyGestureLimitNotice`) et Android
 * (`dailyGestureLimitMessage`), avec les MÊMES clés (`post.daily_limit.*`).
 *
 * Ce refus n'est PAS une panne passagère, malgré son statut : rejouer le même
 * geste avant `resetAt` rend le même refus. Un 429 du limiteur global (300 req/min
 * par IP) n'a pas ces codes et reste passager — d'où la lecture par `code`,
 * jamais par statut.
 */
export type DailyGesture = 'comment' | 'reaction';

export type DailyGestureLimit = {
  readonly gesture: DailyGesture;
  /** ISO 8601, ou `null` quand la passerelle ne l'a pas servi (ou mal formé) : la phrase se dit alors sans heure. */
  readonly resetAt: string | null;
};

const GESTURE_OF_CODE: Readonly<Record<string, DailyGesture>> = {
  DAILY_COMMENT_LIMIT: 'comment',
  DAILY_REACTION_LIMIT: 'reaction',
};

const validInstant = (value: string | undefined): string | null =>
  value !== undefined && Number.isFinite(Date.parse(value)) ? value : null;

export function dailyGestureLimitOf(failure: Pick<ApiFailure, 'code' | 'resetAt'>): DailyGestureLimit | null {
  const gesture = failure.code === undefined ? undefined : GESTURE_OF_CODE[failure.code];
  if (gesture === undefined) return null;
  return { gesture, resetAt: validInstant(failure.resetAt) };
}

/** L'heure de reprise, au fuseau du navigateur (ou celui que le témoin épingle), dans la forme de la langue. */
function resetTimeLabel(language: InterfaceLanguage, resetAt: string, timeZone: string | undefined): string {
  return new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit', ...(timeZone === undefined ? {} : { timeZone }) }).format(
    new Date(resetAt),
  );
}

export function dailyGestureLimitText(language: InterfaceLanguage, limit: DailyGestureLimit, timeZone?: string): string {
  if (limit.resetAt === null) {
    return translate(language, limit.gesture === 'comment' ? 'post.daily_limit.comment.untimed' : 'post.daily_limit.reaction.untimed');
  }
  const time = resetTimeLabel(language, limit.resetAt, timeZone);
  return translate(language, limit.gesture === 'comment' ? 'post.daily_limit.comment' : 'post.daily_limit.reaction', { time });
}
