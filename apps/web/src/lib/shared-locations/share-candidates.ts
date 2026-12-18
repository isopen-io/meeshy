import { RELATION_LEVELS, type RelationLevel } from '@meeshy/shared/types/relation';
import type { SharedLocationPrecision } from '@meeshy/shared/types/shared-location-constants';

import type { RelationLink } from '@/lib/api/relations';

import { rosterOps, type SharedLocationRoster } from './shared-location-roster';

/**
 * **À QUI PROPOSER MA POSITION, ET QUI ME VOIT** (#21567, #21568) — miroir de
 * `UnifiedMapShareCandidates` et `UnifiedMapViewerRecipients` (iOS, commit 8af4d076cb).
 *
 * - La feuille de partage garde ceux qu'on lui donne ; sans personne, elle propose mes
 *   cercles d'Ami au Sang, du plus proche au plus lointain, nommés par l'annuaire. Un lien
 *   que l'annuaire ne sait pas nommer n'y figure pas : une feuille de choix ne propose
 *   jamais « Quelqu'un ».
 * - « Qui me voit » liste chaque destinataire encore en cours de ma liste, de l'échéance
 *   la plus proche à la plus lointaine, avec ce qu'il voit et son cercle ; le nom vient de
 *   l'annuaire, `null` seulement pour qui l'annuaire ne connaît pas.
 */

export const SHARE_CANDIDATE_FLOOR: RelationLevel = 'FRIEND';

export type SharingPerson = { readonly name: string; readonly avatar: string | undefined; readonly handle?: string };

export type ShareCandidate = SharingPerson & { readonly userId: string; readonly circle?: RelationLevel };

const rank = (level: RelationLevel | undefined): number => (level === undefined ? -1 : RELATION_LEVELS.indexOf(level));

export function shareCandidates({
  recipients,
  links,
  directory,
}: {
  readonly recipients: readonly ShareCandidate[];
  readonly links: readonly RelationLink[];
  readonly directory: ReadonlyMap<string, SharingPerson>;
}): readonly ShareCandidate[] {
  if (recipients.length > 0) return recipients;
  return links
    .filter((link) => rank(link.effectiveLevel) >= rank(SHARE_CANDIDATE_FLOOR))
    .flatMap((link) => {
      const person = directory.get(link.userId);
      return person === undefined ? [] : [{ userId: link.userId, ...person, circle: link.effectiveLevel }];
    })
    .sort((a, b) => rank(b.circle) - rank(a.circle) || a.name.localeCompare(b.name));
}

export type SelfViewer = {
  readonly userId: string;
  readonly name: string | null;
  readonly avatar: string | undefined;
  readonly precision: SharedLocationPrecision;
  readonly until: number;
  readonly circle?: RelationLevel;
};

export function selfViewersOf({
  roster,
  now,
  nameOf,
  circleOf,
}: {
  readonly roster: SharedLocationRoster;
  readonly now: number;
  readonly nameOf: (userId: string) => SharingPerson | null;
  readonly circleOf: (userId: string) => RelationLevel | undefined;
}): readonly SelfViewer[] {
  const live = rosterOps.pruned(roster, now);
  return Object.entries(live.entries)
    .map(([userId, entry]) => {
      const person = nameOf(userId);
      const circle = circleOf(userId);
      return { userId, name: person?.name ?? null, avatar: person?.avatar, precision: entry.precision, until: entry.until, ...(circle === undefined ? {} : { circle }) };
    })
    .sort((a, b) => a.until - b.until || (a.userId < b.userId ? -1 : 1));
}
