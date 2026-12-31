/**
 * L'ÉCRIVAIN UNIQUE du lien entre deux personnes (#13926).
 *
 * Trois sites écrivent « accepté » (l'acceptation d'une demande, l'affiliation,
 * le rattrapage) : ils passent tous par `userRelationWriter`. Les témoins
 * lisent l'ÉTAT de la paire après coup, dans un double qui refuse un second
 * exemplaire de la paire (P2002) et honore le `where` de la mise à jour.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import {
  backfillFriendship,
  lowerGrant,
  recordAcquaintance,
  recordFriendship,
  recordLevel,
  resetFriendship,
} from '../../../../services/relations/userRelationWriter';
import { relationStore } from '../../../helpers/user-relation-store';

const LOW = '5f0000000000000000000001';
const HIGH = '5f0000000000000000000002';
const NOW = new Date('2026-10-31T10:00:00Z');
const LATER = new Date('2026-11-05T10:00:00Z');

const relation = (overrides: Record<string, unknown> = {}) => ({
  id: 'aa0000000000000000000099',
  userLowId: LOW,
  userHighId: HIGH,
  grantedByLow: 'FRIEND',
  grantedByHigh: 'FRIEND',
  levelSince: new Date('2026-09-01T00:00:00Z'),
  origin: 'backfill-friend',
  transitions: [],
  ...overrides,
});

describe('recordFriendship — une demande acceptée se lit FRIEND des deux côtés', () => {
  it('crée la paire FRIEND/FRIEND, dans l’ordre low/high quel que soit l’ordre d’appel', async () => {
    const store = relationStore();
    const outcome = await recordFriendship(store.prisma, { userA: HIGH, userB: LOW, origin: 'request', at: NOW });

    expect(outcome).toBe('created');
    expect(store.relations()).toHaveLength(1);
    expect(store.relations()[0]).toMatchObject({
      userLowId: LOW, userHighId: HIGH, grantedByLow: 'FRIEND', grantedByHigh: 'FRIEND', origin: 'request', levelSince: NOW,
    });
  });

  it('grave l’historique du passage PUBLIC → FRIEND, un par côté, avec l’auteur de chaque accord', async () => {
    const store = relationStore();
    await recordFriendship(store.prisma, { userA: LOW, userB: HIGH, origin: 'request', at: NOW });

    expect(store.relations()[0].transitions).toEqual([
      { actorId: LOW, from: 'PUBLIC', to: 'FRIEND', at: NOW, cause: 'explicit' },
      { actorId: HIGH, from: 'PUBLIC', to: 'FRIEND', at: NOW, cause: 'explicit' },
    ]);
  });

  it('rejouée, ne change rien : même état, aucun passage de plus', async () => {
    const store = relationStore();
    await recordFriendship(store.prisma, { userA: LOW, userB: HIGH, origin: 'request', at: NOW });
    const once = store.relations();

    const outcome = await recordFriendship(store.prisma, { userA: HIGH, userB: LOW, origin: 'request', at: LATER });

    expect(outcome).toBe('unchanged');
    expect(store.relations()).toEqual(once);
  });

  it('ne baisse JAMAIS un accord déjà monté (aucune rétrogradation rétroactive)', async () => {
    const store = relationStore({ relations: [relation({ grantedByLow: 'BLOOD', grantedByHigh: 'CLOSE' })] });

    const outcome = await recordFriendship(store.prisma, { userA: LOW, userB: HIGH, origin: 'request', at: LATER });

    expect(outcome).toBe('unchanged');
    expect(store.relations()[0]).toMatchObject({ grantedByLow: 'BLOOD', grantedByHigh: 'CLOSE' });
  });

  it('relève seulement le côté en dessous de FRIEND et date le nouveau niveau effectif', async () => {
    const store = relationStore({
      relations: [relation({ grantedByLow: 'CLOSE', grantedByHigh: 'ACQUAINTANCE', origin: 'auto-acquaintance' })],
    });

    const outcome = await recordFriendship(store.prisma, { userA: LOW, userB: HIGH, origin: 'request', at: LATER });

    expect(outcome).toBe('raised');
    const [row] = store.relations();
    expect(row).toMatchObject({ grantedByLow: 'CLOSE', grantedByHigh: 'FRIEND', levelSince: LATER, origin: 'auto-acquaintance' });
    expect(row.transitions).toEqual([{ actorId: HIGH, from: 'ACQUAINTANCE', to: 'FRIEND', at: LATER, cause: 'explicit' }]);
  });

  it('relit une valeur stockée illisible comme PUBLIC et la relève', async () => {
    const store = relationStore({ relations: [relation({ grantedByLow: 'MARTIAN', grantedByHigh: undefined })] });

    await recordFriendship(store.prisma, { userA: LOW, userB: HIGH, origin: 'request', at: LATER });

    expect(store.relations()[0]).toMatchObject({ grantedByLow: 'FRIEND', grantedByHigh: 'FRIEND' });
  });

  it('refuse un lien d’une personne avec elle-même, sans rien écrire', async () => {
    const store = relationStore();
    const outcome = await recordFriendship(store.prisma, { userA: LOW, userB: LOW, origin: 'request', at: NOW });

    expect(outcome).toBe('ignored');
    expect(store.relations()).toEqual([]);
  });

  it('survit à une course : si l’autre écrivain crée la paire entre la lecture et la création, il reprend sur la ligne existante', async () => {
    const store = relationStore();
    const racing = {
      userRelation: {
        ...store.prisma.userRelation,
        findUnique: (async () => {
          racing.userRelation.findUnique = store.prisma.userRelation.findUnique as never;
          await store.prisma.userRelation.create({
            data: { userLowId: LOW, userHighId: HIGH, grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE', origin: 'auto-acquaintance' },
          });
          return null;
        }) as never,
      },
    };

    const outcome = await recordFriendship(racing, { userA: LOW, userB: HIGH, origin: 'request', at: NOW });

    expect(outcome).toBe('raised');
    expect(store.relations()).toHaveLength(1);
    expect(store.relations()[0]).toMatchObject({ grantedByLow: 'FRIEND', grantedByHigh: 'FRIEND' });
  });
});

describe('resetFriendship — la rupture ramène les deux accords à PUBLIC, en silence', () => {
  it('abaisse les deux accords, date le niveau et garde la baisse dans l’historique', async () => {
    const store = relationStore({ relations: [relation({ grantedByLow: 'CLOSE', grantedByHigh: 'FRIEND' })] });

    const outcome = await resetFriendship(store.prisma, { userA: LOW, userB: HIGH, at: LATER });

    expect(outcome).toBe('reset');
    const [row] = store.relations();
    expect(row).toMatchObject({ grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC', levelSince: LATER });
    expect(row.transitions).toEqual([
      { actorId: LOW, from: 'CLOSE', to: 'PUBLIC', at: LATER, cause: 'explicit' },
      { actorId: HIGH, from: 'FRIEND', to: 'PUBLIC', at: LATER, cause: 'explicit' },
    ]);
  });

  it('ne fait rien quand la paire n’a pas de ligne', async () => {
    const store = relationStore();
    expect(await resetFriendship(store.prisma, { userA: LOW, userB: HIGH, at: LATER })).toBe('unchanged');
    expect(store.relations()).toEqual([]);
  });

  it('ne fait rien quand la paire est déjà à PUBLIC des deux côtés', async () => {
    const store = relationStore({ relations: [relation({ grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC', transitions: [] })] });
    expect(await resetFriendship(store.prisma, { userA: LOW, userB: HIGH, at: LATER })).toBe('unchanged');
    expect(store.relations()[0].transitions).toEqual([]);
  });
});

describe('backfillFriendship — le rattrapage relève à FRIEND sans jamais baisser ni défaire une baisse', () => {
  it('crée FRIEND/FRIEND avec l’origine du rattrapage, daté de l’acceptation d’origine', async () => {
    const store = relationStore();
    const outcome = await backfillFriendship(store.prisma, { userA: HIGH, userB: LOW, acceptedAt: NOW, now: LATER });

    expect(outcome).toBe('created');
    expect(store.relations()[0]).toMatchObject({ origin: 'backfill-friend', levelSince: NOW, grantedByLow: 'FRIEND', grantedByHigh: 'FRIEND' });
  });

  it('laisse intacte une ligne déjà plus haute', async () => {
    const store = relationStore({ relations: [relation({ grantedByLow: 'BLOOD', grantedByHigh: 'CLOSE' })] });

    expect(await backfillFriendship(store.prisma, { userA: LOW, userB: HIGH, acceptedAt: NOW, now: LATER })).toBe('unchanged');
    expect(store.relations()[0]).toMatchObject({ grantedByLow: 'BLOOD', grantedByHigh: 'CLOSE', transitions: [] });
  });

  it('relève à FRIEND une ligne née sous FRIEND sans baisse gravée : une demande acceptée se lit FRIEND', async () => {
    const store = relationStore({
      relations: [relation({
        grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE', origin: 'auto-acquaintance',
        transitions: [
          { actorId: LOW, from: 'PUBLIC', to: 'ACQUAINTANCE', at: NOW },
          { actorId: HIGH, from: 'PUBLIC', to: 'ACQUAINTANCE', at: NOW },
        ],
      })],
    });

    expect(await backfillFriendship(store.prisma, { userA: LOW, userB: HIGH, acceptedAt: LATER, now: LATER })).toBe('raised');
    expect(store.relations()[0]).toMatchObject({
      grantedByLow: 'FRIEND', grantedByHigh: 'FRIEND', origin: 'auto-acquaintance', levelSince: LATER,
    });
    expect(store.relations()[0].transitions).toHaveLength(4);
  });

  it('respecte une baisse gravée APRÈS l’acceptation : le rattrapage ne défait pas un choix de la personne', async () => {
    const lowered = relation({
      grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'FRIEND',
      transitions: [{ actorId: LOW, from: 'FRIEND', to: 'ACQUAINTANCE', at: LATER }],
    });
    const store = relationStore({ relations: [lowered] });

    expect(await backfillFriendship(store.prisma, { userA: LOW, userB: HIGH, acceptedAt: NOW, now: LATER })).toBe('unchanged');
    expect(store.relations()[0]).toMatchObject({ grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'FRIEND' });
    expect(store.relations()[0].transitions).toHaveLength(1);
  });

  it('relève à FRIEND une paire dont la baisse PRÉCÈDE l’acceptation : l’amitié renouée dont l’écriture du lien a échoué se rattrape', async () => {
    const brokenThenRenewed = relation({
      grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC',
      transitions: [
        { actorId: LOW, from: 'FRIEND', to: 'PUBLIC', at: NOW },
        { actorId: HIGH, from: 'FRIEND', to: 'PUBLIC', at: NOW },
      ],
    });
    const store = relationStore({ relations: [brokenThenRenewed] });

    expect(await backfillFriendship(store.prisma, { userA: LOW, userB: HIGH, acceptedAt: LATER, now: LATER })).toBe('raised');
    expect(store.relations()[0]).toMatchObject({ grantedByLow: 'FRIEND', grantedByHigh: 'FRIEND', levelSince: LATER });
  });

  it('sans date d’acceptation connue, la baisse gravée l’emporte (fail-closed)', async () => {
    const lowered = relation({
      grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC',
      transitions: [{ actorId: LOW, from: 'FRIEND', to: 'PUBLIC', at: NOW }],
    });
    const store = relationStore({ relations: [lowered] });

    expect(await backfillFriendship(store.prisma, { userA: LOW, userB: HIGH, acceptedAt: null, now: LATER })).toBe('unchanged');
    expect(store.relations()[0]).toMatchObject({ grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC' });
  });

  it('perd la course (P2002) et reprend sur la ligne gagnante sans la doubler', async () => {
    const store = relationStore({ relations: [relation()] });
    let first = true;
    const blindOnce = {
      userRelation: {
        ...store.prisma.userRelation,
        findUnique: (async (args: Parameters<typeof store.prisma.userRelation.findUnique>[0]) => {
          if (first) { first = false; return null; }
          return store.prisma.userRelation.findUnique(args);
        }) as never,
      },
    };

    expect(await backfillFriendship(blindOnce, { userA: LOW, userB: HIGH, acceptedAt: NOW, now: LATER })).toBe('unchanged');
    expect(store.relations()).toHaveLength(1);
  });
});

describe('compaction à l’écriture (#14405) — l’historique stocké reste borné', () => {
  const day = (n: number) => new Date(`2026-10-0${n}T10:00:00Z`);
  const passage = (actorId: string, from: string, to: string, at: Date) => ({ actorId, from, to, at, cause: 'explicit' as const });

  /** Deux allers-retours FRIEND → PUBLIC : après compaction, premières montées + dernières baisses seulement. */
  const dropTwice = async (store: ReturnType<typeof relationStore>) => {
    await recordFriendship(store.prisma, { userA: LOW, userB: HIGH, origin: 'request', at: day(1) });
    await resetFriendship(store.prisma, { userA: LOW, userB: HIGH, at: day(2) });
    await recordFriendship(store.prisma, { userA: LOW, userB: HIGH, origin: 'request', at: day(3) });
    await resetFriendship(store.prisma, { userA: LOW, userB: HIGH, at: day(4) });
  };

  it('huit déplacements : 8 passages gardés, pas 16 — premières montées par niveau et dernière baisse', async () => {
    const store = relationStore();
    await recordFriendship(store.prisma, { userA: LOW, userB: HIGH, origin: 'request', at: day(1) });
    await resetFriendship(store.prisma, { userA: LOW, userB: HIGH, at: day(2) });
    await recordFriendship(store.prisma, { userA: LOW, userB: HIGH, origin: 'request', at: day(3) });
    await resetFriendship(store.prisma, { userA: LOW, userB: HIGH, at: day(4) });
    await recordLevel(store.prisma, { userA: LOW, userB: HIGH, level: 'CLOSE', origin: 'request', at: day(5) });
    await resetFriendship(store.prisma, { userA: LOW, userB: HIGH, at: day(6) });
    await recordLevel(store.prisma, { userA: LOW, userB: HIGH, level: 'BLOOD', origin: 'request', at: day(7) });
    await resetFriendship(store.prisma, { userA: LOW, userB: HIGH, at: day(8) });

    expect(store.relations()[0].transitions).toEqual([
      passage(LOW, 'PUBLIC', 'FRIEND', day(1)), passage(HIGH, 'PUBLIC', 'FRIEND', day(1)),
      passage(LOW, 'PUBLIC', 'CLOSE', day(5)), passage(HIGH, 'PUBLIC', 'CLOSE', day(5)),
      passage(LOW, 'PUBLIC', 'BLOOD', day(7)), passage(HIGH, 'PUBLIC', 'BLOOD', day(7)),
      passage(LOW, 'BLOOD', 'PUBLIC', day(8)), passage(HIGH, 'BLOOD', 'PUBLIC', day(8)),
    ]);
  });

  it('une seule personne baisse deux fois : seule sa dernière baisse est gardée, l’autre ne bouge pas', async () => {
    const store = relationStore();
    await recordFriendship(store.prisma, { userA: LOW, userB: HIGH, origin: 'request', at: day(1) });
    await lowerGrant(store.prisma, { actorId: LOW, otherId: HIGH, level: 'ACQUAINTANCE', at: day(2), cooldownUntil: new Date('2026-11-02T10:00:00Z') });
    await recordLevel(store.prisma, { userA: LOW, userB: HIGH, level: 'FRIEND', origin: 'request', at: day(3) });
    await lowerGrant(store.prisma, { actorId: LOW, otherId: HIGH, level: 'PUBLIC', at: day(4), cooldownUntil: new Date('2026-11-04T10:00:00Z') });

    expect(store.relations()[0].transitions).toEqual([
      passage(LOW, 'PUBLIC', 'FRIEND', day(1)),
      passage(HIGH, 'PUBLIC', 'FRIEND', day(1)),
      passage(LOW, 'FRIEND', 'PUBLIC', day(4)),
    ]);
  });

  it('après une baisse compactée, backfillFriendship bloque quand la dernière baisse suit l’acceptation', async () => {
    const store = relationStore();
    await dropTwice(store);
    expect(store.relations()[0].transitions).toHaveLength(4);

    expect(await backfillFriendship(store.prisma, { userA: LOW, userB: HIGH, acceptedAt: day(3), now: day(4) })).toBe('unchanged');
    expect(store.relations()[0]).toMatchObject({ grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC' });
    expect(store.relations()[0].transitions).toHaveLength(4);
  });

  it('après une baisse compactée, backfillFriendship relève quand la dernière baisse précède l’acceptation', async () => {
    const store = relationStore();
    await dropTwice(store);

    expect(await backfillFriendship(store.prisma, { userA: LOW, userB: HIGH, acceptedAt: day(5), now: day(5) })).toBe('raised');
    expect(store.relations()[0]).toMatchObject({ grantedByLow: 'FRIEND', grantedByHigh: 'FRIEND' });
    expect(store.relations()[0].transitions).toHaveLength(6);
    expect(store.relations()[0].transitions).toContainEqual(passage(LOW, 'FRIEND', 'PUBLIC', day(4)));
  });

  it('après une baisse compactée, recordAcquaintance refuse : la sortie ne renaît pas toute seule', async () => {
    const store = relationStore();
    await dropTwice(store);

    expect(await recordAcquaintance(store.prisma, { userA: LOW, userB: HIGH, at: day(5) })).toBe('unchanged');
    expect(store.relations()[0]).toMatchObject({ grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC' });
    expect(store.relations()[0].transitions).toHaveLength(4);
  });
});
