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
 * « Retenir » n'est pourtant pas « avoir retenu » : qui DÉTRUIT ou fait partir
 * un compte à rebours sur la foi d'un fantôme ({@link subjectTraceVerdicts})
 * reçoit l'incertitude telle quelle, `unknown`, et n'agit pas (#26334).
 *
 * ## Un lecteur SANS compte partage
 *
 * Un invité de lien n'a pas de document `privacy` : il partage tout, comme
 * aujourd'hui. Ce n'est pas un repli ouvert — c'est la valeur de son réglage.
 *
 * ## Le Sang n'est pas un fantôme (#25217)
 *
 * Entre deux personnes du même Sang, aucune trace n'est retenue, dans aucun
 * sens. Une porte qui décide pour un LECTEUR passe par `readerTraceGate`, qui
 * compose les réglages et le lien (`bloodBondedAmong`) dans la loi pure
 * `resolveTraceVisibility` : elle ne peut pas oublier le Sang.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { resolveTraceVisibility, sharesTrace, type TraceKind } from '@meeshy/shared/utils/trace-visibility';
import { loadPrivacyPreferencesCached } from '../preferences/privacy-cache';
import { bloodBondedAmong, readBloodBondsAmong, type BloodBondDb } from './bloodBond';
import { enhancedLogger } from '../../utils/logger-enhanced.js';

const logger = enhancedLogger.child({ module: 'traceSharing' });

export type TraceSharingDb = Pick<PrismaClient, 'userPreferences' | 'userPreference'>;

/** Ce qu'une porte qui décide pour un lecteur doit pouvoir lire : réglages ET liens. */
export type ReaderTraceDb = TraceSharingDb & BloodBondDb;

/** Une identité de participant : `userId` nul pour un invité sans compte. */
export type TraceParty = { readonly userId?: string | null };

/** `unknown` : la lecture est tombée. Elle ne prouve ni que la personne partage, ni qu'elle retient. */
export type TraceVerdict = 'shared' | 'withheld' | 'unknown';

/** Le réglage de chaque compte pour cette trace, l'illisible compris. */
export async function traceVerdictsOf(
  prisma: TraceSharingDb,
  userIds: ReadonlyArray<string>,
  kind: TraceKind,
): Promise<ReadonlyMap<string, TraceVerdict>> {
  const wanted = [...new Set(userIds)];
  if (wanted.length === 0) return new Map();
  try {
    const stored = await loadPrivacyPreferencesCached(prisma as PrismaClient, wanted);
    return new Map(wanted.map((userId): [string, TraceVerdict] => [userId, sharesTrace(stored.get(userId), kind) ? 'shared' : 'withheld']));
  } catch (error) {
    logger.warn('trace preferences unreadable', { kind, count: wanted.length, error });
    return new Map(wanted.map((userId): [string, TraceVerdict] => [userId, 'unknown']));
  }
}

/**
 * Pour chaque compte demandé, partage-t-il cette trace ? Fermé sur l'échec :
 * tout compte vaut alors « ne partage pas ».
 */
export async function traceSharingOf(
  prisma: TraceSharingDb,
  userIds: ReadonlyArray<string>,
  kind: TraceKind,
): Promise<ReadonlyMap<string, boolean>> {
  const verdicts = await traceVerdictsOf(prisma, userIds, kind);
  return new Map([...verdicts].map(([userId, verdict]) => [userId, verdict === 'shared']));
}

/**
 * Même question pour plusieurs traces, en UNE lecture des préférences. Fermé
 * sur l'échec : chaque compte vaut alors « ne partage aucune de ces traces ».
 */
export async function traceSharingByKind<K extends TraceKind>(
  prisma: TraceSharingDb,
  userIds: ReadonlyArray<string>,
  kinds: ReadonlyArray<K>,
): Promise<ReadonlyMap<K, ReadonlyMap<string, boolean>>> {
  const wanted = [...new Set(userIds)];
  const verdicts = (shares: (userId: string, kind: K) => boolean) =>
    new Map(kinds.map((kind) => [kind, new Map(wanted.map((userId) => [userId, shares(userId, kind)]))]));
  if (wanted.length === 0) return verdicts(() => false);
  try {
    const stored = await loadPrivacyPreferencesCached(prisma as PrismaClient, wanted);
    return verdicts((userId, kind) => sharesTrace(stored.get(userId), kind));
  } catch (error) {
    logger.warn('trace preferences unreadable — traces withheld', { kinds, count: wanted.length, error });
    return verdicts(() => false);
  }
}

/** Cette partie partage-t-elle cette trace ? Sans compte ⇒ oui ; lecture tombée ⇒ non. */
export async function partySharesTrace(prisma: TraceSharingDb, party: TraceParty, kind: TraceKind): Promise<boolean> {
  if (!party.userId) return true;
  return (await traceSharingOf(prisma, [party.userId], kind)).get(party.userId) === true;
}

/**
 * Les traces que ce LECTEUR ne reçoit pas des autres parce qu'il ne les partage
 * pas lui-même (réciprocité), dans l'ordre demandé. Sans compte ⇒ aucune ;
 * lecture tombée ⇒ toutes.
 */
export async function tracesWithheldFromViewer<K extends TraceKind>(
  prisma: TraceSharingDb,
  viewerUserId: string | null | undefined,
  kinds: ReadonlyArray<K>,
): Promise<K[]> {
  if (!viewerUserId) return [];
  const sharing = await traceSharingByKind(prisma, [viewerUserId], kinds);
  return kinds.filter((kind) => sharing.get(kind)?.get(viewerUserId) !== true);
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
 * Ce que ce LECTEUR peut lire des traces de ces sujets, pour chaque genre :
 *
 * - `readerShares` : son propre réglage (réciprocité ; sans compte ⇒ oui) ;
 * - `visible` : la loi `resolveTraceVisibility`, Sang compris ;
 * - `countable` : ce qui entre dans un COMPTEUR — visible, sa propre ligne
 *   exclue quand il retient la trace (un fantôme ne compte que ses Sangs).
 *
 * Coût : UNE lecture des réglages ; les liens ne se lisent que si quelqu'un
 * retient quelque chose, et en UNE lecture. Fermé sur l'échec des deux côtés.
 */
export type ReaderTraceGate<K extends TraceKind> = {
  readonly readerShares: (kind: K) => boolean;
  readonly visible: (kind: K, subjectUserId: string | null | undefined) => boolean;
  readonly countable: (kind: K, subjectUserId: string | null | undefined) => boolean;
};

export async function readerTraceGate<K extends TraceKind>(
  prisma: ReaderTraceDb,
  readerUserId: string | null | undefined,
  subjectUserIds: ReadonlyArray<string | null | undefined>,
  kinds: ReadonlyArray<K>,
): Promise<ReaderTraceGate<K>> {
  const subjects = [...new Set(subjectUserIds.filter((id): id is string => Boolean(id)))];
  const accounts = readerUserId ? [...new Set([...subjects, readerUserId])] : subjects;
  const sharing = await traceSharingByKind(prisma, accounts, kinds);
  const shares = (kind: K, userId: string) => sharing.get(kind)?.get(userId) === true;
  const readerShares = (kind: K) => !readerUserId || shares(kind, readerUserId);
  const withholdsAny = (userId: string) => kinds.some((kind) => !shares(kind, userId));
  const readerWithholdsAny = kinds.some((kind) => !readerShares(kind));
  const candidates = subjects.filter((id) => id !== readerUserId && (readerWithholdsAny || withholdsAny(id)));
  const bonded = candidates.length
    ? await bloodBondedAmong(prisma, { anchorUserId: readerUserId, otherUserIds: candidates })
    : new Set<string>();
  const visible = (kind: K, subjectUserId: string | null | undefined) =>
    resolveTraceVisibility({
      isSelf: Boolean(readerUserId) && subjectUserId === readerUserId,
      bloodBond: Boolean(subjectUserId) && bonded.has(subjectUserId as string),
      subjectShares: !subjectUserId || shares(kind, subjectUserId),
      viewerShares: readerShares(kind),
      disclosed: false,
    });
  const countable = (kind: K, subjectUserId: string | null | undefined) =>
    visible(kind, subjectUserId) && (readerShares(kind) || subjectUserId !== readerUserId);
  return { readerShares, visible, countable };
}

/**
 * Vers quels LECTEURS la trace de ce SUJET peut-elle partir ? Tous s'il la
 * partage ; sinon ses seuls Sangs (#25217). Sans compte ⇒ tous. FERMÉ : une
 * préférence illisible ne laisse partir que vers le Sang, un lien illisible
 * vers personne. La réciprocité côté lecteur n'est pas jugée ici.
 */
export async function subjectTraceReaches(
  prisma: ReaderTraceDb,
  subjectUserId: string | null | undefined,
  readerUserIds: ReadonlyArray<string>,
  kind: TraceKind,
): Promise<ReadonlySet<string>> {
  const readers = [...new Set(readerUserIds)];
  if (!subjectUserId || readers.length === 0) return new Set(readers);
  if (await partySharesTrace(prisma, { userId: subjectUserId }, kind)) return new Set(readers);
  return bloodBondedAmong(prisma, { anchorUserId: subjectUserId, otherUserIds: readers });
}

type NominalParty = { readonly id: string; readonly userId?: string | null };

/**
 * Ce que chaque sujet laisse voir de cette trace à ce LECTEUR, par id de
 * participant : son réglage, puis le Sang, qui lève ce qu'un fantôme retient
 * (#25217). Le doute reste un doute : réglage ou lien illisible ⇒ `unknown`.
 * La réciprocité côté lecteur n'est pas jugée ici. Le lien ne se lit que si
 * quelqu'un retient.
 */
export async function subjectTraceVerdicts(
  prisma: ReaderTraceDb,
  subjects: ReadonlyArray<NominalParty>,
  readerUserId: string | null | undefined,
  kind: TraceKind,
): Promise<ReadonlyMap<string, TraceVerdict>> {
  const settings = await traceVerdictsOf(prisma, subjects.flatMap((subject) => (subject.userId ? [subject.userId] : [])), kind);
  const withholding = [...settings].flatMap(([userId, verdict]) => (verdict === 'withheld' ? [userId] : []));
  const bonded = await readBloodBondsAmong(prisma, { anchorUserId: readerUserId, otherUserIds: withholding })
    .catch((error: unknown) => {
      logger.warn('blood bonds unreadable', { kind, count: withholding.length, error });
      return 'unknown' as const;
    });
  const throughBlood = (userId: string): TraceVerdict => {
    if (bonded === 'unknown') return 'unknown';
    return bonded.has(userId) ? 'shared' : 'withheld';
  };
  const verdictOf = ({ userId }: NominalParty): TraceVerdict => {
    if (!userId) return 'shared';
    const setting = settings.get(userId) ?? 'unknown';
    return setting === 'withheld' ? throughBlood(userId) : setting;
  };
  return new Map(subjects.map((subject): [string, TraceVerdict] => [subject.id, verdictOf(subject)]));
}

/**
 * Ce qu'une porte NOMINATIVE (« qui, et quand ») retire, pour chaque genre : les
 * ids de participant à ne pas servir au lecteur — le sujet qui ne partage pas,
 * tout le monde sauf lui-même pour un lecteur qui retient (réciprocité), sauf
 * le Sang dans les deux cas. FERMÉ : une préférence illisible retient, un lien
 * illisible ne lève rien.
 *
 * Un invité sans compte partage ; un lecteur non déclaré (`undefined`/`null`)
 * n'impose aucune réciprocité et n'a pas de Sang.
 */
export async function nominativeTraceOptOutsByKind<K extends TraceKind>(
  prisma: ReaderTraceDb,
  participants: ReadonlyArray<NominalParty>,
  viewerUserId: string | null | undefined,
  kinds: ReadonlyArray<K>,
): Promise<ReadonlyMap<K, Set<string>>> {
  if (!viewerUserId && participants.every((p) => !p.userId)) return new Map(kinds.map((kind) => [kind, new Set<string>()]));
  const gate = await readerTraceGate(prisma, viewerUserId, participants.map((p) => p.userId), kinds);
  return new Map(
    kinds.map((kind) => [kind, new Set(participants.filter((p) => !gate.visible(kind, p.userId)).map((p) => p.id))]),
  );
}

/** `nominativeTraceOptOutsByKind` pour un seul genre. */
export async function nominativeTraceOptOuts(
  prisma: ReaderTraceDb,
  participants: ReadonlyArray<NominalParty>,
  viewerUserId: string | null | undefined,
  kind: TraceKind,
): Promise<Set<string>> {
  return (await nominativeTraceOptOutsByKind(prisma, participants, viewerUserId, [kind])).get(kind) ?? new Set();
}
