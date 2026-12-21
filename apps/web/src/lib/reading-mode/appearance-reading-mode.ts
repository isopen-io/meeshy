import type { ConversationReadingMode } from '@meeshy/shared/types/reading-modes';

import type { MenuRow } from './catalog';
import { usesFlatRow } from './decision';
import type { ThreadReadingModeState } from './use-thread-reading-mode';

/**
 * LE MODE D'AFFICHAGE DU FIL, RÉGLÉ AVEC LE FOND (#24154, miroir iOS
 * `ConversationReadingModeSection`) — il a quitté l'en-tête : le fil le confie
 * à la feuille « Fond et couleur », qui le montre dans son aperçu et le fait
 * choisir. Le MÊME état que le fil : choisir ici change le fil derrière.
 */
export type AppearanceReadingMode = {
  readonly mode: ConversationReadingMode;
  readonly isAuto: boolean;
  readonly rows: readonly MenuRow[];
  readonly onSelect: (mode: ConversationReadingMode) => void;
  readonly onAuto: () => void;
};

/** Le choix n'est offert que s'il existe autre chose que les bulles à choisir (loi iOS `showsChip`). */
export function offersReadingModeChoice(rows: readonly MenuRow[]): boolean {
  return rows.some((row) => row.mode !== 'bubbles' && row.isAvailable);
}

/** L'aperçu dessine des rangées plates en Script et en Focal, des bulles sinon — comme le fil. */
export function previewsFlatRows(readingMode: AppearanceReadingMode | undefined): boolean {
  return readingMode !== undefined && usesFlatRow(readingMode.mode);
}

/**
 * Ce que le fil confie à la feuille : son état de mode, tel quel. Sans le
 * drapeau de construction des modes (`readingModesEnabled`), le fil n'affiche
 * que des bulles et rien n'est à choisir.
 */
export function appearanceReadingModeOf(reading: ThreadReadingModeState, enabled: boolean): AppearanceReadingMode | undefined {
  if (!enabled) return undefined;
  return {
    mode: reading.readingDecision.mode,
    isAuto: reading.readingDecision.reason !== 'sticky',
    rows: reading.readingMenuRows,
    onSelect: reading.selectReadingMode,
    onAuto: reading.resetReadingModeToAuto,
  };
}
