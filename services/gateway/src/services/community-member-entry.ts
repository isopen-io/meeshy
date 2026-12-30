/**
 * UNE ligne active par personne et par communauté, quelle que soit la porte.
 *
 * L'index unique de la paire (communityId, userId) ne se pose que par la migration #16696, que
 * ce code n'attend pas ; sans lui, deux entrées simultanées
 * lisaient « aucune ligne » et en créaient chacune une, dont le retrait ou le changement de
 * rôle n'atteignait que la première. La ligne créée porte donc un identifiant DÉRIVÉ de la
 * paire : la base refuse la seconde, et la porte qui a perdu rend la ligne de l'autre.
 */
import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { withRetry } from '../utils/write-conflict-retry';
import { memberReturn } from './community-activity-pair';
import { activeMembersFirst, departedMembers, memberIsActive } from './community-activity-reads';

export type MemberPair = { readonly communityId: string; readonly userId: string };

/** Le rôle et la provenance que CETTE entrée donne : une ligne laissée par un départ les reprend à neuf. */
export type MemberEntry = {
  readonly role: string;
  readonly joinedVia: string;
  readonly joinCountry: string | null;
};

export const MEMBER_WITH_USER = {
  user: {
    select: {
      id: true,
      username: true,
      displayName: true,
      avatar: true,
      isOnline: true,
      // Lu pour la garde de présence (`gateCoMemberPresence`) ; jamais déclaré au schéma servi.
      deactivatedAt: true
    }
  }
} as const satisfies Prisma.CommunityMemberInclude;

export type MemberRow = Prisma.CommunityMemberGetPayload<{ include: typeof MEMBER_WITH_USER }>;

type MemberPrisma = Pick<PrismaClient, 'communityMember'>;

export const communityMemberId = ({ communityId, userId }: MemberPair): string =>
  createHash('sha256').update(`community-member:${communityId}:${userId}`).digest('hex').slice(0, 24);

/**
 * Les personnes déjà ENTRÉES quand une admission groupée a levé (#20705). Notées
 * à côté de l'erreur, qui remonte elle-même : son code et son message servent
 * aux portes. Sans ce reste, une panne au milieu du lot rendait le débit de tous.
 */
const enteredBeforeFailure = new WeakMap<object, readonly string[]>();

export const entriesWrittenBefore = (error: unknown): readonly string[] =>
  (typeof error === 'object' && error !== null ? enteredBeforeFailure.get(error) : undefined) ?? [];

export function noteEntriesBefore(error: unknown, userIds: readonly string[]): void {
  if (typeof error === 'object' && error !== null && userIds.length > 0) enteredBeforeFailure.set(error, userIds);
}

type MemberWrite = { readonly member: MemberRow; readonly entered: boolean };

const errorCode = (error: unknown): unknown => (error as { readonly code?: unknown } | null)?.code;
const isMemberAlreadyWritten = (error: unknown): boolean => errorCode(error) === 'P2002';
const isMemberAlreadyBack = (error: unknown): boolean => errorCode(error) === 'P2025';

/** La ligne de la paire : l'ACTIVE d'abord, puis la même pour tous si une course d'avant en a laissé plusieurs. */
export function readMemberRow(prisma: MemberPrisma, { communityId, userId }: MemberPair): Promise<MemberRow | null> {
  return prisma.communityMember.findFirst({
    where: { communityId, userId },
    orderBy: [activeMembersFirst, { id: 'asc' }],
    include: MEMBER_WITH_USER
  });
}

/** Le premier retour trouve la ligne partie et y met son rôle ; un retour simultané rend celle qu'il a écrite. */
async function reactivate(prisma: MemberPrisma, pair: MemberPair, id: string, entry: MemberEntry): Promise<MemberWrite> {
  try {
    const member = await withRetry(() =>
      prisma.communityMember.update({
        where: { id, ...departedMembers },
        data: { ...entry, ...memberReturn(), joinedAt: new Date() },
        include: MEMBER_WITH_USER
      })
    );
    return { member, entered: true };
  } catch (error) {
    if (!isMemberAlreadyBack(error)) throw error;
    const winner = await readMemberRow(prisma, pair);
    if (!winner || !memberIsActive(winner)) throw error;
    return { member: winner, entered: false };
  }
}

/**
 * Fait entrer la personne, sur la ligne que `readMemberRow` a rendue s'il y en a une (#5760).
 * `entered: false` : une entrée simultanée l'a déjà écrite, et ses suites sont parties avec elle.
 */
export async function writeMemberEntry(
  prisma: MemberPrisma,
  pair: MemberPair,
  left: { readonly id: string } | null,
  entry: MemberEntry
): Promise<MemberWrite> {
  if (left) return reactivate(prisma, pair, left.id, entry);

  try {
    const member = await withRetry(() =>
      prisma.communityMember.create({
        data: { id: communityMemberId(pair), communityId: pair.communityId, userId: pair.userId, ...entry },
        include: MEMBER_WITH_USER
      })
    );
    return { member, entered: true };
  } catch (error) {
    if (!isMemberAlreadyWritten(error)) throw error;
    const winner = await readMemberRow(prisma, pair);
    if (!winner) throw error;
    if (memberIsActive(winner)) return { member: winner, entered: false };
    return reactivate(prisma, pair, winner.id, entry);
  }
}

/**
 * Plusieurs premières entrées d'un coup, celles qu'ouvre un salon. Une entrée simultanée fait
 * refuser le lot ENTIER ; chaque ligne se rejoue alors seule, et celle déjà écrite reste telle
 * quelle. Rend les entrées faites ICI : les autres ont été annoncées par la porte qui les a faites.
 */
export async function createMemberRows<Entrant extends { readonly userId: string; readonly role: string }>(
  prisma: MemberPrisma,
  communityId: string,
  entrants: readonly Entrant[]
): Promise<readonly Entrant[]> {
  const rowOf = ({ userId, role }: Entrant) => ({ id: communityMemberId({ communityId, userId }), communityId, userId, role });
  try {
    await prisma.communityMember.createMany({ data: entrants.map(rowOf) });
    return entrants;
  } catch (error) {
    if (!isMemberAlreadyWritten(error)) throw error;
    const entered: Entrant[] = [];
    for (const entrant of entrants) {
      const written = await prisma.communityMember.create({ data: rowOf(entrant) }).then(() => true, (refusal: unknown) => {
        if (isMemberAlreadyWritten(refusal)) return false;
        noteEntriesBefore(refusal, entered.map(({ userId }) => userId));
        throw refusal;
      });
      if (written) entered.push(entrant);
    }
    return entered;
  }
}
