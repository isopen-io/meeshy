import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

import type { BringAvailabilityView } from './bring-api';

export type BringRemainingBadge = 'silent' | 'last' | 'exhausted';

export function bringRemainingBadge(availability: BringAvailabilityView | null): BringRemainingBadge {
  if (availability === null || !availability.available || availability.remainingToday === null) return 'silent';
  if (availability.remainingToday <= 0) return 'exhausted';
  return availability.remainingToday === 1 ? 'last' : 'silent';
}

export const bringBadgeText = (language: InterfaceLanguage, badge: BringRemainingBadge): string | null => (badge === 'last' ? new Intl.NumberFormat(language).format(1) : null);

export function bringSpokenCount(language: InterfaceLanguage, availability: BringAvailabilityView | null): string | null {
  if (availability === null || !availability.available) return null;
  return availability.remainingToday === null ? translateCircles(language, 'bring.unlimited') : translateCircles(language, 'bring.remaining', { count: String(availability.remainingToday) });
}
