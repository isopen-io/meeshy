/**
 * Les CANDIDATS de l'instantané de présence (#26459) : seulement les identités que la loi peut montrer
 * au lecteur, plus ses anciennes amitiés. Jamais la population de ses salons : le salon global contient
 * tous les comptes, et la loi rendait « hors ligne » pour presque tous.
 */
import { describe, it, expect, jest } from '@jest/globals';
import { presenceSnapshotEntries, type PresenceSnapshotDeps } from '../presenceSnapshotEntries';
import { matchesMongoWhere, type MongoDocument } from '../../__tests__/helpers/mongo-where';
import type { PresenceViewer } from '../../services/PresenceVisibilityService';

const id = (n: number): string => n.toString(16).padStart(24, '0');
const VIEWER = id(1);
const now = Date.now();
const minutesAgo = (n: number): Date => new Date(now - n * 60_000);

const user = (n: number, lastActiveAt: Date | null = minutesAgo(60)): MongoDocument => ({ id: id(n), username: `u${n}`, lastActiveAt });
const guest = (n: number, over: MongoDocument = {}): MongoDocument =>
  ({ id: id(n), type: 'anonymous', isActive: true, displayName: `Invité ${n}`, lastActiveAt: minutesAgo(60), ...over });
const friendship = (n: number, over: MongoDocument = {}): MongoDocument =>
  ({ id: `rel-${n}`, userLowId: VIEWER, userHighId: id(n), grantedByLow: 'FRIEND', grantedByHigh: 'FRIEND', transitions: [], ...over });

const table = (rows: readonly MongoDocument[]) => jest.fn(async (args: { where: MongoDocument; take?: number }) =>
  rows.filter((row) => matchesMongoWhere(row, args.where)).slice(0, args.take));

function world(over: {
  users?: readonly MongoDocument[]; guests?: readonly MongoDocument[]; relations?: readonly MongoDocument[];
  connected?: ReadonlyArray<{ id: string; isAnonymous: boolean }>; team?: readonly string[];
} = {}) {
  const userRead = table(over.users ?? Array.from({ length: 300 }, (_, n) => user(n + 1)));
  const participantRead = table(over.guests ?? []);
  const connected = over.connected ?? [];
  const teamIds = jest.fn(async () => over.team ?? []);
  const deps = {
    prisma: {
      user: { findMany: userRead },
      participant: { findMany: participantRead },
      userRelation: { findMany: table(over.relations ?? []) },
      friendRequest: { findMany: table([]) },
    },
    teamIds,
    connected: () => connected,
    isPresent: (key: string) => connected.some((one) => one.id === key),
  } as unknown as PresenceSnapshotDeps;
  return { deps, userRead, participantRead, teamIds };
}

const as = (role: string): PresenceViewer => ({ userId: VIEWER, role });
const names = (entries: ReadonlyArray<{ username: string }>): string[] => entries.map((e) => e.username).sort();

describe('presenceSnapshotEntries', () => {
  it('un lecteur ordinaire : ses 2 amis, sur 300 comptes et 50 connectés, sans lire un seul participant', async () => {
    const w = world({
      relations: [friendship(20), friendship(30)],
      connected: Array.from({ length: 50 }, (_, n) => ({ id: id(n + 1), isAnonymous: false })),
    });

    const entries = await presenceSnapshotEntries(w.deps, as('USER'));

    expect(entries).toEqual([
      { userId: id(20), username: 'u20', isOnline: true, lastActiveAt: expect.any(Date) },
      { userId: id(30), username: 'u30', isOnline: true, lastActiveAt: expect.any(Date) },
    ]);
    expect(w.userRead.mock.calls.map(([args]) => args.where)).toEqual([{ id: { in: [id(20), id(30)] } }]);
    expect(w.participantRead).not.toHaveBeenCalled();
    expect(w.teamIds).not.toHaveBeenCalled();
  });

  it('une amitié défaite reste candidate : la loi la dira hors ligne, ce qui rattrape un retrait manqué', async () => {
    const w = world({ relations: [friendship(20, { grantedByLow: 'PUBLIC', transitions: [{ from: 'FRIEND', to: 'PUBLIC' }] })] });
    expect(names(await presenceSnapshotEntries(w.deps, as('USER')))).toEqual(['u20']);
  });

  it.each(['MODERATOR', 'ANALYST', 'AUDIT'])('%s : ses amis et l’équipe, sans la population connectée', async (role) => {
    const w = world({ relations: [friendship(20)], team: [id(2), id(3), VIEWER], connected: [{ id: id(40), isAnonymous: false }] });
    expect(names(await presenceSnapshotEntries(w.deps, as(role)))).toEqual(['u2', 'u20', 'u3']);
    expect(w.participantRead).not.toHaveBeenCalled();
  });

  it.each(['ADMIN', 'BIGBOSS'])('%s : tous ceux qui ont une pastille, connectés ou actifs depuis moins de 5 minutes, invités compris', async (role) => {
    const w = world({
      users: [user(1, minutesAgo(0)), user(20), user(40), user(41, minutesAgo(4)), user(42, minutesAgo(6)), user(43, null)],
      guests: [guest(60), guest(61, { lastActiveAt: minutesAgo(2) }), guest(62), guest(63, { isActive: false, lastActiveAt: minutesAgo(1) }),
        guest(64, { type: 'user', lastActiveAt: minutesAgo(1) })],
      relations: [friendship(20)],
      connected: [{ id: VIEWER, isAnonymous: false }, { id: id(40), isAnonymous: false }, { id: id(60), isAnonymous: true }],
    });

    const entries = await presenceSnapshotEntries(w.deps, as(role));

    expect(names(entries)).toEqual(['Invité 60', 'Invité 61', 'u20', 'u40', 'u41']);
    expect(entries.filter((e) => e.isOnline).map((e) => e.userId).sort()).toEqual([id(40), id(60)]);
  });

  it('un compte à la fois ami, collègue, connecté et actif ne sort qu’une fois', async () => {
    const w = world({ users: [user(20, minutesAgo(1))], relations: [friendship(20)], team: [id(20)], connected: [{ id: id(20), isAnonymous: false }] });
    expect(await presenceSnapshotEntries(w.deps, as('ADMIN'))).toHaveLength(1);
  });

  it('sans lecteur (invité de lien, compte introuvable) : rien, et aucune lecture', async () => {
    const w = world({ connected: [{ id: id(40), isAnonymous: false }] });
    await expect(presenceSnapshotEntries(w.deps, null)).resolves.toEqual([]);
    expect(w.userRead).not.toHaveBeenCalled();
    expect(w.participantRead).not.toHaveBeenCalled();
  });

  it('250 amis se lisent en 3 paquets : le coût d’une liste croît plus vite qu’elle', async () => {
    const w = world({ relations: Array.from({ length: 250 }, (_, n) => friendship(n + 2)) });
    expect(await presenceSnapshotEntries(w.deps, as('USER'))).toHaveLength(250);
    const sizes = w.userRead.mock.calls.map(([args]) => (args.where as { id: { in: string[] } }).id.in.length);
    expect(sizes).toEqual([100, 100, 50]);
  });

  it('une lecture en panne lève : l’appelant n’émet rien plutôt qu’une liste incomplète', async () => {
    const w = world({ relations: [friendship(20)] });
    w.userRead.mockRejectedValue(new Error('mongo down') as never);
    await expect(presenceSnapshotEntries(w.deps, as('USER'))).rejects.toThrow('mongo down');
  });
});
