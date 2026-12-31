import { compareRelationLevel, relationRungAfter } from '@meeshy/shared/types/relation';
import type { ProfileCircleView } from '@meeshy/shared/utils/profile-circle-view';

import type { RelationLink } from '@/lib/api/relations';
import { circleLadderOf, nextCirclesOf, relationActionsOf, type CircleLadder, type NextCircleStep, type RelationActionId } from '@/lib/profile/relation-face';

/**
 * **LA FEUILLE « NOTRE CERCLE », SA PRÉSENTATION PURE** (#19339) — tout vient du verdict servi. Une cible bloquée
 * ne sert aucun accord : la feuille se réduit, comme devant un ancien serveur.
 *
 * `judged` est le lien tel qu'il était quand le verdict est arrivé, `current` celui du cache : une rétrogradation
 * l'écrit au geste (`performLowerRelation`), la feuille descend donc avec lui sans attendre la relecture, et un
 * refus, qui rend le lien, rend la feuille.
 */
export type CircleSheetModel =
  | { readonly kind: 'pending' }
  | { readonly kind: 'legacy' }
  | {
      readonly kind: 'served';
      readonly ladder: CircleLadder;
      readonly opened: readonly RelationActionId[];
      /** Le prochain cercle à gagner ; `null` au sommet, et le temps que la passerelle rejuge un lien qui vient de bouger. */
      readonly next: NextCircleStep | null;
    };

const loweredLadder = (ladder: CircleLadder, link: RelationLink): CircleLadder => {
  const level = relationRungAfter(link.effectiveLevel);
  return {
    level: link.effectiveLevel,
    grantedByViewer: link.grantedByMe,
    grantedByTarget: ladder.grantedByTarget,
    missing:
      level === null
        ? null
        : { level, byViewer: compareRelationLevel(link.grantedByMe, level) < 0, byTarget: compareRelationLevel(ladder.grantedByTarget, level) < 0 },
  };
};

type JudgedCircle = { readonly kind: 'served'; readonly view: ProfileCircleView } | { readonly kind: 'legacy' } | { readonly kind: 'pending' };

export function circleSheetOf(state: JudgedCircle, { judged, current }: { readonly judged?: RelationLink | undefined; readonly current?: RelationLink | undefined }): CircleSheetModel {
  if (state.kind !== 'served') return state;
  const ladder = circleLadderOf(state.view);
  const items = relationActionsOf(state.view);
  if (ladder === null || items === null) return { kind: 'legacy' };
  const moved = judged !== undefined && current !== undefined && (judged.effectiveLevel !== current.effectiveLevel || judged.grantedByMe !== current.grantedByMe);
  const shown = moved ? loweredLadder(ladder, current) : ladder;
  return {
    kind: 'served',
    ladder: shown,
    opened: items.filter((item) => item.state === 'open' && compareRelationLevel(item.circle, shown.level) <= 0).map((item) => item.id),
    next: moved ? null : (nextCirclesOf(state.view)?.[0] ?? null),
  };
}
