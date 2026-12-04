/**
 * QUI VOIT L'HEURE LOCALE de qui (#18739, TEL-03) — la loi `resolveRelationAccess` sur `device.localTime`
 * (dès Ami, équipe #16623 comprise), sans consentement stocké : un fuseau n'expose ni position ni
 * activité. Seule la COUPURE globale de l'émetteur (`User.localTimeSharingDisabledAt`) ferme, et un
 * compte inutilisable n'émet ni ne reçoit (la loi le juge déjà par `pairAccessAmong`).
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { comptesAuMoins, liensStockesAuMoins } from '../friendship';
import { pairAccessAmong, type PairAccessDb, type PairAccessSubject } from '../relations/pairAccess';
import { teamAccountIds, teamPeerCandidates } from '../relations/teamPeers';

export type LocalTimeDb = PairAccessDb & Pick<PrismaClient, 'user'>;

/** Au-delà, l'éventail s'arrête aux liens les plus proches (`comptesAuMoins` range du Sang à l'Ami). */
export const LOCAL_TIME_AUDIENCE_LIMIT = 1000;

export type LocalTimeAccessParams = {
  readonly subjectId: string;
  readonly otherIds: readonly string[];
  /** `target` : le sujet est l'ÉMETTEUR, les autres le lisent ; `viewer` : le sujet est le LECTEUR. */
  readonly subjectIs: PairAccessSubject;
  readonly now: Date;
};

/** Les émetteurs parmi `ids` qui ont COUPÉ leur heure locale. */
async function cutEmitters(prisma: LocalTimeDb, ids: readonly string[]): Promise<ReadonlySet<string>> {
  const rows = (await prisma.user.findMany({
    where: { id: { in: [...new Set(ids)] } },
    select: { id: true, localTimeSharingDisabledAt: true },
  })) as unknown as ReadonlyArray<{ readonly id: string; readonly localTimeSharingDisabledAt?: Date | null }>;
  return new Set(rows.filter((row) => (row.localTimeSharingDisabledAt ?? null) !== null).map((row) => row.id));
}

/** Les personnes parmi `otherIds` à qui la loi ET l'émetteur ouvrent l'heure locale. */
export async function localTimeAllowedAmong(prisma: LocalTimeDb, params: LocalTimeAccessParams): Promise<ReadonlySet<string>> {
  const otherIds = [...new Set(params.otherIds)].filter((id) => id && id !== params.subjectId);
  if (!params.subjectId || otherIds.length === 0) return new Set();
  const emitters = params.subjectIs === 'target' ? [params.subjectId] : otherIds;
  const [law, cut] = await Promise.all([
    pairAccessAmong(prisma, { feature: 'device.localTime', subjectId: params.subjectId, otherIds, subjectIs: params.subjectIs, now: params.now }),
    cutEmitters(prisma, emitters),
  ]);
  const emitterOf = (id: string): string => (params.subjectIs === 'target' ? params.subjectId : id);
  return new Set(otherIds.filter((id) => law.get(id)?.allowed === true && !cut.has(emitterOf(id))));
}

/** Les CANDIDATS : les Amis, Proches et Sangs du sujet, et ses collègues s'il est de l'équipe (#16623). */
export async function localTimeCandidatesOf(prisma: LocalTimeDb, subjectId: string): Promise<readonly string[]> {
  const [linked, team] = await Promise.all([
    comptesAuMoins(prisma, subjectId, 'FRIEND', { limit: LOCAL_TIME_AUDIENCE_LIMIT }),
    teamPeerCandidates(prisma, subjectId),
  ]);
  return [...new Set([...linked.map((link) => link.id), ...team])].filter((id) => id !== subjectId);
}

/** Ceux qui ont PU recevoir l'heure de `userId`, ou dont il a pu recevoir l'heure : liens stockés et équipe, en entier. */
export async function localTimeFormerPeersOf(prisma: LocalTimeDb, userId: string): Promise<readonly string[]> {
  const [linked, team] = await Promise.all([liensStockesAuMoins(prisma, userId, 'FRIEND'), teamAccountIds(prisma)]);
  return [...new Set([...linked, ...team])].filter((id) => id !== userId);
}
