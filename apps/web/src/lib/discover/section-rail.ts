/**
 * **LE RAIL DE SECTIONS D'UNE VUE COMPLEXE** (#22495, G1, port de `MeeshySectionRail` du kit iOS, planche
 * `docs/product/vues-complexes-vue-finale.md`, lois 2 à 15) — pur, sans écran. L'hôte donne ses sections NON VIDES
 * dans l'ordre de la liste, la puce qu'il garde et s'il cherche ; le rail rend les puces, la puce active et les
 * sections à dessiner.
 *
 * - Une section vide n'a pas de puce (loi 7) : l'hôte ne la passe pas.
 * - Toujours une puce active (loi 4) : une puce dont la section s'est vidée rend « Tout ».
 * - Moins de trois sections : pas de rail, tout se dessine comme sous « Tout » (loi 15).
 * - Pendant une recherche, le rail sort ; la puce gardée revient quand la recherche s'efface (loi 9).
 */

export const SECTION_RAIL_ALL = 'all';

export type SectionRailItem<S extends string> = typeof SECTION_RAIL_ALL | S;

export const SECTION_RAIL_MIN_SECTIONS = 3;

export type SectionRail<S extends string> = {
  /** Les puces, « Tout » en tête ; vide quand le rail ne se pose pas. */
  readonly items: readonly SectionRailItem<S>[];
  /** La puce active : « Tout » ou une section qui a une puce. */
  readonly selection: SectionRailItem<S>;
  /** Les sections à dessiner, dans l'ordre de la liste. */
  readonly visible: readonly S[];
};

export function sectionRailOf<S extends string>(params: { readonly filled: readonly S[]; readonly requested: SectionRailItem<S>; readonly searching: boolean }): SectionRail<S> {
  const sections = params.filled.filter((section, index) => params.filled.indexOf(section) === index);
  const poses = !params.searching && sections.length >= SECTION_RAIL_MIN_SECTIONS;
  const wanted = params.requested === SECTION_RAIL_ALL ? null : params.requested;
  const selection: SectionRailItem<S> = poses && wanted !== null && sections.includes(wanted) ? wanted : SECTION_RAIL_ALL;
  return {
    items: poses ? [SECTION_RAIL_ALL, ...sections] : [],
    selection,
    visible: selection === SECTION_RAIL_ALL ? sections : [selection],
  };
}

/** Ce qui n'appartient à aucune section (cartes d'en-tête, invitation) ne paraît que sous « Tout » (loi 3). */
export const showsAllOnlyContent = <S extends string>(rail: SectionRail<S>): boolean => rail.selection === SECTION_RAIL_ALL;
