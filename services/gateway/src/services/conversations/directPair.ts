/**
 * LES TÊTE-À-TÊTE D'UNE PAIRE DE PERSONNES (#12966, décision porteur du
 * 2026-10-25).
 *
 * Une conversation chiffrée de bout en bout ne repasse jamais en clair
 * (#12949) : pour échanger en clair avec la même personne, un SECOND
 * tête-à-tête existe à côté du chiffré. Une paire a donc au plus UN
 * tête-à-tête `e2ee` et au plus UN tête-à-tête que le serveur lit (sans mode,
 * `server` ou `hybrid` — `SERVER_READABLE_REGIME_FILTER`).
 *
 * - Sans précision (tout ancien client, « ouvrir la conversation avec X ») :
 *   le tête-à-tête que le serveur ne lit pas (`e2ee`, ou un mode inconnu) s'il
 *   existe, sinon le plus récemment actif — le comportement d'avant tant
 *   qu'une paire n'a qu'un régime. Jamais une bascule silencieuse vers le
 *   clair : écrire dans le fil lisible n'y attire pas l'autre, et un ancien
 *   client qui ne distingue pas les deux fils retombe dans le chiffré.
 * - `plaintext: true` : le tête-à-tête lisible, ou rien (l'appelant le crée).
 * - `endToEnd: true` (mode `e2ee` choisi à la création, 2026-11-01) : le
 *   tête-à-tête chiffré, ou rien — jamais un lisible rendu pour chiffré.
 *
 * Une paire, ce sont deux participations ACTIVES : un tête-à-tête que l'un a
 * quitté n'est plus celui de la paire.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { unsetOrNull } from '../../utils/prisma-unset';
import { conversationIdsWith } from './memberConversations';
import { LEAVABLE_ACTIVE_MODES, SERVER_BLIND_REGIME_FILTER, SERVER_READABLE_REGIME_FILTER } from './encryptionRegime';

export type DirectPair = { readonly userId: string; readonly peerId: string };

type PairReader = Pick<PrismaClient, 'conversation' | 'participant'>;

// #14643 — une conversation obsolète (contenu effacé, purge programmée) n'est
// plus celle de la paire : la recréer en ouvre une neuve.
const NOT_OBSOLETE = unsetOrNull('deletedAt');

const bothActive = (pair: DirectPair): readonly Record<string, unknown>[] => [
  { participants: { some: { userId: pair.userId, isActive: true } } },
  { participants: { some: { userId: pair.peerId, isActive: true } } },
  NOT_OBSOLETE,
];

/**
 * Les tête-à-tête où les DEUX sont actifs, par l'index de leurs participations.
 * `bothActive` seul ferait lire tous les tête-à-tête de la plateforme
 * (`memberConversations.ts`). Il reste le juge : ces identifiants ne font que
 * lui désigner les candidats. Le type se lit AVANT lui, car il charge tous les
 * membres de chaque candidate et la paire partage aussi le salon global.
 */
async function sharedDirectIds(prisma: PairReader, { userId, peerId }: DirectPair): Promise<string[]> {
  const [mine, theirs] = await Promise.all([
    conversationIdsWith(prisma, { userId, isActive: true }),
    conversationIdsWith(prisma, { userId: peerId, isActive: true }),
  ]);
  const shared = new Set(theirs);
  const candidates = mine.filter((id) => shared.has(id));
  if (candidates.length === 0) return [];
  const directs = await prisma.conversation.findMany({ where: { id: { in: candidates }, type: 'direct' }, take: candidates.length, select: { id: true } });
  return directs.map((row) => row.id);
}

/**
 * « La paire est chiffrée de bout en bout » — UNE définition (#18036), pour la
 * règle de la paire (`otherEndToEndDirectOf`) comme pour la porte du talkie
 * (`pairHasE2eeDirectConversation`) : un tête-à-tête non obsolète que le serveur
 * ne lit pas (`SERVER_BLIND_REGIME_FILTER`). Les deux jugeaient différemment un
 * `e2ee` obsolète, et la coupure du talkie (#14490) tuait alors une voix scellée.
 */
export const END_TO_END_DIRECT_CONVERSATION: Readonly<Record<string, unknown>> = {
  type: 'direct',
  AND: [NOT_OBSOLETE, SERVER_BLIND_REGIME_FILTER],
};

/**
 * Le serveur lit-il ce mode ? La MÊME liste positive que
 * `SERVER_READABLE_REGIME_FILTER` (et son inverse `SERVER_BLIND_REGIME_FILTER`) :
 * absent, nul, `server` ou `hybrid` exacts.
 * Tout le reste — `e2ee` quelle que soit sa casse, ou un mode inconnu — est
 * traité comme chiffré de bout en bout, partout dans ce fichier.
 */
export const serverReadsMode = (mode: string | null | undefined): boolean =>
  mode === null || mode === undefined || (LEAVABLE_ACTIVE_MODES as readonly string[]).includes(mode);

const lookup = (pair: DirectPair, regime: Readonly<Record<string, unknown>> | null): Record<string, unknown> => ({
  type: 'direct',
  AND: regime === null ? [...bothActive(pair)] : [...bothActive(pair), regime],
});

/**
 * Les `where` à essayer DANS L'ORDRE pour trouver le tête-à-tête à rouvrir ;
 * le premier trouvé gagne. Sans précision, deux recherches au plus : le
 * chiffré, puis n'importe lequel — le prix d'un tri que MongoDB ne sait pas
 * faire sur le régime, jusqu'à une clé de paire en base (#13010).
 */
export function directLookupWheres(
  pair: DirectPair,
  request: { readonly plaintext: boolean; readonly endToEnd?: boolean },
): readonly Record<string, unknown>[] {
  if (request.endToEnd) return [lookup(pair, SERVER_BLIND_REGIME_FILTER)];
  return request.plaintext
    ? [lookup(pair, SERVER_READABLE_REGIME_FILTER)]
    : [lookup(pair, SERVER_BLIND_REGIME_FILTER), lookup(pair, null)];
}

/** Le premier tête-à-tête trouvé par `find` le long des `where`, ou `null`. */
export async function firstFound<T>(
  wheres: readonly Record<string, unknown>[],
  find: (where: Record<string, unknown>) => Promise<T | null>,
): Promise<T | null> {
  const [where, ...rest] = wheres;
  if (where === undefined) return null;
  return (await find(where)) ?? firstFound(rest, find);
}

/**
 * `firstFound` parmi les tête-à-tête que la paire partage. Ils se relisent à
 * CHAQUE régime : un chiffré ouvert pendant la première recherche doit encore se
 * trouver à la seconde.
 */
export const firstSharedFound = <T>(
  prisma: PairReader,
  pair: DirectPair,
  wheres: readonly Record<string, unknown>[],
  find: (where: Record<string, unknown>) => Promise<T | null>,
): Promise<T | null> => firstFound(wheres, async (where) => {
  const ids = await sharedDirectIds(prisma, pair);
  return ids.length === 0 ? null : find({ ...where, id: { in: ids } });
});

/**
 * Les deux personnes d'un tête-à-tête, ou `null` s'il n'a pas exactement deux
 * membres actifs inscrits — un invité sans compte en est un troisième.
 */
export function pairOfMembers(userIds: readonly (string | null | undefined)[]): DirectPair | null {
  if (userIds.length !== 2 || userIds.some((id) => typeof id !== 'string' || id === '')) return null;
  const [userId, peerId] = userIds as readonly string[];
  return userId !== peerId ? { userId: userId!, peerId: peerId! } : null;
}

const otherDirectOf = async (
  prisma: PairReader,
  params: { readonly conversationId: string; readonly pair: DirectPair },
  regime: Readonly<Record<string, unknown>>,
): Promise<string | null> => {
  const candidates = (await sharedDirectIds(prisma, params.pair)).filter((id) => id !== params.conversationId);
  if (candidates.length === 0) return null;
  const others = await prisma.conversation.findMany({
    where: { id: { in: candidates }, AND: [...bothActive(params.pair), regime] },
    select: { id: true },
    orderBy: { lastMessageAt: 'desc' },
    take: 1,
  } as never) as ReadonlyArray<{ readonly id: string }>;
  return others[0]?.id ?? null;
};

/**
 * L'AUTRE tête-à-tête de la paire déjà chiffré de bout en bout, ou `null`.
 * « Chiffré » se juge par `END_TO_END_DIRECT_CONVERSATION`, la définition
 * partagée avec la porte du talkie.
 */
export const otherEndToEndDirectOf = (
  prisma: PairReader,
  params: { readonly conversationId: string; readonly pair: DirectPair },
): Promise<string | null> => otherDirectOf(prisma, params, END_TO_END_DIRECT_CONVERSATION);

/**
 * L'AUTRE tête-à-tête de la paire que le serveur LIT, non obsolète, ou `null`
 * (#23563) : la seconde moitié de la règle de la paire — au plus un lisible.
 */
export const otherReadableDirectOf = (
  prisma: PairReader,
  params: { readonly conversationId: string; readonly pair: DirectPair },
): Promise<string | null> => otherDirectOf(prisma, params, { type: 'direct', AND: [SERVER_READABLE_REGIME_FILTER] });

/** Tous les tête-à-tête actifs de la paire (le chiffré et le lisible, au plus deux), par leur identifiant. */
export async function directConversationIdsOf(prisma: PairReader, pair: DirectPair): Promise<readonly string[]> {
  const candidates = await sharedDirectIds(prisma, pair);
  if (candidates.length === 0) return [];
  const rows = await prisma.conversation.findMany({
    where: { id: { in: candidates }, type: 'direct', AND: [...bothActive(pair)] },
    select: { id: true },
  } as never) as ReadonlyArray<{ readonly id: string }>;
  return rows.map((row) => row.id);
}
