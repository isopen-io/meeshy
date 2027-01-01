/**
 * #14606 — Connaissances automatiques nées sur une ligne `origin: 'request'`
 * avant #14464 : leurs passages n'ont pas de `cause`, et la règle héritée ne
 * les lit que sur `origin: 'auto-acquaintance'`. La preuve, hors de la ligne,
 * est le couple de notifications `relation_acquaintance` créées au passage
 * (`acquaintanceNotifier.ts`) : exactement une par destinataire de la paire,
 * `metadata.origin: 'auto-acquaintance'`, à l'instant du passage.
 *
 * Le rattrapage pose `cause: 'auto-acquaintance'` sur les deux seuls passages
 * prouvés — jamais sur une ligne sans preuve (une Connaissance acceptée a la
 * même forme, N2). `dryRun` compte sans écrire ; rejoué, il ne réécrit rien.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import {
  backfillRequestOriginAutoAcquaintances,
  stampProvedAutoAcquaintancePassages,
} from '../../../../services/relations/requestOriginAutoAcquaintanceBackfill';
import { isAutomaticAcquaintance } from '../../../../services/relations/userRelationWriter';

const LOW = '5f0000000000000000000001';
const HIGH = '5f0000000000000000000002';
const LOW2 = '5f0000000000000000000003';
const HIGH2 = '5f0000000000000000000004';
const at = (iso: string): Date => new Date(iso);
const RISE = '2026-10-05T03:00:00Z';

type Passage = {
  readonly actorId: string;
  readonly from: string;
  readonly to: string;
  readonly at?: Date | null;
  readonly cause?: string | null;
};

type Row = {
  id: string;
  userLowId: string;
  userHighId: string;
  grantedByLow: string;
  grantedByHigh: string;
  origin: string;
  transitions: Passage[];
};

type StoredNotification = {
  readonly id: string;
  readonly userId: string;
  readonly type: string;
  readonly metadata: unknown;
  readonly createdAt: Date;
};

const passage = (actorId: string, from: string, to: string, iso: string, cause?: string): Passage =>
  cause === undefined ? { actorId, from, to, at: at(iso) } : { actorId, from, to, at: at(iso), cause };

const rise = (iso: string = RISE, low: string = LOW, high: string = HIGH): Passage[] => [
  passage(low, 'PUBLIC', 'ACQUAINTANCE', iso),
  passage(high, 'PUBLIC', 'ACQUAINTANCE', iso),
];

const notificationsFor = (low: string, high: string, iso: string): StoredNotification[] => [
  notification(low, high, iso),
  notification(high, low, iso),
];

const row = (id: string, transitions: Passage[], overrides: Partial<Row> = {}): Row => ({
  id,
  userLowId: LOW,
  userHighId: HIGH,
  grantedByLow: 'ACQUAINTANCE',
  grantedByHigh: 'ACQUAINTANCE',
  origin: 'request',
  transitions: [...transitions],
  ...overrides,
});

let notifSeq = 0;
const notification = (
  recipientId: string,
  otherId: string,
  iso: string,
  overrides: { type?: string; metadata?: unknown } = {},
): StoredNotification => ({
  id: `nn${(notifSeq += 1).toString().padStart(20, '0')}`,
  userId: recipientId,
  type: overrides.type ?? 'relation_acquaintance',
  metadata:
    overrides.metadata === undefined
      ? { action: 'view_profile', userId: otherId, relationLevel: 'ACQUAINTANCE', origin: 'auto-acquaintance' }
      : overrides.metadata,
  createdAt: at(iso),
});

const provedNotifications = (): StoredNotification[] => [
  notification(LOW, HIGH, '2026-10-05T03:05:00Z'),
  notification(HIGH, LOW, '2026-10-05T03:06:00Z'),
];

const stamped = (transitions: Passage[]): Passage[] =>
  transitions.map((t) => (t.cause === undefined && t.to === 'ACQUAINTANCE' ? { ...t, cause: 'auto-acquaintance' } : t));

describe('stampProvedAutoAcquaintancePassages — preuve par les deux notifications', () => {
  it('paire prouvée : les deux passages sans cause reçoivent la cause, les autres passages sont intacts', () => {
    const transitions: Passage[] = [
      passage(HIGH, 'FRIEND', 'PUBLIC', '2026-10-02T10:00:00Z', 'explicit'),
      ...rise(),
    ];
    const result = stampProvedAutoAcquaintancePassages(row('aa0000000000000000000001', transitions), provedNotifications());

    expect(result).toEqual([
      passage(HIGH, 'FRIEND', 'PUBLIC', '2026-10-02T10:00:00Z', 'explicit'),
      passage(LOW, 'PUBLIC', 'ACQUAINTANCE', RISE, 'auto-acquaintance'),
      passage(HIGH, 'PUBLIC', 'ACQUAINTANCE', RISE, 'auto-acquaintance'),
    ]);
    expect(isAutomaticAcquaintance({ ...row('aa0000000000000000000001', result ?? []), transitions: result ?? [] } as never)).toBe(true);
  });

  it('notifications d’une autre paire partageant un membre : ignorées, la paire reste prouvée', () => {
    const withOtherPairs = [
      ...provedNotifications(),
      // LOW a aussi eu une Connaissance automatique avec LOW2 (Carol) : la
      // requête ramène ces notifications, elles ne sont pas la preuve de
      // LOW/HIGH et ne doivent pas faire basculer la ligne en non prouvée.
      notification(LOW, LOW2, '2026-10-05T03:07:00Z'),
      notification(LOW2, LOW, '2026-10-05T03:08:00Z'),
      notification(HIGH, LOW2, '2026-10-05T03:09:00Z'),
    ];
    const result = stampProvedAutoAcquaintancePassages(row('aa0000000000000000000001', rise()), withOtherPairs);

    expect(result).toEqual(stamped(rise()));
    expect(isAutomaticAcquaintance({ ...row('aa0000000000000000000001', result ?? []), transitions: result ?? [] } as never)).toBe(true);
  });

  it('paire prouvée mais suivie d’un passage causé : non prouvé, les derniers passages ne sont plus la montée', () => {
    const transitions: Passage[] = [
      ...rise(),
      passage(LOW, 'ACQUAINTANCE', 'FRIEND', '2026-10-06T10:00:00Z', 'explicit'),
    ];
    expect(stampProvedAutoAcquaintancePassages(row('aa0000000000000000000001', transitions), provedNotifications())).toBeNull();
  });

  it('une seule notification : non prouvé', () => {
    expect(stampProvedAutoAcquaintancePassages(row('aa0000000000000000000001', rise()), provedNotifications().slice(0, 1))).toBeNull();
  });

  it('les deux notifications pour le même destinataire : non prouvé', () => {
    const bothForLow = [notification(LOW, HIGH, '2026-10-05T03:05:00Z'), notification(LOW, HIGH, '2026-10-05T03:06:00Z')];
    expect(stampProvedAutoAcquaintancePassages(row('aa0000000000000000000001', rise()), bothForLow)).toBeNull();
  });

  it('mauvaise direction (metadata.userId = le destinataire lui-même) : non prouvé', () => {
    const wrong = [notification(LOW, HIGH, '2026-10-05T03:05:00Z'), notification(HIGH, HIGH, '2026-10-05T03:06:00Z')];
    expect(stampProvedAutoAcquaintancePassages(row('aa0000000000000000000001', rise()), wrong)).toBeNull();
  });

  it('métadonnée origin fausse : non prouvé', () => {
    const wrong = [
      notification(LOW, HIGH, '2026-10-05T03:05:00Z'),
      notification(HIGH, LOW, '2026-10-05T03:06:00Z', {
        metadata: { action: 'view_profile', userId: LOW, relationLevel: 'ACQUAINTANCE', origin: 'request' },
      }),
    ];
    expect(stampProvedAutoAcquaintancePassages(row('aa0000000000000000000001', rise()), wrong)).toBeNull();
  });

  it('métadonnée relationLevel fausse : non prouvé', () => {
    const wrong = [
      notification(LOW, HIGH, '2026-10-05T03:05:00Z'),
      notification(HIGH, LOW, '2026-10-05T03:06:00Z', {
        metadata: { action: 'view_profile', userId: LOW, relationLevel: 'FRIEND', origin: 'auto-acquaintance' },
      }),
    ];
    expect(stampProvedAutoAcquaintancePassages(row('aa0000000000000000000001', rise()), wrong)).toBeNull();
  });

  it('métadonnée absente ou non-objet, notification non-objet : non prouvé', () => {
    const target = row('aa0000000000000000000001', rise());
    expect(stampProvedAutoAcquaintancePassages(target, [notification(LOW, HIGH, '2026-10-05T03:05:00Z', { metadata: null }), provedNotifications()[1]])).toBeNull();
    expect(stampProvedAutoAcquaintancePassages(target, [notification(LOW, HIGH, '2026-10-05T03:05:00Z', { metadata: 'auto-acquaintance' }), provedNotifications()[1]])).toBeNull();
    expect(stampProvedAutoAcquaintancePassages(target, ['relation_acquaintance', provedNotifications()[1]])).toBeNull();
  });

  it('type de notification différent : non prouvé', () => {
    const wrong = [notification(LOW, HIGH, '2026-10-05T03:05:00Z', { type: 'relation_friend' }), provedNotifications()[1]];
    expect(stampProvedAutoAcquaintancePassages(row('aa0000000000000000000001', rise()), wrong)).toBeNull();
  });

  it('notification créée avant le passage : non prouvé', () => {
    const early = [notification(LOW, HIGH, '2026-10-05T02:59:00Z'), notification(HIGH, LOW, '2026-10-05T03:06:00Z')];
    expect(stampProvedAutoAcquaintancePassages(row('aa0000000000000000000001', rise()), early)).toBeNull();
  });

  it('notification créée après le passage suivant : non prouvé', () => {
    const transitions: Passage[] = [...rise(), passage(LOW, 'ACQUAINTANCE', 'PUBLIC', '2026-10-05T03:05:00Z', 'explicit')];
    const late = [notification(LOW, HIGH, '2026-10-05T03:10:00Z'), notification(HIGH, LOW, '2026-10-05T03:11:00Z')];
    expect(stampProvedAutoAcquaintancePassages(row('aa0000000000000000000001', transitions), late)).toBeNull();
  });

  it('un seul passage sans cause (un acteur) : non prouvé', () => {
    expect(stampProvedAutoAcquaintancePassages(row('aa0000000000000000000001', rise().slice(0, 1)), provedNotifications())).toBeNull();
  });

  it('les deux passages à des instants différents : non prouvé', () => {
    const transitions = [passage(LOW, 'PUBLIC', 'ACQUAINTANCE', RISE), passage(HIGH, 'PUBLIC', 'ACQUAINTANCE', '2026-10-05T04:00:00Z')];
    expect(stampProvedAutoAcquaintancePassages(row('aa0000000000000000000001', transitions), provedNotifications())).toBeNull();
  });

  it('montée depuis un niveau autre que PUBLIC : non prouvé', () => {
    const transitions = [passage(LOW, 'FRIEND', 'ACQUAINTANCE', RISE), passage(HIGH, 'FRIEND', 'ACQUAINTANCE', RISE)];
    expect(stampProvedAutoAcquaintancePassages(row('aa0000000000000000000001', transitions), provedNotifications())).toBeNull();
  });

  it('passage sans cause vers un autre niveau : non candidat', () => {
    const transitions = [passage(LOW, 'PUBLIC', 'FRIEND', RISE), passage(HIGH, 'PUBLIC', 'FRIEND', RISE)];
    expect(stampProvedAutoAcquaintancePassages(row('aa0000000000000000000001', transitions), provedNotifications())).toBeNull();
  });

  it('passages déjà causés : rien à rattraper', () => {
    const transitions = rise().map((t) => ({ ...t, cause: 'explicit' }));
    expect(stampProvedAutoAcquaintancePassages(row('aa0000000000000000000001', transitions), provedNotifications())).toBeNull();
  });

  it("ligne née automatique ou accords autres que ACQUAINTANCE/ACQUAINTANCE : non candidat", () => {
    expect(
      stampProvedAutoAcquaintancePassages(row('aa0000000000000000000001', rise(), { origin: 'auto-acquaintance' }), provedNotifications()),
    ).toBeNull();
    expect(
      stampProvedAutoAcquaintancePassages(row('aa0000000000000000000001', rise(), { grantedByLow: 'FRIEND' }), provedNotifications()),
    ).toBeNull();
  });
});

function backfillDb(
  seedRows: Row[],
  seedNotifications: StoredNotification[],
  options: { firstUpdateMiss?: Passage[]; throwOnUpdate?: boolean } = {},
) {
  const rows = seedRows.map((r) => ({ ...r, transitions: [...r.transitions] }));
  const notifications = [...seedNotifications];
  const updateCalls: unknown[] = [];
  const notificationCalls: unknown[] = [];
  let missed = false;
  const db = {
    userRelation: {
      findMany: async (args: {
        where?: { origin?: string; grantedByLow?: string; grantedByHigh?: string };
        orderBy?: { id: string };
        take?: number;
        cursor?: { id: string };
        skip?: number;
      } = {}) => {
        const filtered = rows.filter(
          (r) =>
            (args.where?.origin === undefined || r.origin === args.where.origin) &&
            (args.where?.grantedByLow === undefined || r.grantedByLow === args.where.grantedByLow) &&
            (args.where?.grantedByHigh === undefined || r.grantedByHigh === args.where.grantedByHigh),
        );
        const ordered = [...filtered].sort((a, b) => a.id.localeCompare(b.id));
        let from = 0;
        if (args.cursor) {
          const index = ordered.findIndex((r) => r.id === args.cursor?.id);
          from = args.skip !== undefined ? index + args.skip : index + 1;
        }
        const page = args.take === undefined ? ordered.slice(from) : ordered.slice(from, from + args.take);
        return page.map((r) => ({ ...r, transitions: [...r.transitions] }));
      },
      findUnique: async (args: { where: { id: string } }) => {
        const found = rows.find((r) => r.id === args.where.id);
        return found ? { ...found, transitions: [...found.transitions] } : null;
      },
      updateMany: async (args: {
        where: { id: string; grantedByLow?: string; grantedByHigh?: string };
        data: { transitions: { set: Passage[] } };
      }) => {
        updateCalls.push(args);
        if (options.throwOnUpdate) throw new Error('Prisma : set refusé sur transitions');
        const found = rows.find((r) => r.id === args.where.id);
        if (!found) return { count: 0 };
        if (!missed && options.firstUpdateMiss) {
          missed = true;
          found.transitions = [...options.firstUpdateMiss];
          return { count: 0 };
        }
        if (
          (args.where.grantedByLow !== undefined && found.grantedByLow !== args.where.grantedByLow) ||
          (args.where.grantedByHigh !== undefined && found.grantedByHigh !== args.where.grantedByHigh)
        ) {
          return { count: 0 };
        }
        found.transitions = [...args.data.transitions.set];
        return { count: 1 };
      },
    },
    notification: {
      findMany: async (args: {
        where?: { userId?: string | { in: string[] }; type?: string };
      } = {}) => {
        notificationCalls.push(args);
        return notifications.filter((n) => {
          const userId = args.where?.userId;
          if (userId !== undefined && typeof userId === 'string' && n.userId !== userId) return false;
          if (userId !== undefined && typeof userId === 'object' && !userId.in.includes(n.userId)) return false;
          return args.where?.type === undefined || n.type === args.where.type;
        });
      },
    },
  };
  return {
    db,
    updateCalls,
    notificationCalls,
    rows: (): Row[] => rows.map((r) => ({ ...r, transitions: [...r.transitions] })),
  };
}

const run = (world: ReturnType<typeof backfillDb>, dryRun: boolean) =>
  backfillRequestOriginAutoAcquaintances(world.db as never, { dryRun, batchSize: 1 });

describe('backfillRequestOriginAutoAcquaintances — balayage', () => {
  it('paire prouvée : les deux causes sont posées par un set gardé, le reste de la ligne intact', async () => {
    const world = backfillDb([row('aa0000000000000000000001', rise())], provedNotifications());

    const report = await run(world, false);

    expect(report).toEqual({ candidates: 1, proved: 1, unproven: 0, stamped: 1 });
    expect(world.updateCalls).toHaveLength(1);
    expect(world.updateCalls[0]).toMatchObject({
      where: { id: 'aa0000000000000000000001', grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE' },
    });
    expect(world.rows()[0]).toMatchObject({ origin: 'request', grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE' });
    expect(world.rows()[0].transitions).toEqual(stamped(rise()));
    expect(isAutomaticAcquaintance(world.rows()[0] as never)).toBe(true);
  });

  it('à blanc, compte prouvées et non prouvées sans rien écrire, à travers les lots', async () => {
    const world = backfillDb(
      [
        row('aa0000000000000000000001', rise()),
        row('aa0000000000000000000002', rise(RISE, LOW2, HIGH2), { userLowId: LOW2, userHighId: HIGH2 }),
      ],
      provedNotifications(),
    );

    const report = await run(world, true);

    expect(report).toEqual({ candidates: 2, proved: 1, unproven: 1, stamped: 0 });
    expect(world.updateCalls).toHaveLength(0);
    expect(world.rows()[0].transitions).toEqual(rise());
    expect(world.rows()[1].transitions).toEqual(rise(RISE, LOW2, HIGH2));
  });

  it('Connaissance acceptée sur une ligne request, sans notification : comptée non prouvée, intouchée', async () => {
    const world = backfillDb([row('aa0000000000000000000001', rise())], []);

    expect(await run(world, false)).toEqual({ candidates: 1, proved: 0, unproven: 1, stamped: 0 });
    expect(world.updateCalls).toHaveLength(0);
    expect(world.rows()[0].transitions).toEqual(rise());
  });

  it('baisse puis remontée explicite (plusieurs passages sans cause) : ambigu, intouché', async () => {
    const transitions: Passage[] = [
      ...rise('2026-10-05T03:00:00Z'),
      passage(LOW, 'ACQUAINTANCE', 'PUBLIC', '2026-10-15T12:00:00Z'),
      passage(HIGH, 'ACQUAINTANCE', 'PUBLIC', '2026-10-15T12:00:00Z'),
      ...rise('2026-10-20T00:00:00Z'),
    ];
    const world = backfillDb([row('aa0000000000000000000001', transitions)], provedNotifications());

    expect(await run(world, false)).toEqual({ candidates: 1, proved: 0, unproven: 1, stamped: 0 });
    expect(world.updateCalls).toHaveLength(0);
    expect(world.rows()[0].transitions).toEqual(transitions);
  });

  it('deux paires prouvées à travers les lots : les deux sont estampées', async () => {
    const world = backfillDb(
      [
        row('aa0000000000000000000001', rise()),
        row('aa0000000000000000000002', rise(RISE, LOW2, HIGH2), { userLowId: LOW2, userHighId: HIGH2 }),
      ],
      [...provedNotifications(), ...notificationsFor(LOW2, HIGH2, '2026-10-05T03:05:00Z')],
    );

    expect(await run(world, false)).toEqual({ candidates: 2, proved: 2, unproven: 0, stamped: 2 });
    expect(world.updateCalls).toHaveLength(2);
    expect(world.rows().map((r) => r.transitions)).toEqual([stamped(rise()), stamped(rise(RISE, LOW2, HIGH2))]);
  });

  it('deux paires partageant un membre : les deux sont estampées malgré les notifications croisées', async () => {
    const world = backfillDb(
      [
        row('aa0000000000000000000001', rise()),
        row('aa0000000000000000002', rise(RISE, LOW, LOW2), { userLowId: LOW, userHighId: LOW2 }),
      ],
      [...provedNotifications(), ...notificationsFor(LOW, LOW2, '2026-10-05T03:05:00Z')],
    );

    expect(await run(world, false)).toEqual({ candidates: 2, proved: 2, unproven: 0, stamped: 2 });
    expect(world.updateCalls).toHaveLength(2);
    expect(world.rows().map((r) => r.transitions)).toEqual([stamped(rise()), stamped(rise(RISE, LOW, LOW2))]);
    // La requête ne filtre que sur le destinataire et le type (Prisma/Mongo
    // ne descend pas dans `metadata` par `path`) : la restriction à la paire
    // se fait après lecture, donc chaque appel ramène les deux paires.
    expect(world.notificationCalls[0]).toEqual({
      where: { userId: { in: [LOW, HIGH] }, type: 'relation_acquaintance' },
    });
    expect(world.notificationCalls[1]).toEqual({
      where: { userId: { in: [LOW, LOW2] }, type: 'relation_acquaintance' },
    });
  });

  it('paire prouvée mais suivie d’un passage causé : comptée non prouvée, intouchée', async () => {
    const transitions: Passage[] = [
      ...rise(),
      passage(HIGH, 'ACQUAINTANCE', 'PUBLIC', '2026-10-06T10:00:00Z', 'explicit'),
    ];
    const world = backfillDb([row('aa0000000000000000000001', transitions)], provedNotifications());

    expect(await run(world, false)).toEqual({ candidates: 1, proved: 0, unproven: 1, stamped: 0 });
    expect(world.updateCalls).toHaveLength(0);
    expect(world.rows()[0].transitions).toEqual(transitions);
  });

  it('rejoué, la seconde passe réelle n’écrit rien : les passages causés ne sont plus candidats', async () => {
    const world = backfillDb([row('aa0000000000000000000001', rise())], provedNotifications());

    await run(world, false);
    const afterFirst = world.rows();

    expect(await run(world, false)).toEqual({ candidates: 0, proved: 0, unproven: 0, stamped: 0 });
    expect(world.updateCalls).toHaveLength(1);
    expect(world.rows()).toEqual(afterFirst);
  });

  it('ligne modifiée entre lecture et écriture (count = 0) : relecture fraîche, jamais d’écrasement aveugle', async () => {
    const fresh = rise('2026-10-05T02:00:00Z');
    const world = backfillDb([row('aa0000000000000000000001', rise())], provedNotifications(), { firstUpdateMiss: fresh });

    const report = await run(world, false);

    expect(report).toEqual({ candidates: 1, proved: 1, unproven: 0, stamped: 1 });
    expect(world.updateCalls).toHaveLength(2);
    expect(world.rows()[0].transitions).toEqual(stamped(fresh));
  });

  it('set refusé par Prisma : le lot s’arrête et la ligne n’est pas écrite à moitié', async () => {
    const world = backfillDb([row('aa0000000000000000000001', rise())], provedNotifications(), { throwOnUpdate: true });

    await expect(run(world, false)).rejects.toThrow('set refusé');
    expect(world.rows()[0].transitions).toEqual(rise());
  });

  it('lignes hors périmètre (autre origin, autres accords) : aucune candidate', async () => {
    const world = backfillDb(
      [
        row('aa0000000000000000000001', rise(), { origin: 'auto-acquaintance' }),
        row('aa0000000000000000000002', rise(), { grantedByLow: 'FRIEND', grantedByHigh: 'FRIEND' }),
      ],
      provedNotifications(),
    );

    expect(await run(world, false)).toEqual({ candidates: 0, proved: 0, unproven: 0, stamped: 0 });
    expect(world.updateCalls).toHaveLength(0);
  });

  it('aucune ligne : rapport à zéro, rien à écrire', async () => {
    const world = backfillDb([], []);
    expect(await run(world, false)).toEqual({ candidates: 0, proved: 0, unproven: 0, stamped: 0 });
    expect(world.updateCalls).toHaveLength(0);
  });
});
