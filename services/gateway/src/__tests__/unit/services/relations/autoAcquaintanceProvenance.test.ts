/**
 * Ce qui fait d'une Connaissance une Connaissance AUTOMATIQUE (#14406, contre-audit
 * #14464 N1 à N4) : la CAUSE de ses derniers passages, jamais l'`origin` de la ligne.
 * Témoins du contre-audit, repris tels quels : chacun lit l'ÉTAT du lien après coup,
 * en passant par les VRAIS écrivains (startCooldown, recordLevel, lowerGrant).
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { evaluateAutoAcquaintance, revisitAutoAcquaintancesOnPrivacyWrite } from '../../../../services/relations/autoAcquaintance';
import { isAutomaticAcquaintance, lowerGrant, recordAcquaintance, recordLevel, startCooldown, recordFriendship, type UserRelationDb } from '../../../../services/relations/userRelationWriter';
import { pairInteractionStore } from '../../../helpers/pair-interaction-store';
import { relationStore } from '../../../helpers/user-relation-store';

const LOW = '5f0000000000000000000001';
const HIGH = '5f0000000000000000000002';
const NOW = new Date('2026-10-31T10:00:00Z');
const ADULT = new Date('1990-01-01T00:00:00Z');
const qualifying = { Message: 4, Reaction: 2, PostView: 2, Audio: 2 };
const dayRow = () => ({
  id: 'dd0000000000000000000001', userLowId: LOW, userHighId: HIGH, day: new Date(Date.UTC(2026, 9, 31)),
  ...Object.fromEntries(Object.entries(qualifying).map(([k, v]) => [`byLow${k}`, v])),
  ...Object.fromEntries(Object.entries(qualifying).map(([k, v]) => [`byHigh${k}`, v])),
});
const user = (id: string) => ({ id, birthDate: ADULT, blockedUserIds: [] });

function world(relations: unknown[] = []) {
  const prefs: { userId: string; privacy: Record<string, unknown> }[] = [];
  const store = pairInteractionStore({ days: [dayRow()] as never, users: [user(LOW), user(HIGH)] as never, relations: relations as never, preferences: prefs as never });
  const prisma = store.prisma as unknown as Record<string, unknown>;
  // préférences MUTABLES : on rejoue le geste « couper / rallumer »
  const table: Record<string, Record<string, unknown>> = {};
  (prisma as { userPreferences: unknown }).userPreferences = {
    findMany: async (args: { where: { userId: { in: string[] } } }) =>
      args.where.userId.in.filter((id) => table[id]).map((id) => ({ userId: id, privacy: table[id] })),
  };
  const notify = jest.fn(async () => undefined);
  const db = store.prisma as unknown as UserRelationDb;
  return {
    store, db, notify,
    setPref: (id: string, value: boolean) => { table[id] = { autoAcquaintance: value }; },
    evaluate: () => evaluateAutoAcquaintance({ prisma: store.prisma as never, notify, now: () => NOW }, { userA: LOW, userB: HIGH }),
    revisit: (id: string) => revisitAutoAcquaintancesOnPrivacyWrite(store.prisma as never, { userId: id, now: () => NOW }),
    row: () => store.relations()[0] as Record<string, unknown>,
  };
}

describe('N1 — une Connaissance AUTOMATIQUE née sur une ligne d’origine « request » n’échappe pas au refus', () => {
  it('demande refusée (ligne PUBLIC/PUBLIC origin request), puis Connaissance automatique, puis refus : le lien est défait', async () => {
    const w = world();
    await startCooldown(w.db, { userId: HIGH, otherId: LOW, until: new Date('2026-11-30T00:00:00Z'), at: new Date('2026-10-01T00:00:00Z') });
    expect(w.row()).toMatchObject({ origin: 'request', grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC' });

    expect(await w.evaluate()).toBe('raised');
    expect(w.row()).toMatchObject({ grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE', origin: 'request' });

    w.setPref(LOW, false);
    await w.revisit(LOW);
    expect({ low: w.row().grantedByLow, high: w.row().grantedByHigh }).toEqual({ low: 'PUBLIC', high: 'PUBLIC' });

    expect(await w.evaluate()).toBe('opted-out');
    expect({ low: w.row().grantedByLow, high: w.row().grantedByHigh }).toEqual({ low: 'PUBLIC', high: 'PUBLIC' });
  });
});

describe('N2 — le retrait « système » ne touche jamais un niveau CHOISI', () => {
  it('née toute seule, montée en Ami par demande, puis chacun redescend à Connaissance : le refus ne doit pas l’effacer', async () => {
    const w = world();
    expect(await w.evaluate()).toBe('created');
    await recordFriendship(w.db, { userA: LOW, userB: HIGH, origin: 'request', at: new Date('2026-10-31T11:00:00Z') });
    await lowerGrant(w.db, { actorId: LOW, otherId: HIGH, level: 'ACQUAINTANCE', at: new Date('2026-10-31T12:00:00Z'), cooldownUntil: new Date('2026-12-01T00:00:00Z') });
    await lowerGrant(w.db, { actorId: HIGH, otherId: LOW, level: 'ACQUAINTANCE', at: new Date('2026-10-31T12:30:00Z'), cooldownUntil: new Date('2026-12-01T00:00:00Z') });
    expect(w.row()).toMatchObject({ grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE', origin: 'auto-acquaintance' });

    w.setPref(LOW, false);
    await w.revisit(LOW);
    const afterRefusal = [w.row().grantedByLow, w.row().grantedByHigh];
    w.setPref(LOW, true);
    await w.evaluate();
    const afterReenable = [w.row().grantedByLow, w.row().grantedByHigh];

    expect({ afterRefusal, afterReenable }).toEqual({ afterRefusal: ['ACQUAINTANCE', 'ACQUAINTANCE'], afterReenable: ['ACQUAINTANCE', 'ACQUAINTANCE'] });
  });

  it('une demande de Connaissance ACCEPTÉE après le retrait survit aux évaluations suivantes', async () => {
    const w = world();
    expect(await w.evaluate()).toBe('created');
    w.setPref(LOW, false);
    await w.revisit(LOW);
    expect(w.row()).toMatchObject({ grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC' });

    // HIGH demande la Connaissance, LOW (celle qui refuse l'AUTOMATIQUE) accepte : consentement explicite.
    await recordLevel(w.db, { userA: HIGH, userB: LOW, level: 'ACQUAINTANCE', origin: 'request', at: new Date('2026-10-31T13:00:00Z') });
    expect(w.row()).toMatchObject({ grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE' });

    await w.evaluate();
    expect([w.row().grantedByLow, w.row().grantedByHigh]).toEqual(['ACQUAINTANCE', 'ACQUAINTANCE']);
  });
});

describe('RG-07 — couper puis rallumer ne relève pas une baisse volontaire de l’AUTRE', () => {
  it('HIGH sort volontairement ; LOW coupe puis rallume : HIGH reste sorti', async () => {
    const w = world();
    expect(await w.evaluate()).toBe('created');
    await lowerGrant(w.db, { actorId: HIGH, otherId: LOW, level: 'PUBLIC', at: new Date('2026-10-31T11:00:00Z'), cooldownUntil: new Date('2026-12-01T00:00:00Z') });
    w.setPref(LOW, false);
    await w.revisit(LOW);
    await w.evaluate();
    w.setPref(LOW, true);
    await w.evaluate();
    expect([w.row().grantedByLow, w.row().grantedByHigh]).toEqual(['ACQUAINTANCE', 'PUBLIC']);
  });
});

describe('N4 — couper puis rallumer ne renotifie pas l’autre', () => {
  it('trois allers-retours ⇒ l’autre n’a reçu « X est maintenant une Connaissance » qu’une fois, à la naissance', async () => {
    const w = world();
    await w.evaluate();
    for (let i = 0; i < 3; i += 1) {
      w.setPref(LOW, false);
      await w.revisit(LOW);
      w.setPref(LOW, true);
      await w.evaluate();
    }
    const toHigh = (w.notify.mock.calls as unknown as [{ recipientId: string }][]).filter(([n]) => n.recipientId === HIGH).length;
    expect(toHigh).toBe(1);
  });
});

describe('N14 — une demande de Connaissance acceptée sur une Connaissance automatique la rend choisie', () => {
  const ACCEPTED_AT = new Date('2026-10-31T12:00:00Z');
  const REPLAYED_AT = new Date('2026-10-31T13:00:00Z');

  const transitionsOf = (row: Record<string, unknown>): ReadonlyArray<Record<string, unknown>> =>
    Array.isArray(row.transitions) ? (row.transitions as ReadonlyArray<Record<string, unknown>>) : [];
  const lastFor = (row: Record<string, unknown>, actorId: string): Record<string, unknown> | undefined =>
    [...transitionsOf(row)].reverse().find((t) => t.actorId === actorId);
  const snapshotTransitions = (row: Record<string, unknown>): ReadonlyArray<Record<string, unknown>> =>
    transitionsOf(row).map((t) => ({ ...t }));
  const readRow = (db: UserRelationDb) =>
    db.userRelation.findUnique({ where: { userLowId_userHighId: { userLowId: LOW, userHighId: HIGH } } });
  const seededRow = (transitions: ReadonlyArray<Record<string, unknown>>, overrides: Record<string, unknown> = {}): unknown[] => [
    {
      id: 'rr0000000000000000000001', userLowId: LOW, userHighId: HIGH, origin: 'auto-acquaintance',
      grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE', levelSince: NOW, transitions, ...overrides,
    },
  ];
  const autoStoreRow = (): Record<string, unknown> => ({
    id: 'aa0000000000000000000099', userLowId: LOW, userHighId: HIGH,
    grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE', levelSince: NOW, origin: 'auto-acquaintance',
    transitions: [
      { actorId: LOW, from: 'PUBLIC', to: 'ACQUAINTANCE', at: NOW, cause: 'auto-acquaintance' },
      { actorId: HIGH, from: 'PUBLIC', to: 'ACQUAINTANCE', at: NOW, cause: 'auto-acquaintance' },
    ],
  });

  it('automatique, puis acceptation, puis refus : le lien reste Connaissance', async () => {
    const w = world();
    expect(await w.evaluate()).toBe('created');
    expect(isAutomaticAcquaintance(await readRow(w.db))).toBe(true);

    const outcome = await recordLevel(w.db, { userA: HIGH, userB: LOW, level: 'ACQUAINTANCE', origin: 'request', at: ACCEPTED_AT });

    expect(outcome).toBe('unchanged');
    expect(w.row()).toMatchObject({ grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE', origin: 'auto-acquaintance', levelSince: NOW });

    w.setPref(LOW, false);
    await w.revisit(LOW);
    expect({ low: w.row().grantedByLow, high: w.row().grantedByHigh }).toEqual({ low: 'ACQUAINTANCE', high: 'ACQUAINTANCE' });
  });

  it('après acceptation, isAutomaticAcquaintance est faux et les derniers passages sont explicit', async () => {
    const w = world();
    expect(await w.evaluate()).toBe('created');

    await recordLevel(w.db, { userA: LOW, userB: HIGH, level: 'ACQUAINTANCE', origin: 'request', at: ACCEPTED_AT });

    const row = await readRow(w.db);
    expect(isAutomaticAcquaintance(row)).toBe(false);
    expect(row?.origin).toBe('auto-acquaintance');
    expect(transitionsOf(w.row())).toHaveLength(4);
    expect(lastFor(w.row(), LOW)).toMatchObject({ from: 'ACQUAINTANCE', to: 'ACQUAINTANCE', cause: 'explicit', at: ACCEPTED_AT });
    expect(lastFor(w.row(), HIGH)).toMatchObject({ from: 'ACQUAINTANCE', to: 'ACQUAINTANCE', cause: 'explicit', at: ACCEPTED_AT });
    expect(transitionsOf(w.row())[0]).toMatchObject({ from: 'PUBLIC', to: 'ACQUAINTANCE', cause: 'auto-acquaintance' });
    expect(transitionsOf(w.row())[1]).toMatchObject({ from: 'PUBLIC', to: 'ACQUAINTANCE', cause: 'auto-acquaintance' });
  });

  it('second recordLevel : aucun passage de plus', async () => {
    const w = world();
    expect(await w.evaluate()).toBe('created');
    expect(await recordLevel(w.db, { userA: LOW, userB: HIGH, level: 'ACQUAINTANCE', origin: 'request', at: ACCEPTED_AT })).toBe('unchanged');
    expect(transitionsOf(w.row())).toHaveLength(4);
    const once = snapshotTransitions(w.row());

    expect(await recordLevel(w.db, { userA: HIGH, userB: LOW, level: 'ACQUAINTANCE', origin: 'request', at: REPLAYED_AT })).toBe('unchanged');

    expect(transitionsOf(w.row())).toEqual(once);
    expect(w.row()).toMatchObject({ grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE', levelSince: NOW });
  });

  it('garde : recordLevel(FRIEND) depuis l’automatique relève normalement, sans passage à niveau égal', async () => {
    const w = world();
    expect(await w.evaluate()).toBe('created');

    expect(await recordLevel(w.db, { userA: LOW, userB: HIGH, level: 'FRIEND', origin: 'request', at: ACCEPTED_AT })).toBe('raised');

    expect(w.row()).toMatchObject({ grantedByLow: 'FRIEND', grantedByHigh: 'FRIEND' });
    expect(transitionsOf(w.row()).some((t) => t.from === t.to)).toBe(false);
    expect(lastFor(w.row(), LOW)).toMatchObject({ from: 'ACQUAINTANCE', to: 'FRIEND', cause: 'explicit', at: ACCEPTED_AT });
    expect(lastFor(w.row(), HIGH)).toMatchObject({ from: 'ACQUAINTANCE', to: 'FRIEND', cause: 'explicit', at: ACCEPTED_AT });
  });

  it('hérité sans cause : l’acceptation réaffirme de même', async () => {
    const w = world(seededRow([
      { actorId: LOW, from: 'PUBLIC', to: 'ACQUAINTANCE', at: NOW },
      { actorId: HIGH, from: 'PUBLIC', to: 'ACQUAINTANCE', at: NOW },
    ]));
    expect(isAutomaticAcquaintance(await readRow(w.db))).toBe(true);

    expect(await recordLevel(w.db, { userA: LOW, userB: HIGH, level: 'ACQUAINTANCE', origin: 'request', at: ACCEPTED_AT })).toBe('unchanged');

    expect(w.row()).toMatchObject({ grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE' });
    expect(isAutomaticAcquaintance(await readRow(w.db))).toBe(false);
    expect(lastFor(w.row(), LOW)).toMatchObject({ from: 'ACQUAINTANCE', to: 'ACQUAINTANCE', cause: 'explicit', at: ACCEPTED_AT });
    expect(lastFor(w.row(), HIGH)).toMatchObject({ from: 'ACQUAINTANCE', to: 'ACQUAINTANCE', cause: 'explicit', at: ACCEPTED_AT });
  });

  it('hérité sans passage d’un côté : l’acceptation réaffirme de même', async () => {
    const w = world(seededRow([
      { actorId: LOW, from: 'PUBLIC', to: 'ACQUAINTANCE', at: NOW },
    ]));
    expect(isAutomaticAcquaintance(await readRow(w.db))).toBe(true);

    expect(await recordLevel(w.db, { userA: LOW, userB: HIGH, level: 'ACQUAINTANCE', origin: 'request', at: ACCEPTED_AT })).toBe('unchanged');

    expect(w.row()).toMatchObject({ grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE' });
    expect(isAutomaticAcquaintance(await readRow(w.db))).toBe(false);
    expect(transitionsOf(w.row())).toHaveLength(3);
    expect(lastFor(w.row(), LOW)).toMatchObject({ from: 'ACQUAINTANCE', to: 'ACQUAINTANCE', cause: 'explicit', at: ACCEPTED_AT });
    expect(lastFor(w.row(), HIGH)).toMatchObject({ from: 'ACQUAINTANCE', to: 'ACQUAINTANCE', cause: 'explicit', at: ACCEPTED_AT });
  });

  it('Connaissance déjà choisie : pas de réaffirmation', async () => {
    const w = world(seededRow([
      { actorId: LOW, from: 'PUBLIC', to: 'ACQUAINTANCE', at: NOW, cause: 'explicit' },
      { actorId: HIGH, from: 'PUBLIC', to: 'ACQUAINTANCE', at: NOW, cause: 'explicit' },
    ], { origin: 'request' }));
    const before = snapshotTransitions(w.row());

    expect(await recordLevel(w.db, { userA: LOW, userB: HIGH, level: 'ACQUAINTANCE', origin: 'request', at: ACCEPTED_AT })).toBe('unchanged');

    expect(transitionsOf(w.row())).toEqual(before);
  });

  it('un seul côté automatique : pas de réaffirmation', async () => {
    const w = world(seededRow([
      { actorId: LOW, from: 'PUBLIC', to: 'ACQUAINTANCE', at: NOW, cause: 'auto-acquaintance' },
      { actorId: HIGH, from: 'PUBLIC', to: 'ACQUAINTANCE', at: NOW, cause: 'explicit' },
    ], { origin: 'request' }));
    expect(isAutomaticAcquaintance(await readRow(w.db))).toBe(false);
    const before = snapshotTransitions(w.row());

    expect(await recordLevel(w.db, { userA: LOW, userB: HIGH, level: 'ACQUAINTANCE', origin: 'request', at: ACCEPTED_AT })).toBe('unchanged');

    expect(transitionsOf(w.row())).toEqual(before);
  });

  it('recordAcquaintance ne réaffirme jamais : la Connaissance reste automatique', async () => {
    const w = world();
    expect(await w.evaluate()).toBe('created');
    const before = snapshotTransitions(w.row());

    expect(await recordAcquaintance(w.db, { userA: LOW, userB: HIGH, at: ACCEPTED_AT })).toBe('unchanged');

    expect(transitionsOf(w.row())).toEqual(before);
    expect(isAutomaticAcquaintance(await readRow(w.db))).toBe(true);
  });

  it('garde optimiste manquée une fois : relit et réaffirme quand même', async () => {
    const store = relationStore({ relations: [autoStoreRow()] });
    const base = store.prisma as unknown as UserRelationDb;
    let attempts = 0;
    const flaky: UserRelationDb = {
      userRelation: {
        findUnique: (args) => base.userRelation.findUnique(args),
        create: (args) => base.userRelation.create(args),
        updateMany: (args) => {
          attempts += 1;
          if (attempts === 1) return Promise.resolve({ count: 0 });
          return base.userRelation.updateMany(args);
        },
      },
    };

    expect(await recordLevel(flaky, { userA: LOW, userB: HIGH, level: 'ACQUAINTANCE', origin: 'request', at: ACCEPTED_AT })).toBe('unchanged');

    expect(attempts).toBe(2);
    const row = store.relations()[0];
    expect(row).toMatchObject({ grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE' });
    expect(lastFor(row, LOW)).toMatchObject({ from: 'ACQUAINTANCE', to: 'ACQUAINTANCE', cause: 'explicit', at: ACCEPTED_AT });
    expect(lastFor(row, HIGH)).toMatchObject({ from: 'ACQUAINTANCE', to: 'ACQUAINTANCE', cause: 'explicit', at: ACCEPTED_AT });
  });

  it('garde optimiste toujours manquée : abandon après les reprises', async () => {
    const store = relationStore({ relations: [autoStoreRow()] });
    const base = store.prisma as unknown as UserRelationDb;
    let attempts = 0;
    const alwaysStale: UserRelationDb = {
      userRelation: {
        findUnique: (args) => base.userRelation.findUnique(args),
        create: (args) => base.userRelation.create(args),
        updateMany: () => {
          attempts += 1;
          return Promise.resolve({ count: 0 });
        },
      },
    };

    await expect(recordLevel(alwaysStale, { userA: LOW, userB: HIGH, level: 'ACQUAINTANCE', origin: 'request', at: ACCEPTED_AT }))
      .rejects.toThrow(/change sans cesse/);
    expect(attempts).toBe(4);
    expect(store.relations()[0]).toMatchObject({ grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE' });
  });
});
