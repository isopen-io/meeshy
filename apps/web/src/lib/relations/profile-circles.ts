import type { RelationLevel } from '@meeshy/shared/types/relation';

import type { PendingRequests } from '@/lib/api/friend-requests';
import type { RelationLink } from '@/lib/api/relations';

/**
 * **« MES CERCLES » SUR MA FICHE** (#18593) — miroir de `ProfileCirclesSummary`
 * et de `ProfileCirclesSection.phase` (iOS, #18590). Une valeur pure : les cinq
 * niveaux et leurs comptes SERVIS (un lien compte à son niveau EFFECTIF), ce
 * qui attend ma réponse, et ce que l'échelle peut honnêtement peindre.
 */
export const PROFILE_CIRCLE_LEVELS = ['COMMUNITY', 'ACQUAINTANCE', 'FRIEND', 'CLOSE', 'BLOOD'] as const satisfies readonly RelationLevel[];

export type ProfileCircleLevel = (typeof PROFILE_CIRCLE_LEVELS)[number];

export type ProfileCirclesSummary = {
  readonly entries: readonly { readonly level: ProfileCircleLevel; readonly count: number }[];
  readonly empty: boolean;
  /** Le nombre de demandes à répondre, tel qu'il se lit (« 20+ » quand la liste continue) ; `null` quand rien n'attend. */
  readonly pending: string | null;
};

export function profileCirclesSummary({
  links,
  pending,
}: {
  readonly links: readonly RelationLink[];
  readonly pending: PendingRequests | null;
}): ProfileCirclesSummary {
  const entries = PROFILE_CIRCLE_LEVELS.map((level) => ({ level, count: links.filter((link) => link.effectiveLevel === level).length }));
  return {
    entries,
    empty: entries.every((entry) => entry.count === 0),
    pending: pending === null || pending.count === 0 ? null : `${pending.count}${pending.more ? '+' : ''}`,
  };
}

export type ProfileCirclesPhase = 'counts' | 'loading' | 'offline' | 'error';

/** Des liens servis se peignent toujours ; sans eux, un chargement, ou l'état indisponible quand rien ne viendra. */
export function profileCirclesPhase({
  served,
  failed,
  online,
}: {
  readonly served: boolean;
  readonly failed: boolean;
  readonly online: boolean;
}): ProfileCirclesPhase {
  if (served) return 'counts';
  if (!online) return 'offline';
  return failed ? 'error' : 'loading';
}
