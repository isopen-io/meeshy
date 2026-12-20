/**
 * LE MODE FANTÔME, côté passerelle (#25120) — le SEUL site qui lit une
 * préférence de trace pour décider de ce qui est servi.
 *
 * La loi est `sharesTrace` / `resolveTraceVisibility`
 * (`@meeshy/shared/utils/trace-visibility`) ; ce module lui fournit les
 * documents STOCKÉS (partiels : l'héritage des clés absentes s'y lit) depuis le
 * cache partagé des préférences (`privacy-cache`, purgé à chaque écriture).
 *
 * ## Le repli est FERMÉ
 *
 * Une lecture qui lève ne prouve rien du réglage. Une trace est une
 * métadonnée qu'on ne reprend pas une fois servie : sur l'incertitude, on la
 * RETIENT (le sujet n'est pas servi, le lecteur ne reçoit pas). Le coût est une
 * coche en retard, que la prochaine lecture rattrape ; l'inverse publierait la
 * lecture d'un fantôme sur la foi d'un incident.
 *
 * ## Un lecteur SANS compte partage
 *
 * Un invité de lien n'a pas de document `privacy` : il partage tout, comme
 * aujourd'hui. Ce n'est pas un repli ouvert — c'est la valeur de son réglage.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { sharesTrace, type TraceKind } from '@meeshy/shared/utils/trace-visibility';
import { loadPrivacyPreferencesCached } from '../preferences/privacy-cache';
import { enhancedLogger } from '../../utils/logger-enhanced.js';

const logger = enhancedLogger.child({ module: 'traceSharing' });

export type TraceSharingDb = Pick<PrismaClient, 'userPreferences' | 'userPreference'>;

/** Une identité de participant : `userId` nul pour un invité sans compte. */
export type TraceParty = { readonly userId?: string | null };

/**
 * Pour chaque compte demandé, partage-t-il cette trace ? Fermé sur l'échec :
 * tout compte vaut alors « ne partage pas ».
 */
export async function traceSharingOf(
  prisma: TraceSharingDb,
  userIds: ReadonlyArray<string>,
  kind: TraceKind,
): Promise<ReadonlyMap<string, boolean>> {
  const wanted = [...new Set(userIds)];
  if (wanted.length === 0) return new Map();
  try {
    const stored = await loadPrivacyPreferencesCached(prisma as PrismaClient, wanted);
    return new Map(wanted.map((userId) => [userId, sharesTrace(stored.get(userId), kind)]));
  } catch (error) {
    logger.warn('trace preferences unreadable — traces withheld', { kind, count: wanted.length, error });
    return new Map(wanted.map((userId) => [userId, false]));
  }
}

/** Cette partie partage-t-elle cette trace ? Sans compte ⇒ oui ; lecture tombée ⇒ non. */
export async function partySharesTrace(prisma: TraceSharingDb, party: TraceParty, kind: TraceKind): Promise<boolean> {
  if (!party.userId) return true;
  return (await traceSharingOf(prisma, [party.userId], kind)).get(party.userId) === true;
}

/** Les comptes qui NE partagent PAS cette trace, parmi ceux donnés (les invités n'y sont jamais). */
export async function usersWithholdingTrace(
  prisma: TraceSharingDb,
  parties: ReadonlyArray<TraceParty>,
  kind: TraceKind,
): Promise<ReadonlySet<string>> {
  const userIds = parties.flatMap((party) => (party.userId ? [party.userId] : []));
  const sharing = await traceSharingOf(prisma, userIds, kind);
  return new Set(userIds.filter((userId) => sharing.get(userId) !== true));
}

/**
 * Ce qu'une porte NOMINATIVE (« qui, et quand ») retire pour une trace : les
 * ids de participant à ne pas servir au lecteur.
 *
 * - Le SUJET qui ne partage pas la trace n'est pas nommé.
 * - RÉCIPROCITÉ : un LECTEUR qui ne la partage pas ne voit personne d'autre que
 *   lui-même (« chacune de ces configurations est réciproque »).
 * - FERMÉ : une préférence illisible vaut « ne partage pas ».
 *
 * Un invité sans compte partage ; un lecteur non déclaré (`undefined`/`null`)
 * n'impose aucune réciprocité — c'est l'appelant qui le nomme. Les RÉSUMÉS
 * (compteurs, `readByAllAt`) n'y passent pas encore : lot #25121.
 */
export async function nominativeTraceOptOuts(
  prisma: TraceSharingDb,
  participants: ReadonlyArray<{ readonly id: string; readonly userId?: string | null }>,
  viewerUserId: string | null | undefined,
  kind: TraceKind,
): Promise<Set<string>> {
  const viewerParty = viewerUserId ? [{ userId: viewerUserId }] : [];
  if (viewerParty.length === 0 && participants.every((p) => !p.userId)) return new Set();
  const withholding = await usersWithholdingTrace(prisma, [...participants, ...viewerParty], kind);
  const viewerWithholds = viewerUserId ? withholding.has(viewerUserId) : false;
  const withheld = participants.filter((p) =>
    viewerWithholds ? p.userId !== viewerUserId : Boolean(p.userId) && withholding.has(p.userId as string),
  );
  return new Set(withheld.map((p) => p.id));
}
