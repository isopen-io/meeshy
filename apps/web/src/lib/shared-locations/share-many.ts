import type { SharedLocationDurationMinutes, SharedLocationPrecision } from '@meeshy/shared/types/shared-location-constants';

import type { SharedLocationPointReplacement } from './shared-location-point-replacement';
import type { SharedLocationShareProblem, SharedLocationSharingCenter } from './shared-location-sharing';

/**
 * **UN ENVOI À PLUSIEURS** (#22735) — la feuille de partage choisit plusieurs personnes ; l'envoi reste celui du
 * centre (`center.share`), une personne après l'autre, avec le même choix de durée et de précision.
 *
 * - Un refus propre à une personne n'arrête pas les autres ; le dernier refus est rendu.
 * - Une localisation refusée ou introuvable arrête tout : elle ne se redemande pas pour chacun.
 * - Devant un point choisi, rien ne part : la question est rendue avec ceux qui attendent la réponse.
 */

export type ShareChoice = { readonly precision: SharedLocationPrecision; readonly durationMinutes: SharedLocationDurationMinutes };

export type ShareManyResult = {
  readonly sent: readonly string[];
  readonly problem: SharedLocationShareProblem | null;
  readonly asked: SharedLocationPointReplacement | null;
  readonly pending: readonly string[];
};

const HALTING: readonly SharedLocationShareProblem[] = ['location-denied', 'location-unavailable'];

const NOTHING: ShareManyResult = { sent: [], problem: null, asked: null, pending: [] };

export async function shareWithMany({
  center,
  userIds,
  choice,
  replacing,
}: {
  readonly center: Pick<SharedLocationSharingCenter, 'share'>;
  readonly userIds: readonly string[];
  readonly choice: ShareChoice;
  readonly replacing?: SharedLocationPointReplacement;
}): Promise<ShareManyResult> {
  const step = async (index: number, soFar: ShareManyResult): Promise<ShareManyResult> => {
    const userId = userIds[index];
    if (userId === undefined) return soFar;
    const answer = await center.share({ userId, ...choice, ...(replacing === undefined ? {} : { replacing }) });
    if (answer === null) return step(index + 1, { ...soFar, sent: [...soFar.sent, userId] });
    if (typeof answer === 'object') return { ...soFar, asked: answer.asked, pending: userIds.slice(index) };
    if (HALTING.includes(answer)) return { ...soFar, problem: answer };
    return step(index + 1, { ...soFar, problem: answer });
  };
  return step(0, NOTHING);
}
