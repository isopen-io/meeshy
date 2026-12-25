import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { isGlobalAdmin, isPlatformTeam } from '@meeshy/shared/types/role-types';
import { PRESENCE_IDLE_WINDOW_MS } from '@meeshy/shared/utils/user-presence';
import { amisPresentsOuPasses } from '../services/friendship';
import type { PresenceViewer } from '../services/PresenceVisibilityService';
import { readByIds } from '../utils/read-by-ids';

export type PresenceSnapshotEntry = {
  readonly userId: string;
  readonly username: string;
  readonly isOnline: boolean;
  readonly lastActiveAt: Date | null;
};

export type PresenceSnapshotDeps = {
  readonly prisma: Pick<PrismaClient, 'user' | 'participant' | 'userRelation' | 'friendRequest'>;
  /** Les comptes de l'équipe, administrateurs compris : lus pour un lecteur de l'équipe seulement. */
  readonly teamIds: () => Promise<readonly string[]>;
  readonly connected: () => Iterable<{ readonly id: string; readonly isAnonymous: boolean }>;
  /** `User.id` d'un inscrit, `Participant.id` d'un invité de lien. */
  readonly isPresent: (key: string) => boolean;
};

const ACCOUNT = { id: true, username: true, lastActiveAt: true } as const;
const GUEST = { id: true, displayName: true, lastActiveAt: true } as const;
const LIVING_GUEST = { type: 'anonymous', isActive: true } as const;

/**
 * Les CANDIDATS de `presence:snapshot`, à l'état brut : l'appelant fait juger chacun par la loi de
 * présence avant d'émettre. Partir des salons du lecteur lisait la plateforme entière (le salon global
 * contient tous les comptes) ; on part de ses liens, et le coût suit le nombre d'amis.
 *
 * Une amitié défaite reste candidate : la loi la rend hors ligne, ce qui efface chez le lecteur une
 * pastille dont il aurait manqué le retrait. Un administrateur, qui voit tout le monde, reçoit ceux qui
 * ont une pastille : connectés ici, ou actifs depuis moins de cinq minutes.
 */
export async function presenceSnapshotEntries(
  deps: PresenceSnapshotDeps,
  viewer: PresenceViewer,
): Promise<PresenceSnapshotEntry[]> {
  if (!viewer) return [];
  const { prisma } = deps;
  const seesEveryone = isGlobalAdmin(viewer.role);
  const connected = seesEveryone ? [...deps.connected()] : [];
  const idsOf = (anonymous: boolean): string[] => connected.filter((one) => one.isAnonymous === anonymous).map((one) => one.id);

  const [friends, team] = await Promise.all([
    amisPresentsOuPasses(prisma, viewer.userId),
    isPlatformTeam(viewer.role) ? deps.teamIds() : [],
  ]);
  const accountIds = [...new Set([...friends, ...team, ...idsOf(false)])].filter((id) => id !== viewer.userId);
  const lastActiveAt = { gte: new Date(Date.now() - PRESENCE_IDLE_WINDOW_MS) };

  const [accounts, recentAccounts, guests, recentGuests] = await Promise.all([
    readByIds(accountIds, (ids) => prisma.user.findMany({ where: { id: { in: ids } }, select: ACCOUNT })),
    seesEveryone ? prisma.user.findMany({ where: { lastActiveAt }, select: ACCOUNT }) : [],
    readByIds(idsOf(true), (ids) => prisma.participant.findMany({ where: { id: { in: ids }, ...LIVING_GUEST }, select: GUEST })),
    seesEveryone ? prisma.participant.findMany({ where: { ...LIVING_GUEST, lastActiveAt }, select: GUEST }) : [],
  ]);

  const people = [
    ...[...accounts, ...recentAccounts].map((row) => ({ userId: row.id, username: row.username, lastActiveAt: row.lastActiveAt })),
    ...[...guests, ...recentGuests].map((row) => ({ userId: row.id, username: row.displayName, lastActiveAt: row.lastActiveAt })),
  ].filter((person) => person.userId !== viewer.userId);

  return [...new Map(people.map((person) => [person.userId, person])).values()].map((person) => ({
    ...person,
    isOnline: deps.isPresent(person.userId),
    lastActiveAt: person.lastActiveAt ?? null,
  }));
}
