/**
 * LES ÉCHELLES DU CATALOGUE (#23608) : les familles de dessins qui montrent
 * une même donnée à des paliers différents.
 *
 * Les dessins d'une famille se nomment `<pack>.<donnée>-<style>-<n>` et ne
 * diffèrent que par leur valeur : la pile à 1 %, 5 %… 100 % se vide et
 * rougit, le thermomètre de -5° à 38° monte et passe du bleu au rouge. Une
 * famille devient une échelle quand chacun de ses dessins écrit UNE donnée de
 * niveau, dans le même emplacement, et qu'au moins trois d'entre eux en
 * donnent une valeur chiffrée distincte.
 *
 * La règle qui choisit le palier est `catalogueInstantDrawn()`
 * (`packages/shared/types/sticker-catalogue-instants.ts`).
 */
import {
  catalogueInstantNumber,
  catalogueInstantSlots,
  type CatalogueInstant,
  type CatalogueInstantScale,
  type CatalogueInstantStep,
} from '@meeshy/shared/types/sticker-catalogue-instants';

/** Les données qui ont un niveau : la charge d'une batterie, une température. */
export const SCALED_DATA: readonly string[] = ['batterie', 'temperature'];
const MIN_STEPS = 3;

const familyOf = (id: string): string | null => /^(.+)-\d+$/u.exec(id)?.[1] ?? null;

const stepOf = (id: string, instant: CatalogueInstant): { readonly slot: string; readonly datum: string; readonly step: CatalogueInstantStep } | null => {
  const slots = catalogueInstantSlots(instant);
  const only = slots[0];
  if (slots.length !== 1 || only === undefined || !SCALED_DATA.includes(only.datum)) return null;
  return { slot: only.slot, datum: only.datum, step: { id, value: catalogueInstantNumber(only.text), text: only.text } };
};

const byValue = (a: CatalogueInstantStep, b: CatalogueInstantStep): number => {
  if (a.value === null || b.value === null) return a.value === null ? (b.value === null ? 0 : 1) : -1;
  return a.value - b.value;
};

export function scalesOf(items: Readonly<Record<string, CatalogueInstant>>): Record<string, CatalogueInstantScale> {
  const families = Object.keys(items).reduce<Map<string, string[]>>((map, id) => {
    const family = familyOf(id);
    return family === null ? map : map.set(family, [...(map.get(family) ?? []), id]);
  }, new Map());
  const scales = [...families].flatMap(([family, ids]): [string, CatalogueInstantScale][] => {
    const steps = ids.map((id) => stepOf(id, items[id] as CatalogueInstant));
    const first = steps[0];
    if (first === null || first === undefined || steps.some((s) => s === null || s.slot !== first.slot || s.datum !== first.datum)) return [];
    const values = steps.flatMap((s) => (s?.step.value === null || s === null ? [] : [s.step.value]));
    if (values.length < MIN_STEPS || new Set(values).size !== values.length) return [];
    const ordered = steps.flatMap((s) => (s === null ? [] : [s.step])).sort(byValue);
    return [[family, { datum: first.datum, slot: first.slot, steps: ordered }]];
  });
  return Object.fromEntries(scales.sort(([a], [b]) => (a < b ? -1 : 1)));
}
