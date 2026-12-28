/** LA POIGNÉE DE DÉFILEMENT PAR DATE — les lois du kit (`MeeshyAddPanelScrollRule`, K56), tenues par les mêmes vecteurs que l'iPhone. */
export const DATE_RAIL = { minMarks: 2, track: 5, thumbWidth: 9, thumbHeight: 36, zone: 28, sectionGap: 18 } as const;

export const dateRailIsShown = (count: number): boolean => count >= DATE_RAIL.minMarks;

const isMark = (index: number | null, count: number): index is number => index !== null && index >= 0 && index < count;

export function dateRailIndexAt(y: number, height: number, count: number): number | null {
  if (count <= 0) return null;
  if (height <= 0 || count === 1) return 0;
  return Math.round(Math.min(1, Math.max(0, y / height)) * (count - 1));
}

export const dateRailFraction = (index: number, count: number): number => (count <= 1 ? 0 : Math.min(1, Math.max(0, index / (count - 1))));

export function dateRailStep(current: number | null, count: number, way: 'next' | 'previous'): number | null {
  const target = current === null ? (way === 'next' ? 0 : count - 1) : current + (way === 'next' ? 1 : -1);
  return isMark(target, count) ? target : null;
}

export const dateRailShown = ({ dragged, current, count }: { readonly dragged: number | null; readonly current: number | null; readonly count: number }): number | null =>
  isMark(dragged, count) ? dragged : isMark(current, count) ? current : null;

/** Les années le long de la piste, chacune à son premier repère ; celle qui toucherait la précédente se tait. */
export function dateRailSections(sections: readonly (string | null)[], height: number): readonly { readonly label: string; readonly fraction: number }[] {
  if (height <= 0) return [];
  return sections.reduce<readonly { readonly label: string; readonly fraction: number }[]>((placed, label, index) => {
    if (label === null || label === sections[index - 1]) return placed;
    const fraction = dateRailFraction(index, sections.length);
    const last = placed.at(-1);
    return last !== undefined && (fraction - last.fraction) * height < DATE_RAIL.sectionGap ? placed : [...placed, { label, fraction }];
  }, []);
}
