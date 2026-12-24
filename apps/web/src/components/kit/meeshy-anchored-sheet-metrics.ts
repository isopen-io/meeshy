/**
 * LA LOI PURE D'UNE FEUILLE ANCRÉE (K15, #17648) — hauteurs, plafond, fermeture au glissé,
 * crans, place publiée et mouvement. Miroir de `MeeshyAnchoredSheetMetrics` (iOS, Android) ; les
 * trois lisent `docs/product/kit/K15-MeeshyAnchoredSheet.vectors.json`. Toute valeur propre vit ici.
 */
export type MeeshyAnchoredSheetHeight =
  | 'content'
  | { readonly fraction: number }
  | {
      readonly detents: readonly number[];
      /** L'indice, dans la liste fournie, du cran d'ouverture. */
      readonly initial?: number;
      /** Le nom de la poignée, qui devient un contrôle (« Hauteur de la feuille »). */
      readonly handleLabel: string;
    };
export type MeeshyAnchoredSheetSurface = 'theme' | 'dark';
export type MeeshyAnchoredSheetOutside = 'dismisses' | 'passesThrough';
export type MeeshyAnchoredSheetSettlement = { readonly kind: 'dismiss' } | { readonly kind: 'rest'; readonly index: number };

export const MEESHY_ANCHORED_SHEET = {
  compact: 0.3,
  regular: 0.5,
  tall: 0.62,
  reservedAbove: 120,
  dismissTranslation: 0.25,
  dismissPredicted: 0.5,
  predictionSeconds: 0.25,
  handle: { width: 36, height: 5, opacityDark: 0.35, opacityTheme: 0.5 },
  shadow: { radius: 15, y: -12, opacity: 0.4 },
  scrimOpacity: 0.4,
  radius: 24,
  bottomMargin: 24,
  headerMinHeight: 44,
  durationMs: 280,
} as const;

const usable = (available: number): boolean => Number.isFinite(available) && available > 0;

export const meeshySheetCeiling = (available: number, maximumFraction: number = MEESHY_ANCHORED_SHEET.tall): number =>
  usable(available) ? Math.max(0, Math.min(available * Math.max(0, maximumFraction), available - MEESHY_ANCHORED_SHEET.reservedAbove)) : 0;

const clampedPart = (part: number, available: number, cap: number): number =>
  usable(available) && Number.isFinite(part) ? Math.min(Math.max(0, available * part), cap) : 0;

const ascending = (parts: readonly number[]): readonly number[] => [...parts].sort((a, b) => a - b);

const within = (index: number, count: number): number => Math.max(0, Math.min(index, count - 1));

export const meeshySheetDetents = (parts: readonly number[], available: number, maximumFraction?: number): readonly number[] => {
  const cap = meeshySheetCeiling(available, maximumFraction);
  return ascending(parts).map((part) => clampedPart(part, available, cap));
};

/** L'indice du cran d'ouverture dans la liste ORDONNÉE des crans. */
export const meeshySheetInitialDetent = (parts: readonly number[], initial = 0): number => {
  const wanted = parts[within(initial, parts.length)];
  return wanted === undefined ? 0 : Math.max(0, ascending(parts).indexOf(wanted));
};

/** La hauteur AU REPOS : celle du cran d'ouverture pour des crans. */
export const meeshySheetHeight = (
  height: MeeshyAnchoredSheetHeight,
  { content, available, maximumFraction }: { readonly content: number; readonly available: number; readonly maximumFraction?: number },
): number => {
  const cap = meeshySheetCeiling(available, maximumFraction);
  if (height === 'content') return Number.isFinite(content) ? Math.min(Math.max(0, content), cap) : cap;
  if ('fraction' in height) return clampedPart(height.fraction, available, cap);
  return meeshySheetDetents(height.detents, available, maximumFraction)[meeshySheetInitialDetent(height.detents, height.initial)] ?? 0;
};

/** Le quart de la hauteur parcouru, ou la moitié prédite : au-delà, un glissé ferme. */
export const meeshySheetDismisses = ({ translation, predictedEnd, height }: { readonly translation: number; readonly predictedEnd: number; readonly height: number }): boolean =>
  height <= 0
    ? translation > 0
    : translation > height * MEESHY_ANCHORED_SHEET.dismissTranslation || predictedEnd > height * MEESHY_ANCHORED_SHEET.dismissPredicted;

/** Le décalage que suit le doigt : jamais au-dessus du repos, sauf la place qu'un cran plus haut offre. */
export const meeshySheetDragOffset = (translation: number, upwardRoom = 0): number =>
  upwardRoom > 0 ? Math.max(-upwardRoom, translation) : Math.max(0, translation);

export const meeshySheetPredictedEnd = (translation: number, velocityPerSecond: number): number =>
  translation + velocityPerSecond * MEESHY_ANCHORED_SHEET.predictionSeconds;

const nearestRest = (target: number, rests: readonly number[]): number =>
  rests.reduce((best, rest, index) => (Math.abs(rest - target) < Math.abs((rests[best] ?? 0) - target) ? index : best), 0);

/** Le relâcher : sous le cran le plus bas, la loi de fermeture ; sinon le cran que la vitesse désigne. */
export const meeshySheetSettle = ({
  translation,
  predictedEnd,
  index,
  rests,
}: {
  readonly translation: number;
  readonly predictedEnd: number;
  readonly index: number;
  readonly rests: readonly number[];
}): MeeshyAnchoredSheetSettlement => {
  const lowest = rests[0];
  if (lowest === undefined) return { kind: 'dismiss' };
  const current = rests[within(index, rests.length)] ?? lowest;
  const gap = current - lowest;
  const below = translation - gap;
  if (below > 0 && meeshySheetDismisses({ translation: below, predictedEnd: predictedEnd - gap, height: lowest })) return { kind: 'dismiss' };
  return { kind: 'rest', index: nearestRest(current - predictedEnd, rests) };
};

/** Le haut de la feuille AU REPOS, hors glissé : l'hôte ne se recadre pas à chaque image du doigt. */
export const meeshySheetRestingTop = (containerBottom: number, height: number): number => containerBottom - height;

/** « Agrandie » sur le cran le plus haut, « réduite » sinon. */
export const meeshySheetIsExpanded = (index: number, count: number): boolean => count > 1 && index >= count - 1;

export const meeshySheetHandleOpacity = (surface: MeeshyAnchoredSheetSurface): number =>
  surface === 'dark' ? MEESHY_ANCHORED_SHEET.handle.opacityDark : MEESHY_ANCHORED_SHEET.handle.opacityTheme;

export type MeeshyAnchoredSheetChrome = {
  readonly handle: boolean;
  readonly adjustable: boolean;
  readonly header: boolean;
  readonly close: boolean;
  readonly scrim: boolean;
  readonly modal: boolean;
};

/** Ce que la feuille montre autour de son contenu (loi 13), et si elle est une fenêtre modale. */
export const meeshySheetChrome = (input: {
  readonly title: boolean;
  readonly trailing: boolean;
  readonly closeLabel: boolean;
  readonly showsHandle: boolean;
  readonly drag: boolean;
  readonly detents: boolean;
  readonly outside: MeeshyAnchoredSheetOutside;
  readonly scrim: boolean;
}): MeeshyAnchoredSheetChrome => {
  const handle = input.showsHandle && input.drag;
  const modal = input.outside === 'dismisses';
  return {
    handle,
    adjustable: handle && input.detents,
    header: input.title || input.trailing,
    close: input.title && !input.trailing && input.closeLabel,
    scrim: input.scrim && modal,
    modal,
  };
};
