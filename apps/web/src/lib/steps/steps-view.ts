import type { ActivityConsentSettings, ActivityState } from '@meeshy/shared/types/activity';

import { STEPS_GRACE_AFTER_MIDNIGHT_MINUTES_WEB, isStepsConsentCurrent } from '@/lib/api/steps';
import { translateSteps } from '@/lib/i18n-steps-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **CE QUE MES PAS DU JOUR DISENT** (#18750, SAN-04) — lois pures, sans réseau. Les valeurs servies sont DÉJÀ arrondies
 * par la passerelle (centaine de pas, 100 m) : rien ne se recalcule ici, tout se NOMME au format de la LOCALE du
 * lecteur (`Intl.NumberFormat` : « 6 400 » en français, « 6,400 » en anglais, chiffres arabes en arabe). La distance
 * se dit en kilomètres au dixième, sans « ,0 » ; la forme lue nomme l'unité en toutes lettres (« 4,2 kilomètres »).
 * Aucune formulation genrée.
 *
 * LE JOUR DE L'ÉMETTEUR : la passerelle sert un état jusqu'à son minuit local + la grâce
 * (`STEPS_GRACE_AFTER_MIDNIGHT_MINUTES_WEB`), et l'état ne porte pas son fuseau. Passé `expiresAt − grâce`, le jour
 * servi n'est donc plus « aujourd'hui » chez l'émetteur : il ne se dit plus, même si la passerelle le sert encore.
 */

const MINUTE_MS = 60_000;

export function isStepsStateShown(state: Pick<ActivityState, 'expiresAt'>, now: number): boolean {
  const end = Date.parse(state.expiresAt);
  return Number.isFinite(end) && now < end - STEPS_GRACE_AFTER_MIDNIGHT_MINUTES_WEB * MINUTE_MS;
}

type UnitDisplay = 'short' | 'long';

const stepsFigure = (language: InterfaceLanguage, steps: number): string => new Intl.NumberFormat(language).format(steps);

const distanceFigure = (language: InterfaceLanguage, meters: number, unitDisplay: UnitDisplay): string =>
  new Intl.NumberFormat(language, { style: 'unit', unit: 'kilometer', unitDisplay, maximumFractionDigits: 1 }).format(meters / 1000);

/** « 6 400 pas · 4,2 km aujourd'hui », ou « 6 400 pas aujourd'hui » sans distance servie. */
export function stepsText(state: Pick<ActivityState, 'steps' | 'distanceMeters'>, language: InterfaceLanguage): string {
  const steps = stepsFigure(language, state.steps);
  return state.distanceMeters === undefined
    ? translateSteps(language, 'steps.today', { steps })
    : translateSteps(language, 'steps.todayWithDistance', { steps, distance: distanceFigure(language, state.distanceMeters, 'short') });
}

/** « Awa a fait 6 400 pas aujourd'hui, 4,2 kilomètres » — le libellé d'un lecteur d'écran. */
export function stepsSpoken(name: string, state: Pick<ActivityState, 'steps' | 'distanceMeters'>, language: InterfaceLanguage): string {
  const steps = stepsFigure(language, state.steps);
  return state.distanceMeters === undefined
    ? translateSteps(language, 'steps.spoken', { name, steps })
    : translateSteps(language, 'steps.spokenWithDistance', { name, steps, distance: distanceFigure(language, state.distanceMeters, 'long') });
}

/** `minor` : la passerelle a refusé l'accord (moins de 15 ans déclarés) ; `stale` : un accord sur un texte périmé. */
export type StepsConsentView = 'on' | 'off' | 'stale' | 'minor';

export function stepsConsentView(settings: ActivityConsentSettings, { minor }: { readonly minor: boolean }): StepsConsentView {
  if (minor) return 'minor';
  if (isStepsConsentCurrent(settings)) return 'on';
  return settings.consentedAt === null ? 'off' : 'stale';
}
