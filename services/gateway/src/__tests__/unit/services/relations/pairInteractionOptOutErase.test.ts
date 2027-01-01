/**
 * À l'opposition, les compteurs d'une paire sans lien choisi sont effacés
 * (#14682, RGPD art. 21) — et ne sont pas reconstitués quand l'opposition
 * est levée : le comptage repart de zéro. Les paires à lien choisi
 * (Connaissance acceptée ou au-dessus) gardent leurs compteurs : la
 * finalité éligibilité Proche et Sang continue de s'y appliquer.
 *
 * Les témoins passent par la relecture déclenchée à l'écriture des réglages
 * de confidentialité (`revisitAutoAcquaintancesOnPrivacyWrite`) et lisent
 * l'ÉTAT des lignes `PairInteractionDay` après coup.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { revisitAutoAcquaintancesOnPrivacyWrite } from '../../../../services/relations/autoAcquaintance';
import { recordPairInteraction } from '../../../../services/relations/pairInteractionRecorder';
import { pairInteractionStore } from '../../../helpers/pair-interaction-store';

const ME = '5f0000000000000000000001';
const NO_LINK = '5f0000000000000000000002';
const FRIEND = '5f0000000000000000000003';
const AUTO_PEER = '5f0000000000000000000004';
const EXPLICIT_PEER = '5f0000000000000000000005';
const UNILATERAL_PEER = '5f0000000000000000000006';
const ADULT = new Date('1990-01-01T00:00:00Z');
const MINOR = new Date('2012-01-01T00:00:00Z');
const NOW = new Date('2026-11-02T10:00:00Z');

const user = (id: string, birthDate: Date = ADULT) => ({ id, birthDate, blockedUserIds: [] });

const dayRow = (
  id: string,
  userLowId: string,
  userHighId: string,
  day: string,
  counters: Record<string, number>,
) => ({
  id, userLowId, userHighId, day: new Date(`${day}T00:00:00Z`),
  expiresAt: new Date('2027-03-01T00:00:00Z'), ...counters,
});

const explicitPassages = (low: string, high: string, to: string) => [
  { actorId: low, from: 'PUBLIC', to, at: new Date('2026-10-20T00:00:00Z'), cause: 'explicit' },
  { actorId: high, from: 'PUBLIC', to, at: new Date('2026-10-20T00:00:00Z'), cause: 'explicit' },
];
const autoPassages = (low: string, high: string) => [
  { actorId: low, from: 'PUBLIC', to: 'ACQUAINTANCE', at: new Date('2026-10-20T00:00:00Z'), cause: 'auto-acquaintance' },
  { actorId: high, from: 'PUBLIC', to: 'ACQUAINTANCE', at: new Date('2026-10-20T00:00:00Z'), cause: 'auto-acquaintance' },
];

const link = (
  id: string,
  low: string,
  high: string,
  grantedByLow: string,
  grantedByHigh: string,
  origin: string,
  transitions: readonly Record<string, unknown>[] = [],
) => ({
  id, userLowId: low, userHighId: high, grantedByLow, grantedByHigh,
  levelSince: new Date('2026-10-20T00:00:00Z'), origin, transitions: [...transitions],
});

/**
 * Monde dont les préférences sont mutables : `setPrivacy` pose (ou, avec
 * `undefined`, retire) le choix stocké d'une personne, lu par la relecture
 * comme par l'enregistreur.
 */
function world(params: {
  readonly myBirthDate?: Date;
  readonly days?: readonly Record<string, unknown>[];
  readonly relations?: readonly Record<string, unknown>[];
  readonly friendRequests?: readonly Record<string, unknown>[];
} = {}) {
  const store = pairInteractionStore({
    users: [user(ME, params.myBirthDate ?? ADULT), user(NO_LINK), user(FRIEND), user(AUTO_PEER), user(EXPLICIT_PEER), user(UNILATERAL_PEER)],
    days: params.days as never,
    relations: params.relations as never,
    friendRequests: params.friendRequests as never,
  });
  const table: Record<string, Record<string, unknown>> = {};
  (store.prisma as unknown as { userPreferences: unknown }).userPreferences = {
    findMany: async (args: { where?: { userId?: { in?: string[] } } }) => {
      const ids = args?.where?.userId?.in;
      return (ids ?? Object.keys(table)).filter((id) => table[id]).map((id) => ({ userId: id, privacy: table[id] }));
    },
  };
  return {
    store,
    setPrivacy: (userId: string, value: unknown) => {
      if (value === undefined) delete table[userId];
      else table[userId] = { autoAcquaintance: value };
    },
    revisit: (userId: string) => revisitAutoAcquaintancesOnPrivacyWrite(store.prisma as never, { userId, now: () => NOW }),
  };
}

const pairKeys = (store: ReturnType<typeof world>['store']) =>
  store.days().map((d) => `${d.userLowId}|${d.userHighId}|${(d.day as Date).toISOString()}`).sort();

describe('opposition à l’écriture : effacement des compteurs sans lien choisi (#14682)', () => {
  it('false : les paires sans lien choisi sont effacées, les liens choisis et les paires étrangères sont conservés', async () => {
    const { store, setPrivacy, revisit } = world({
      days: [
        dayRow('dd0000000000000000000001', ME, NO_LINK, '2026-10-31', { byLowMessage: 2, byHighMessage: 1 }),
        dayRow('dd0000000000000000000002', ME, NO_LINK, '2026-11-01', { byLowReaction: 3 }),
        dayRow('dd0000000000000000000003', ME, AUTO_PEER, '2026-11-01', { byLowMessage: 4, byHighMessage: 4 }),
        dayRow('dd0000000000000000000004', ME, UNILATERAL_PEER, '2026-11-01', { byLowMessage: 1 }),
        dayRow('dd0000000000000000000005', ME, FRIEND, '2026-11-01', { byLowMessage: 4, byHighMessage: 2 }),
        dayRow('dd0000000000000000000006', ME, FRIEND, '2026-10-31', { byLowReaction: 1 }),
        dayRow('dd0000000000000000000007', ME, EXPLICIT_PEER, '2026-11-01', { byLowPostView: 2, byHighPostView: 1 }),
        dayRow('dd0000000000000000000008', NO_LINK, FRIEND, '2026-11-01', { byLowMessage: 7 }),
      ],
      relations: [
        link('aa0000000000000000000001', ME, AUTO_PEER, 'ACQUAINTANCE', 'ACQUAINTANCE', 'auto-acquaintance', autoPassages(ME, AUTO_PEER)),
        link('aa0000000000000000000002', ME, FRIEND, 'FRIEND', 'FRIEND', 'request', explicitPassages(ME, FRIEND, 'FRIEND')),
        link('aa0000000000000000000003', ME, EXPLICIT_PEER, 'ACQUAINTANCE', 'ACQUAINTANCE', 'request', explicitPassages(ME, EXPLICIT_PEER, 'ACQUAINTANCE')),
        link('aa0000000000000000000004', ME, UNILATERAL_PEER, 'ACQUAINTANCE', 'PUBLIC', 'request', explicitPassages(ME, UNILATERAL_PEER, 'ACQUAINTANCE')),
      ],
    });

    setPrivacy(ME, false);
    await revisit(ME);

    expect(pairKeys(store)).toEqual([
      `${ME}|${FRIEND}|2026-10-31T00:00:00.000Z`,
      `${ME}|${FRIEND}|2026-11-01T00:00:00.000Z`,
      `${ME}|${EXPLICIT_PEER}|2026-11-01T00:00:00.000Z`,
      `${NO_LINK}|${FRIEND}|2026-11-01T00:00:00.000Z`,
    ]);
    const friendDay = store.days().find((d) => d.userHighId === FRIEND && (d.day as Date).toISOString() === '2026-11-01T00:00:00.000Z');
    expect(friendDay).toMatchObject({ byLowMessage: 4, byHighMessage: 2 });
    const explicitDay = store.days().find((d) => d.userHighId === EXPLICIT_PEER);
    expect(explicitDay).toMatchObject({ byLowPostView: 2, byHighPostView: 1 });
  });

  it('l’opposition de l’autre membre efface aussi la paire (auteur = celui qui s’oppose)', async () => {
    const { store, setPrivacy, revisit } = world({
      days: [dayRow('dd0000000000000000000001', ME, NO_LINK, '2026-11-01', { byLowMessage: 3, byHighMessage: 2 })],
    });

    setPrivacy(NO_LINK, false);
    await revisit(NO_LINK);

    expect(store.days()).toHaveLength(0);
  });

  it('le relèvement ne restaure rien : le comptage repart de zéro', async () => {
    const { store, setPrivacy, revisit } = world({
      days: [dayRow('dd0000000000000000000001', ME, NO_LINK, '2026-10-31', { byLowMessage: 3, byHighMessage: 5 })],
    });

    setPrivacy(ME, false);
    await revisit(ME);
    expect(store.days()).toHaveLength(0);

    setPrivacy(ME, true);
    expect(await recordPairInteraction(store.prisma, { actorId: ME, otherId: NO_LINK, nature: 'message', at: NOW })).toBe('recorded');

    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ userLowId: ME, userHighId: NO_LINK, day: new Date('2026-11-02T00:00:00Z'), byLowMessage: 1 });
    expect(store.days()[0].byHighMessage).toBeUndefined();
  });

  it('une amitié acceptée sans ligne de lien garde ses compteurs', async () => {
    const { store, setPrivacy, revisit } = world({
      days: [dayRow('dd0000000000000000000001', ME, FRIEND, '2026-11-01', { byLowMessage: 3 })],
      friendRequests: [{ id: 'fa0000000000000000000001', senderId: ME, receiverId: FRIEND, status: 'accepted', respondedAt: NOW, updatedAt: NOW }],
    });

    setPrivacy(ME, false);
    await revisit(ME);

    expect(store.days()).toHaveLength(1);
  });

  it('une amitié acceptée pendant le parcours des autres paires garde ses compteurs', async () => {
    const { store, setPrivacy, revisit } = world({
      days: [
        dayRow('dd0000000000000000000001', ME, NO_LINK, '2026-11-01', { byLowMessage: 1 }),
        dayRow('dd0000000000000000000002', ME, FRIEND, '2026-11-01', { byLowMessage: 3 }),
      ],
      relations: [link('aa0000000000000000000001', ME, FRIEND, 'PUBLIC', 'PUBLIC', 'request')],
    });
    const db = store.prisma as unknown as {
      userRelation: { findUnique: (args: unknown) => Promise<unknown> };
      pairInteractionDay: { deleteMany: (args: unknown) => Promise<unknown> };
    };
    const [read, erase] = [db.userRelation.findUnique, db.pairInteractionDay.deleteMany];
    let accepted = false;
    db.pairInteractionDay.deleteMany = async (args) => { const out = await erase(args); accepted = true; return out; };
    db.userRelation.findUnique = async (args) => {
      const row = (await read(args)) as Record<string, unknown> | null;
      return row && accepted ? { ...row, grantedByLow: 'FRIEND', grantedByHigh: 'FRIEND' } : row;
    };

    setPrivacy(ME, false);
    await revisit(ME);

    expect(pairKeys(store)).toEqual([`${ME}|${FRIEND}|2026-11-01T00:00:00.000Z`]);
  });

  it('une paire illisible garde ses compteurs sans empêcher l’effacement des autres', async () => {
    const { store, setPrivacy, revisit } = world({
      days: [
        dayRow('dd0000000000000000000001', ME, FRIEND, '2026-11-01', { byLowMessage: 3 }),
        dayRow('dd0000000000000000000002', ME, NO_LINK, '2026-11-01', { byLowMessage: 1 }),
      ],
    });
    const db = store.prisma as unknown as { userRelation: { findUnique: (args: unknown) => Promise<unknown> } };
    const read = db.userRelation.findUnique;
    db.userRelation.findUnique = async (args) => {
      if (JSON.stringify(args).includes(FRIEND)) throw new Error('mongo');
      return read(args);
    };

    setPrivacy(ME, false);
    await revisit(ME);

    expect(pairKeys(store)).toEqual([`${ME}|${FRIEND}|2026-11-01T00:00:00.000Z`]);
  });

  it('au-delà d’une page de jours, toutes les paires sont lues', async () => {
    const hex = (n: number) => n.toString(16).padStart(4, '0');
    const { store, setPrivacy, revisit } = world({
      days: Array.from({ length: 1001 }, (_, n) => dayRow(`dd00000000000000000${hex(n)}0`, ME, `6f00000000000000000${hex(n)}0`, '2026-11-01', { byHighPostView: 1 })),
    });

    setPrivacy(ME, false);
    await revisit(ME);

    expect(store.days()).toHaveLength(0);
  });

  it('un effacement en panne n’empêche pas le retrait de la Connaissance automatique', async () => {
    const { store, setPrivacy, revisit } = world({
      days: [dayRow('dd0000000000000000000001', ME, AUTO_PEER, '2026-11-01', { byLowMessage: 3 })],
      relations: [link('aa0000000000000000000001', ME, AUTO_PEER, 'ACQUAINTANCE', 'ACQUAINTANCE', 'auto-acquaintance', autoPassages(ME, AUTO_PEER))],
    });
    (store.prisma as unknown as { pairInteractionDay: { deleteMany: () => Promise<never> } }).pairInteractionDay.deleteMany = async () => { throw new Error('mongo'); };

    setPrivacy(ME, false);
    await revisit(ME);

    expect(store.relations()[0]).toMatchObject({ grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC' });
  });

  it('mineur déclaré sans choix : rien n’est effacé', async () => {
    const { store, revisit } = world({
      myBirthDate: MINOR,
      days: [
        dayRow('dd0000000000000000000001', ME, NO_LINK, '2026-11-01', { byLowMessage: 2 }),
        dayRow('dd0000000000000000000002', ME, FRIEND, '2026-11-01', { byLowMessage: 1 }),
      ],
    });

    await revisit(ME);

    expect(store.days()).toHaveLength(2);
  });

  it('true stocké ou valeur non booléenne : rien n’est effacé', async () => {
    const enabled = world({
      days: [dayRow('dd0000000000000000000001', ME, NO_LINK, '2026-11-01', { byLowMessage: 2 })],
    });
    enabled.setPrivacy(ME, true);
    await enabled.revisit(ME);
    expect(enabled.store.days()).toHaveLength(1);

    const nonBoolean = world({
      days: [dayRow('dd0000000000000000000001', ME, NO_LINK, '2026-11-01', { byLowMessage: 2 })],
    });
    nonBoolean.setPrivacy(ME, 'false');
    await nonBoolean.revisit(ME);
    expect(nonBoolean.store.days()).toHaveLength(1);
  });
});
