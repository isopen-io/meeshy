import type { InCommonHistoryStep } from '@/lib/api/in-common';

/**
 * **« NOTRE HISTOIRE » EN VALEURS** (#20538) — miroir de `ProfileInCommonDigest.historySteps`
 * (`packages/MeeshySDK/Sources/MeeshyUI/Profile/ProfileInCommonDigest.swift`) : un jalon par sorte, le premier daté, dans
 * l'ordre du temps ; les cercles se lisent dans l'ordre de leurs rangs aux places qu'ils occupent (#19854), un lien
 * devenu Ami avant Connaissance ne fait pas reculer la frise.
 *
 * Une frise RELIE des étapes : sous deux, il n'y a rien à relier, rien ne se montre. Au-delà de cinq (la mesure du kit),
 * le point de départ reste et les quatre dernières le suivent.
 */

const MIN_STEPS = 2;
const MAX_STEPS = 5;
const CIRCLE_ORDER = ['ACQUAINTANCE', 'FRIEND', 'CLOSE', 'BLOOD'] as const;

type CircleStep = Extract<InCommonHistoryStep, { readonly kind: 'level' }>;

export const historyStepId = (step: InCommonHistoryStep): string => (step.kind === 'level' ? step.level : step.kind === 'messages-milestone' ? `messages-${step.count}` : step.kind);

const isCircle = (step: InCommonHistoryStep): step is CircleStep => step.kind === 'level';

export function historyTimelineOf(served: readonly InCommonHistoryStep[]): readonly InCommonHistoryStep[] {
  const inTime = [...served].sort((a, b) => a.at - b.at);
  const timeline = inTime.filter((step, index) => inTime.findIndex((other) => historyStepId(other) === historyStepId(step)) === index);
  const circles = timeline.filter(isCircle).sort((a, b) => CIRCLE_ORDER.indexOf(a.level) - CIRCLE_ORDER.indexOf(b.level));
  const ranked = timeline.map((step, index) => (isCircle(step) ? (circles[timeline.slice(0, index).filter(isCircle).length] ?? step) : step));
  if (ranked.length < MIN_STEPS) return [];
  return ranked.length <= MAX_STEPS ? ranked : [...ranked.slice(0, 1), ...ranked.slice(1 - MAX_STEPS)];
}

/** « 6 mars » ; l'année seulement quand ce n'est pas celle d'aujourd'hui. */
export const historyDateLabel = (at: number, language: string, now: Date): string =>
  new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short', ...(new Date(at).getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) }).format(at);
