import type { UnwellConsentSettings, UnwellState } from '@meeshy/shared/types/unwell';

import { isUnwellConsentCurrent } from '@/lib/api/unwell';
import { translateUnwell } from '@/lib/i18n-unwell-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { localSinceText, type ClockOptions } from '@/lib/view/local-since';

/**
 * **CE QUE « JE NE ME SENS PAS BIEN » DIT** (#18749, SAN-02) — lois pures. Le début servi est déjà tronqué à la minute
 * par la passerelle ; ce module le NOMME à l'horloge et au format de la LOCALE du lecteur (« Ne se sent pas bien depuis
 * 14:10 », « lundi 14:10 » la veille), dit à l'émetteur depuis quand ses Sangs sont prévenus, et décide ce que l'accord
 * et le geste offrent. Aucun mot de santé de plus que l'état fermé ; aucune formulation genrée. Le catalogue est chargé
 * par l'appelant (`useUnwellCatalog`).
 */

/** Mon signal, tel que l'accusé de `POST /me/health/unwell` l'a servi. */
export type MyUnwell = { readonly since: string; readonly expiresAt: string; readonly servedCount: number };

export const liveMine = (mine: MyUnwell | null | undefined, now: number): MyUnwell | null =>
  mine === null || mine === undefined || Date.parse(mine.expiresAt) <= now ? null : mine;

export function unwellHeadline(state: Pick<UnwellState, 'since'>, language: InterfaceLanguage, clock: ClockOptions): string {
  return translateUnwell(language, 'unwell.detail.since', { time: localSinceText(language, state.since, clock) });
}

export function unwellSentText(mine: Pick<MyUnwell, 'since'>, language: InterfaceLanguage, clock: ClockOptions): string {
  return translateUnwell(language, 'unwell.sent', { time: localSinceText(language, mine.since, clock) });
}

export function unwellSentCountText(language: InterfaceLanguage, count: number): string {
  return translateUnwell(language, 'unwell.sentCount', { count: new Intl.NumberFormat(language).format(count) });
}

/** La phrase de la pastille : « Awa ne se sent pas bien » ; sans nom connu, « Un Sang ne se sent pas bien ». */
export function unwellAnnouncementText(language: InterfaceLanguage, { name }: { readonly name: string | null }): string {
  return name === null ? translateUnwell(language, 'unwell.announce.declaredSomeone') : translateUnwell(language, 'unwell.announce.declared', { name });
}

/** `minor` : la passerelle a refusé l'accord (moins de 15 ans déclarés) ; `stale` : un accord sur un texte périmé. */
export type UnwellConsentView = 'on' | 'off' | 'stale' | 'minor';

export function unwellConsentView(settings: UnwellConsentSettings, { minor }: { readonly minor: boolean }): UnwellConsentView {
  if (minor) return 'minor';
  if (isUnwellConsentCurrent(settings)) return 'on';
  return settings.consentedAt === null ? 'off' : 'stale';
}

/** `needs-consent` : le bouton ouvre l'accord ; `unavailable` : aucun bouton (moins de 15 ans). */
export type UnwellGesture = 'declare' | 'declared' | 'needs-consent' | 'unavailable';

export function unwellGestureOf({ consent, mine }: { readonly consent: UnwellConsentView; readonly mine: MyUnwell | null }): UnwellGesture {
  if (consent === 'minor') return 'unavailable';
  if (consent !== 'on') return 'needs-consent';
  return mine === null ? 'declare' : 'declared';
}
