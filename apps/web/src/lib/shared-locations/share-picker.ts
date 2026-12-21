import type { RelationLevel } from '@meeshy/shared/types/relation';

import { SECTION_RAIL_ALL, sectionRailOf, type SectionRail, type SectionRailItem } from '@/lib/discover/section-rail';

import type { ShareCandidate } from './share-candidates';

/**
 * **À QUI JE PARTAGE MA POSITION : LA RECHERCHE, LES PUCES, LES RÉCENTS** (#22735) — pur, sans écran. La feuille
 * donne ses candidats tels que la loi d'accès les sert (`shareCandidates`, jamais élargis ici), la mémoire des
 * récents, la puce gardée et ce qui est tapé ; la règle rend le rail (`sectionRailOf`, #21605) et les lignes.
 *
 * - Puces : Tout · Récents · Sang · Proches · Amis · Connaissances ; une puce sans personne ne paraît pas.
 * - Récents : ceux à qui j'ai partagé, le plus récent d'abord, parmi ceux que la loi sert encore.
 * - Recherche : nom ou identifiant, sans casse ni accent ; le rail sort et elle porte sur tous.
 */

export type ShareSection = 'recents' | 'blood' | 'close' | 'friends' | 'acquaintances';

export const SHARE_RECENTS_LIMIT = 8;

const SECTION_OF_LEVEL: Readonly<Partial<Record<RelationLevel, ShareSection>>> = {
  BLOOD: 'blood',
  CLOSE: 'close',
  FRIEND: 'friends',
  ACQUAINTANCE: 'acquaintances',
};

const CIRCLE_SECTIONS: readonly ShareSection[] = ['blood', 'close', 'friends', 'acquaintances'];

export const sharePickerSectionOf = (candidate: ShareCandidate): ShareSection | null =>
  candidate.circle === undefined ? null : (SECTION_OF_LEVEL[candidate.circle] ?? null);

export type SharePicker = {
  readonly rail: SectionRail<ShareSection>;
  readonly rows: readonly ShareCandidate[];
  readonly searching: boolean;
};

const folded = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();

const needleOf = (query: string): string => folded(query).replace(/^@+/, '');

const matches = (candidate: ShareCandidate, needle: string): boolean =>
  folded(candidate.name).includes(needle) || (candidate.handle !== undefined && folded(candidate.handle).includes(needle));

export function sharePickerOf({
  candidates,
  recents,
  requested,
  query,
}: {
  readonly candidates: readonly ShareCandidate[];
  readonly recents: readonly string[];
  readonly requested: SectionRailItem<ShareSection>;
  readonly query: string;
}): SharePicker {
  const needle = needleOf(query);
  const searching = needle !== '';
  const recentRows = recents.flatMap((userId) => candidates.filter((candidate) => candidate.userId === userId).slice(0, 1));
  const rowsOf = (section: ShareSection): readonly ShareCandidate[] =>
    section === 'recents' ? recentRows : candidates.filter((candidate) => sharePickerSectionOf(candidate) === section);
  const filled: readonly ShareSection[] = [...(recentRows.length > 0 ? (['recents'] as const) : []), ...CIRCLE_SECTIONS.filter((section) => rowsOf(section).length > 0)];
  const rail = sectionRailOf<ShareSection>({ filled, requested, searching });
  if (searching) return { rail, rows: candidates.filter((candidate) => matches(candidate, needle)), searching };
  return { rail, rows: rail.selection === SECTION_RAIL_ALL ? candidates : rowsOf(rail.selection), searching };
}

const bounded = (userIds: readonly string[]): readonly string[] => userIds.filter((userId, index) => userId !== '' && userIds.indexOf(userId) === index).slice(0, SHARE_RECENTS_LIMIT);

export const shareRecentsNoted = (recents: readonly string[], sharedWith: readonly string[]): readonly string[] => bounded([...sharedWith, ...recents]);

export function decodeShareRecents(raw: string | null): readonly string[] {
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? bounded(parsed.filter((item): item is string => typeof item === 'string')) : [];
  } catch {
    return [];
  }
}
