import { BATTERY_CONFIG } from '@meeshy/shared/types/battery-constants';
import type { BatteryReaderState } from '@meeshy/shared/types/battery';

/**
 * **LA TEINTE D'UNE BATTERIE SERVIE** (#14147) — module minuscule et sans catalogue : l'avatar le lit pour peindre
 * son icône, sans emporter les libellés (`battery-view.ts`).
 */

export type BatteryTone = 'ok' | 'low' | 'critical' | 'off' | 'charging';

/**
 * Branché pendant un épisode, la charge l'emporte : c'est ce que la personne fait MAINTENANT. Un niveau au-dessus
 * de la clôture d'épisode (`closeAbove`) n'est jamais servi par un épisode : il vient d'une réponse à « Tu as la
 * charge ? », et se dit suffisant (`ok`), pas faible.
 */
export function batteryToneOf(state: Pick<BatteryReaderState, 'phase' | 'charging' | 'level'>): BatteryTone {
  if (state.phase === 'off') return 'off';
  if (state.charging || state.phase === 'charging') return 'charging';
  if (state.phase === 'critical') return 'critical';
  return state.level > BATTERY_CONFIG.closeAbove ? 'ok' : 'low';
}

/** La couleur de chaque teinte : sémantique, jamais l'accent de la conversation. */
export const BATTERY_TONE_COLOR: Readonly<Record<BatteryTone, string>> = {
  ok: 'var(--color-success)',
  low: 'var(--color-warn)',
  critical: 'var(--color-error)',
  off: 'var(--color-ios-ink-2)',
  charging: 'var(--color-success)',
};
