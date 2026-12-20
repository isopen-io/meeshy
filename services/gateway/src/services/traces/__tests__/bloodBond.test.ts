/**
 * « La configuration fantôme ne s'applique pas au Sang » (#25217) — le site
 * unique qui dit, pour un ancrage et des autres, envers lesquels le fantôme ne
 * vaut pas. Lien RÉEL seulement (jamais le privilège d'équipe), aucun blocage,
 * deux comptes utilisables. Un mineur du Sang subit les règles du Sang (#25223).
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { bloodBondedAmong } from '../bloodBond';
import { bloodBondWorld, sangRelation } from '../../../__tests__/helpers/blood-bond-world';

const READER = 'a1'.padEnd(24, '0');
const SANG = 'b2'.padEnd(24, '0');
const STRANGER = 'c3'.padEnd(24, '0');
const COLLEAGUE = 'd4'.padEnd(24, '0');

const ADULT = new Date('1990-01-01T00:00:00.000Z');
const MINOR = new Date('2013-06-01T00:00:00.000Z');

describe('bloodBondedAmong — envers qui le fantôme ne vaut pas (#25217)', () => {
  it('un Sang RÉEL, sans blocage, deux comptes utilisables : le fantôme ne vaut pas', async () => {
    const { prisma } = bloodBondWorld({
      users: [{ id: READER }, { id: SANG }, { id: STRANGER }],
      relations: [sangRelation(READER, SANG)],
    });
    const bonded = await bloodBondedAmong(prisma as never, { anchorUserId: READER, otherUserIds: [SANG, STRANGER] });
    expect([...bonded]).toEqual([SANG]);
  });

  it('deux comptes de l’ÉQUIPE sans lien réel : le fantôme vaut (le privilège d’équipe n’est pas un Sang)', async () => {
    const { prisma } = bloodBondWorld({ users: [{ id: READER, role: 'MODERATOR' }, { id: COLLEAGUE, role: 'ADMIN' }] });
    const bonded = await bloodBondedAmong(prisma as never, { anchorUserId: READER, otherUserIds: [COLLEAGUE] });
    expect(bonded.size).toBe(0);
  });

  it('un blocage, dans un sens comme dans l’autre, rend le fantôme', async () => {
    const blockedByReader = bloodBondWorld({
      users: [{ id: READER, blockedUserIds: [SANG] }, { id: SANG }],
      relations: [sangRelation(READER, SANG)],
    });
    const blockedBySang = bloodBondWorld({
      users: [{ id: READER }, { id: SANG, blockedUserIds: [READER] }],
      relations: [sangRelation(READER, SANG)],
    });
    for (const { prisma } of [blockedByReader, blockedBySang]) {
      const bonded = await bloodBondedAmong(prisma as never, { anchorUserId: READER, otherUserIds: [SANG] });
      expect(bonded.size).toBe(0);
    }
  });

  it('un compte inutilisable (désactivé, supprimé ou inactif), d’un côté ou de l’autre, rend le fantôme', async () => {
    const worlds = [
      bloodBondWorld({ users: [{ id: READER }, { id: SANG, deactivatedAt: new Date() }], relations: [sangRelation(READER, SANG)] }),
      bloodBondWorld({ users: [{ id: READER, deletedAt: new Date() }, { id: SANG }], relations: [sangRelation(READER, SANG)] }),
      bloodBondWorld({ users: [{ id: READER }, { id: SANG, isActive: false }], relations: [sangRelation(READER, SANG)] }),
    ];
    for (const { prisma } of worlds) {
      const bonded = await bloodBondedAmong(prisma as never, { anchorUserId: READER, otherUserIds: [SANG] });
      expect(bonded.size).toBe(0);
    }
  });

  it('un mineur du Sang est servi comme un adulte, dans les deux sens (#25223)', async () => {
    const { prisma } = bloodBondWorld({
      users: [{ id: READER, birthDate: ADULT }, { id: SANG, birthDate: MINOR }],
      relations: [sangRelation(READER, SANG)],
    });
    const fromAdult = await bloodBondedAmong(prisma as never, { anchorUserId: READER, otherUserIds: [SANG] });
    const fromMinor = await bloodBondedAmong(prisma as never, { anchorUserId: SANG, otherUserIds: [READER] });
    expect([...fromAdult]).toEqual([SANG]);
    expect([...fromMinor]).toEqual([READER]);
  });

  it('hors du Sang, un mineur et un adulte ne sont jamais liés : le bouclier des mineurs n’est pas levé ici', async () => {
    const { prisma } = bloodBondWorld({
      users: [{ id: READER, birthDate: ADULT }, { id: SANG, birthDate: MINOR }],
      relations: [sangRelation(READER, SANG, { grantedByLow: 'CLOSE', grantedByHigh: 'CLOSE' })],
    });
    const bonded = await bloodBondedAmong(prisma as never, { anchorUserId: READER, otherUserIds: [SANG] });
    expect(bonded.size).toBe(0);
  });

  it('le module ne lit aucune date de naissance : l’âge n’entre pas dans le lien', async () => {
    const { prisma } = bloodBondWorld({ users: [{ id: READER }, { id: SANG }], relations: [sangRelation(READER, SANG)] });
    await bloodBondedAmong(prisma as never, { anchorUserId: READER, otherUserIds: [SANG] });
    const selects = prisma.user.findMany.mock.calls.map(([args]) => Object.keys(args.select ?? {}));
    expect(selects.length).toBeGreaterThan(0);
    selects.forEach((keys) => expect(keys).not.toContain('birthDate'));
  });

  it('une lecture qui lève : ensemble VIDE, le fantôme s’applique', async () => {
    const { prisma } = bloodBondWorld({ users: [{ id: READER }, { id: SANG }], relations: [sangRelation(READER, SANG)] });
    const broken = { ...prisma, userRelation: { findMany: jest.fn(async () => Promise.reject(new Error('mongo down'))) } };
    const bonded = await bloodBondedAmong(broken as never, { anchorUserId: READER, otherUserIds: [SANG] });
    expect(bonded.size).toBe(0);
  });

  it('une table absente du client : ensemble VIDE, et aucune lecture déjà partie ne reste sans écouteur', async () => {
    const { prisma } = bloodBondWorld({ users: [{ id: READER }, { id: SANG }], relations: [sangRelation(READER, SANG)] });
    const orphaned: unknown[] = [];
    const listen = (reason: unknown) => orphaned.push(reason);
    process.on('unhandledRejection', listen);
    try {
      const bonded = await bloodBondedAmong({ ...prisma, user: undefined } as never, { anchorUserId: READER, otherUserIds: [SANG] });
      await new Promise((resolve) => setImmediate(resolve));
      expect(bonded.size).toBe(0);
      expect(orphaned).toEqual([]);
    } finally {
      process.off('unhandledRejection', listen);
    }
  });

  it('personne à juger, ou pas de compte à l’ancrage : AUCUNE lecture', async () => {
    const { prisma, levelReads } = bloodBondWorld({ users: [{ id: READER }, { id: SANG }], relations: [sangRelation(READER, SANG)] });
    await bloodBondedAmong(prisma as never, { anchorUserId: READER, otherUserIds: [] });
    await bloodBondedAmong(prisma as never, { anchorUserId: READER, otherUserIds: [READER] });
    await bloodBondedAmong(prisma as never, { anchorUserId: null, otherUserIds: [SANG] });
    expect(levelReads).not.toHaveBeenCalled();
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });
});
