/**
 * « Pas avec elle » sur une Connaissance automatique retirée (#14684, N7 de
 * #14526) : un lien PUBLIC/PUBLIC né d'une Connaissance automatique, retiré
 * sans rien graver par le refus de l'un, peut être fermé par une sortie
 * volontaire gravée du seul côté de celui qui la pose. Elle bloque toute
 * renaissance automatique — même quand l'autre rallume sa préférence — et ne
 * se lève que par le même geste. Silencieuse (RG-07) : rien ne part à l'autre.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import {
  acquaintancePlan,
  compactRelationTransitions,
  hasVoluntaryExit,
  recordAcquaintance,
  recordFriendship,
  setAutoAcquaintanceExit,
  withdrawAutoAcquaintance,
  type UserRelationDb,
  type UserRelationRow,
} from '../../../../services/relations/userRelationWriter';
import { evaluateAutoAcquaintance, type AcquaintanceNotice } from '../../../../services/relations/autoAcquaintance';
import { relationStore } from '../../../helpers/user-relation-store';
import { pairInteractionStore } from '../../../helpers/pair-interaction-store';

const LOW = '5f0000000000000000000001'; // A
const HIGH = '5f0000000000000000000002'; // B
const NOW = new Date('2026-10-31T10:00:00Z');
const LATER = new Date('2026-11-05T10:00:00Z');
const STILL_LATER = new Date('2026-11-06T10:00:00Z');
const ADULT = new Date('1990-01-01T00:00:00Z');

/** Une paire PUBLIC/PUBLIC dont les deux accords sont nés automatiquement : le retrait par refus n'a rien gravé. */
const withdrawn = (overrides: Record<string, unknown> = {}) => ({
  id: 'aa0000000000000000000099',
  userLowId: LOW,
  userHighId: HIGH,
  grantedByLow: 'PUBLIC',
  grantedByHigh: 'PUBLIC',
  levelSince: NOW,
  origin: 'auto-acquaintance',
  transitions: [
    { actorId: LOW, from: 'PUBLIC', to: 'ACQUAINTANCE', at: new Date('2026-10-20T00:00:00Z'), cause: 'auto-acquaintance' },
    { actorId: HIGH, from: 'PUBLIC', to: 'ACQUAINTANCE', at: new Date('2026-10-20T00:00:00Z'), cause: 'auto-acquaintance' },
  ],
  ...overrides,
});

const noRecreateOf = (row: { transitions?: ReadonlyArray<Record<string, unknown>> }, actorId: string) =>
  (row.transitions ?? []).filter((t) => t.cause === 'no-recreate' && t.actorId === actorId);

describe('setAutoAcquaintanceExit — poser grave une sortie de mon côté seul', () => {
  it('après un retrait par refus, B pose : seul B porte la sortie, les accords restent PUBLIC', async () => {
    const store = relationStore();
    await recordAcquaintance(store.prisma, { userA: LOW, userB: HIGH, at: NOW });
    expect(await withdrawAutoAcquaintance(store.prisma, { userA: LOW, userB: HIGH, at: LATER })).toBe('reset');

    const outcome = await setAutoAcquaintanceExit(store.prisma, { actorId: HIGH, otherId: LOW, exit: true, at: STILL_LATER });

    expect(outcome).toBe('set');
    const [row] = store.relations();
    expect(row).toMatchObject({ grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC', levelSince: LATER });
    expect(hasVoluntaryExit(row as UserRelationRow, HIGH)).toBe(true);
    expect(hasVoluntaryExit(row as UserRelationRow, LOW)).toBe(false);
    expect(noRecreateOf(row as { transitions?: ReadonlyArray<Record<string, unknown>> }, HIGH)).toEqual([
      { actorId: HIGH, from: 'PUBLIC', to: 'PUBLIC', at: STILL_LATER, cause: 'no-recreate' },
    ]);
    expect(noRecreateOf(row as { transitions?: ReadonlyArray<Record<string, unknown>> }, LOW)).toEqual([]);
  });

  it('un passage PUBLIC → PUBLIC explicite n’est pas une sortie', () => {
    const row = withdrawn({
      transitions: [{ actorId: HIGH, from: 'PUBLIC', to: 'PUBLIC', at: LATER, cause: 'explicit' }],
    }) as unknown as UserRelationRow;
    expect(hasVoluntaryExit(row, HIGH)).toBe(false);
    expect(hasVoluntaryExit(row, LOW)).toBe(false);
  });

  it('une sortie posée une seconde fois ne double pas le passage', async () => {
    const store = relationStore({ relations: [withdrawn()] });
    expect(await setAutoAcquaintanceExit(store.prisma, { actorId: HIGH, otherId: LOW, exit: true, at: LATER })).toBe('set');

    expect(await setAutoAcquaintanceExit(store.prisma, { actorId: HIGH, otherId: LOW, exit: true, at: STILL_LATER })).toBe('unchanged');
    expect(noRecreateOf(store.relations()[0] as { transitions?: ReadonlyArray<Record<string, unknown>> }, HIGH)).toHaveLength(1);
  });

  it('lever une sortie absente ne change rien', async () => {
    const store = relationStore({ relations: [withdrawn()] });
    const before = store.relations();

    expect(await setAutoAcquaintanceExit(store.prisma, { actorId: HIGH, otherId: LOW, exit: false, at: LATER })).toBe('unchanged');
    expect(store.relations()).toEqual(before);
  });
});

describe('setAutoAcquaintanceExit — lever par le même geste', () => {
  it('exit:false retire la sortie de B, sans toucher à celle d’A', async () => {
    const store = relationStore({ relations: [withdrawn()] });
    await setAutoAcquaintanceExit(store.prisma, { actorId: LOW, otherId: HIGH, exit: true, at: LATER });
    await setAutoAcquaintanceExit(store.prisma, { actorId: HIGH, otherId: LOW, exit: true, at: LATER });

    expect(await setAutoAcquaintanceExit(store.prisma, { actorId: HIGH, otherId: LOW, exit: false, at: STILL_LATER })).toBe('cleared');

    const [row] = store.relations();
    expect(hasVoluntaryExit(row as UserRelationRow, HIGH)).toBe(false);
    expect(hasVoluntaryExit(row as UserRelationRow, LOW)).toBe(true);
    expect(noRecreateOf(row as { transitions?: ReadonlyArray<Record<string, unknown>> }, HIGH)).toEqual([]);
  });
});

describe('une sortie gravée bloque la renaissance automatique', () => {
  it('recordAcquaintance rend unchanged et l’historique ne bouge pas', async () => {
    const store = relationStore({ relations: [withdrawn()] });
    await setAutoAcquaintanceExit(store.prisma, { actorId: HIGH, otherId: LOW, exit: true, at: LATER });
    const afterExit = store.relations();

    expect(await recordAcquaintance(store.prisma, { userA: LOW, userB: HIGH, at: STILL_LATER })).toBe('unchanged');
    expect(store.relations()).toEqual(afterExit);
    expect(store.relations()[0]).toMatchObject({ grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC' });
  });

  it('le plan de rattrapage dit keep : la sortie n’est pas réévaluée comme une simple absence', async () => {
    const store = relationStore({ relations: [withdrawn()] });
    await setAutoAcquaintanceExit(store.prisma, { actorId: HIGH, otherId: LOW, exit: true, at: LATER });

    expect(acquaintancePlan(store.relations()[0] as unknown as UserRelationRow)).toBe('keep');
  });

  it('une demande explicite acceptée ne lève pas la sortie', async () => {
    const store = relationStore({ relations: [withdrawn()] });
    await setAutoAcquaintanceExit(store.prisma, { actorId: HIGH, otherId: LOW, exit: true, at: LATER });

    expect(await recordFriendship(store.prisma, { userA: LOW, userB: HIGH, origin: 'request', at: STILL_LATER })).toBe('raised');
    const [row] = store.relations();
    expect(row).toMatchObject({ grantedByLow: 'FRIEND', grantedByHigh: 'FRIEND' });
    expect(hasVoluntaryExit(row as UserRelationRow, HIGH)).toBe(true);
  });
});

describe('setAutoAcquaintanceExit — les bords ne gravent rien', () => {
  it('sans ligne, rien n’est créé', async () => {
    const store = relationStore();

    expect(await setAutoAcquaintanceExit(store.prisma, { actorId: HIGH, otherId: LOW, exit: true, at: LATER })).toBe('unchanged');
    expect(store.relations()).toEqual([]);
  });

  it('avec soi-même, ignored', async () => {
    const store = relationStore({ relations: [withdrawn()] });

    expect(await setAutoAcquaintanceExit(store.prisma, { actorId: HIGH, otherId: HIGH, exit: true, at: LATER })).toBe('ignored');
    expect(store.relations()).toHaveLength(1);
    expect(noRecreateOf(store.relations()[0] as { transitions?: ReadonlyArray<Record<string, unknown>> }, HIGH)).toEqual([]);
  });

  it('au-dessus de PUBLIC, unchanged : le geste ne s’offre qu’à un lien retiré', async () => {
    const store = relationStore({
      relations: [withdrawn({ grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE' })],
    });
    const before = store.relations();

    expect(await setAutoAcquaintanceExit(store.prisma, { actorId: HIGH, otherId: LOW, exit: true, at: LATER })).toBe('unchanged');
    expect(store.relations()).toEqual(before);
  });

  it('jamais automatique, unchanged : une baisse explicite vers PUBLIC ne suffit pas', async () => {
    const store = relationStore({
      relations: [withdrawn({
        origin: 'request',
        transitions: [{ actorId: LOW, from: 'FRIEND', to: 'PUBLIC', at: LATER, cause: 'explicit' }],
      })],
    });
    const before = store.relations();

    expect(await setAutoAcquaintanceExit(store.prisma, { actorId: HIGH, otherId: LOW, exit: true, at: STILL_LATER })).toBe('unchanged');
    expect(store.relations()).toEqual(before);
  });
});

describe('la sortie survit à la compaction', () => {
  it('le passage no-recreate est conservé, cause intacte, quand il est le dernier de son auteur', () => {
    const compacted = compactRelationTransitions(
      [
        { actorId: LOW, from: 'PUBLIC', to: 'ACQUAINTANCE', at: new Date('2026-10-20T00:00:00Z'), cause: 'auto-acquaintance' },
        { actorId: HIGH, from: 'PUBLIC', to: 'ACQUAINTANCE', at: new Date('2026-10-20T00:00:00Z'), cause: 'auto-acquaintance' },
        { actorId: HIGH, from: 'PUBLIC', to: 'PUBLIC', at: LATER, cause: 'no-recreate' },
      ],
      'auto-acquaintance',
    );

    expect(compacted).toContainEqual({ actorId: HIGH, from: 'PUBLIC', to: 'PUBLIC', at: LATER, cause: 'no-recreate' });
  });

  it('il survit même quand un passage explicite plus récent suit pour le même auteur', () => {
    const compacted = compactRelationTransitions(
      [
        { actorId: LOW, from: 'PUBLIC', to: 'ACQUAINTANCE', at: new Date('2026-10-20T00:00:00Z'), cause: 'auto-acquaintance' },
        { actorId: HIGH, from: 'PUBLIC', to: 'ACQUAINTANCE', at: new Date('2026-10-20T00:00:00Z'), cause: 'auto-acquaintance' },
        { actorId: HIGH, from: 'PUBLIC', to: 'PUBLIC', at: LATER, cause: 'no-recreate' },
        { actorId: LOW, from: 'PUBLIC', to: 'FRIEND', at: STILL_LATER, cause: 'explicit' },
        { actorId: HIGH, from: 'PUBLIC', to: 'FRIEND', at: STILL_LATER, cause: 'explicit' },
      ],
      'auto-acquaintance',
    );

    expect(compacted).toContainEqual({ actorId: HIGH, from: 'PUBLIC', to: 'PUBLIC', at: LATER, cause: 'no-recreate' });
  });
});

describe('témoin #14684 — B pose, A rallume, la paire ne renaît pas', () => {
  const qualifying = { Message: 4, Reaction: 2, PostView: 2, Audio: 2 };
  const dayRow = (daysAgo: number, low: Record<string, number>, high: Record<string, number>) => ({
    id: `dd${daysAgo}${Object.keys(low).length}${Object.keys(high).length}`.padEnd(24, '0'),
    userLowId: LOW,
    userHighId: HIGH,
    day: new Date(Date.UTC(2026, 9, 31 - daysAgo)),
    ...Object.fromEntries(Object.entries(low).map(([k, v]) => [`byLow${k}`, v])),
    ...Object.fromEntries(Object.entries(high).map(([k, v]) => [`byHigh${k}`, v])),
  });
  const user = (id: string) => ({ id, birthDate: ADULT, blockedUserIds: [] });
  const choice = (userId: string, autoAcquaintance: unknown) => ({ userId, privacy: { showOnlineStatus: true, autoAcquaintance } });

  const monde = (preferences: unknown[]) => {
    const store = pairInteractionStore({
      days: [dayRow(0, qualifying, qualifying)] as never,
      users: [user(LOW), user(HIGH)] as never,
      relations: [withdrawn()] as never,
      preferences: preferences as never,
    });
    const notices: AcquaintanceNotice[] = [];
    const notify = jest.fn(async (notice: AcquaintanceNotice) => {
      notices.push(notice);
    });
    const evaluate = () => evaluateAutoAcquaintance({ prisma: store.prisma, notify, now: () => NOW }, { userA: HIGH, userB: LOW });
    return { store, notices, notify, evaluate };
  };

  it('la sortie de B bloque la renaissance quand A rallume sa préférence', async () => {
    const { store, notify, evaluate } = monde([choice(LOW, true), choice(HIGH, true)]);
    expect(await setAutoAcquaintanceExit(store.prisma as unknown as UserRelationDb, { actorId: HIGH, otherId: LOW, exit: true, at: LATER })).toBe('set');

    expect(await evaluate()).toBe('unchanged');
    expect(store.relations()[0]).toMatchObject({ grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC' });
    expect(notify).not.toHaveBeenCalled();
  });

  it('la sortie reste bloquante après un refus puis un rallumage de la préférence', async () => {
    const { store, evaluate } = monde([choice(LOW, true), choice(HIGH, true)]);
    await setAutoAcquaintanceExit(store.prisma as unknown as UserRelationDb, { actorId: HIGH, otherId: LOW, exit: true, at: LATER });

    expect(await evaluate()).toBe('unchanged');
    expect(store.relations()[0]).toMatchObject({ grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC' });
  });

  it('lever la sortie par le même geste rouvre la renaissance à la prochaine évaluation', async () => {
    const { store, evaluate } = monde([choice(LOW, true), choice(HIGH, true)]);
    await setAutoAcquaintanceExit(store.prisma as unknown as UserRelationDb, { actorId: HIGH, otherId: LOW, exit: true, at: LATER });
    expect(await evaluate()).toBe('unchanged');

    expect(await setAutoAcquaintanceExit(store.prisma as unknown as UserRelationDb, { actorId: HIGH, otherId: LOW, exit: false, at: STILL_LATER })).toBe('cleared');

    expect(await evaluate()).toBe('raised');
    expect(store.relations()[0]).toMatchObject({ grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE' });
  });
});
