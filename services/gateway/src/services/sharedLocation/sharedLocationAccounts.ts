/**
 * L'ÉTAT DES COMPTES QUE LE PARTAGE TEMPORAIRE RELIT à chaque émission (#16980, #19203) : qui peut
 * encore émettre ou recevoir, qui est en fantôme global, et — depuis #25222 — à qui le fantôme ne
 * cache rien : le Sang qui tient le verrou, jugé par `globalGhostSparedAmong`, le juge unique.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { globalGhostSparedAmong, type VeilDb } from '../bloodLocation/bloodLocationVeil';
import { PAIR_PERSON_SELECT, pairPersonOf, type PairAccessDb, type PairPerson } from '../relations/pairAccess';

export type SharedLocationAccountsDb = PairAccessDb & VeilDb & Pick<PrismaClient, 'user'>;

export type AccountStates = {
  /** Le compte peut-il encore émettre ou recevoir ? Un compte désactivé ou supprimé, non. */
  readonly usable: ReadonlySet<string>;
  /** Le compte est-il en fantôme global (#19203) ? Il ne sert sa position qu'au Sang qui tient le verrou, et lit toujours. */
  readonly ghost: ReadonlySet<string>;
};

type AccountRow = {
  readonly id: string;
  readonly isActive: boolean;
  readonly deactivatedAt: Date | null;
  readonly deletedAt: Date | null;
  readonly locationGhostAt: Date | null;
};

const statesOf = (rows: readonly AccountRow[]): AccountStates => ({
  usable: new Set(rows.filter((row) => row.isActive !== false && !row.deactivatedAt && !row.deletedAt).map((row) => row.id)),
  ghost: new Set(rows.filter((row) => row.locationGhostAt != null).map((row) => row.id)),
});

export async function accountStates(prisma: SharedLocationAccountsDb, ids: readonly string[]): Promise<AccountStates> {
  const rows = await prisma.user.findMany({
    where: { id: { in: [...new Set(ids)] } },
    select: { id: true, isActive: true, deactivatedAt: true, deletedAt: true, locationGhostAt: true },
  });
  return statesOf(rows);
}

/** Les mêmes états, et les personnes que la loi juge pour ce même éventail, en UNE lecture (#26479). La loi garde son verdict, plus strict. */
export async function accountStatesForLaw(
  prisma: SharedLocationAccountsDb,
  ids: readonly string[],
  now: Date,
): Promise<{ readonly states: AccountStates; readonly people: ReadonlyMap<string, PairPerson> }> {
  const rows = await prisma.user.findMany({
    where: { id: { in: [...new Set(ids)] } },
    select: { ...PAIR_PERSON_SELECT, locationGhostAt: true },
  });
  return { states: statesOf(rows), people: new Map(rows.map((row) => [row.id, pairPersonOf(row, now)])) };
}

/** Les paires, en minuscules, que le fantôme global n'atteint pas. Lu sans condition sur le fantôme. */
export type GhostSpared = ReadonlySet<string>;

export async function ghostSparedPairs(
  prisma: SharedLocationAccountsDb,
  params: { readonly subjectId: string; readonly subjectIs: 'owner' | 'reader'; readonly otherIds: readonly string[] },
): Promise<GhostSpared> {
  const spared = await globalGhostSparedAmong(prisma, params);
  return new Set([...spared].map((id) => id.toLowerCase()));
}

/** L'émetteur sert-il sa position à cette paire ? Utilisable, et hors fantôme ou face au Sang qui tient le verrou (`spared`). */
export const emittingTo = (accounts: AccountStates, emitterId: string, spared: boolean): boolean =>
  accounts.usable.has(emitterId) && (!accounts.ghost.has(emitterId) || spared);
