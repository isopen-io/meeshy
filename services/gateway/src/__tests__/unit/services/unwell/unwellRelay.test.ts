/**
 * « JE NE ME SENS PAS BIEN » (#18749, SAN-02) — d'un geste, mes Sangs sont prévenus : l'état dans
 * `user:<Sang>` (depuis, à la minute), l'annonce SyncPill s'il est en conversation avec moi, et un push
 * NEUTRE. Rien sans mon accord global propre ; chaque Sang servi par défaut, chacun excluable ; un
 * collègue de l'équipe sans lien n'est servi que par un accord stocké (G2). « Ça va mieux » efface chez tous.
 *
 * @jest-environment node
 */
import { afterEach, describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { UNWELL_CONSENT_VERSION } from '@meeshy/shared/types/unwell';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import {
  clearUnwell,
  declareUnwell,
  reconcileUnwellOfAccount,
  refreshUnwellBetween,
  unwellSnapshotFor,
  withdrawUnwellConsent,
  type UnwellPush,
  type UnwellRelayDeps,
} from '../../../../services/unwell/unwellRelay';
import { ADULT_BIRTH, messagingWorld, table, type CircleLink } from '../../../helpers/messaging-circle-world';
import { batteryCacheInMemory } from '../battery/batteryWorld';

const PERSONNE = '6400000000000000000000e1';
const SANG = '6400000000000000000000b1';
const SANG_EXCLU = '6400000000000000000000b2';
const SANG_2 = '6400000000000000000000b3';
const PROCHE = '6400000000000000000000c1';
const BLOQUEUR = '6400000000000000000000d1';
const ANALYSTE = '6400000000000000000000a1';
const ADMIN = '6400000000000000000000a2';

const KEY = Buffer.alloc(32, 7).toString('base64');
const T0 = Date.parse('2026-11-30T14:10:37.000Z');
const MIN = 60_000;
const CONSENT = { unwellAlertConsentedAt: new Date('2026-11-30T09:00:00.000Z'), unwellAlertConsentVersion: UNWELL_CONSENT_VERSION };
const MINOR_BIRTH = new Date('2014-01-01T00:00:00.000Z');

type Emission = { readonly room: string; readonly event: string; readonly data: Record<string, unknown> };

const LIENS: readonly CircleLink[] = [
  [PERSONNE, SANG, 'BLOOD'],
  [PERSONNE, SANG_EXCLU, 'BLOOD'],
  [PERSONNE, SANG_2, 'BLOOD'],
  [PERSONNE, PROCHE, 'CLOSE'],
  [PERSONNE, BLOQUEUR, 'BLOOD'],
];
const ROLE: Readonly<Record<string, string>> = { [ANALYSTE]: 'ANALYST', [ADMIN]: 'ADMIN' };

type Options = {
  readonly role?: string;
  readonly consent?: Readonly<Record<string, unknown>>;
  readonly birthDate?: Date;
  readonly enConversation?: readonly string[];
  readonly accordsStockes?: readonly string[];
};

function monde(options: Options = {}) {
  const world = messagingWorld({
    links: LIENS,
    users: [PERSONNE, SANG, SANG_EXCLU, SANG_2, PROCHE, BLOQUEUR, ANALYSTE, ADMIN].map((id) => ({
      id,
      birthDate: id === PERSONNE ? (options.birthDate ?? ADULT_BIRTH) : ADULT_BIRTH,
      role: id === PERSONNE ? (options.role ?? 'USER') : (ROLE[id] ?? 'USER'),
      ...(id === BLOQUEUR ? { blockedUserIds: [PERSONNE] } : {}),
      ...(id === PERSONNE ? (options.consent ?? CONSENT) : {}),
    })),
  });
  const settings = table([
    { ownerId: PERSONNE, otherId: SANG_EXCLU, unwellShared: false },
    { ownerId: PERSONNE, otherId: PROCHE, unwellShared: true },
    ...(options.accordsStockes ?? []).map((otherId) => ({ ownerId: PERSONNE, otherId, unwellShared: true })),
  ]);
  const emissions: Emission[] = [];
  const pushes: UnwellPush[] = [];
  const conversing = new Set(options.enConversation ?? []);
  const cache = batteryCacheInMemory();
  const clock = { now: T0 };
  const verrou = { pris: false, prisApresLePush: false };
  const deps: UnwellRelayDeps = {
    prisma: { ...world.prisma, relationFeatureSetting: settings } as unknown as PrismaClient,
    cache: { ...cache, setnx: (key: string, value: string, ttl?: number) => (verrou.pris ? Promise.resolve(false) : cache.setnx(key, value, ttl)) },
    io: { to: (room: string) => ({ emit: (event: string, data: Record<string, unknown>) => emissions.push({ room, event, data }) }) } as unknown as UnwellRelayDeps['io'],
    now: () => clock.now,
    inConversation: async ({ readerIds }) => new Set(readerIds.filter((id) => conversing.has(id))),
    push: async (push) => {
      pushes.push(push);
      if (verrou.prisApresLePush) verrou.pris = true;
      return true;
    },
  };
  const user = (id: string) => world.users.rows.find((r) => r.id === id) as Record<string, unknown>;
  return {
    deps,
    cache,
    emissions,
    pushes,
    declarer: () => declareUnwell(deps, { userId: PERSONNE }),
    verrouPrisApresLePush: () => {
      verrou.prisApresLePush = true;
    },
    libererVerrou: () => {
      verrou.pris = false;
      verrou.prisApresLePush = false;
    },
    allerMieux: () => clearUnwell(deps, PERSONNE),
    avancer: (ms: number) => {
      clock.now += ms;
    },
    exclure: (otherId: string) => {
      const row = settings.rows.find((r) => r.ownerId === PERSONNE && r.otherId === otherId);
      if (row) row.unwellShared = false;
      else settings.rows.push({ ownerId: PERSONNE, otherId, unwellShared: false });
    },
    retirerAccord: () => withdrawUnwellConsent(deps, PERSONNE, async () => {
      Object.assign(user(PERSONNE), { unwellAlertConsentedAt: null, unwellAlertConsentVersion: null });
    }),
    changerRole: (id: string, role: string) => Object.assign(user(id), { role }),
    desactiver: (id: string) => Object.assign(user(id), { deactivatedAt: new Date(clock.now) }),
    vers: (id: string) => emissions.filter((e) => e.room === ROOMS.user(id)),
    poussesA: (id: string) => pushes.filter((p) => p.readerId === id).map((p) => p.kind),
  };
}

const ETAT = { userId: PERSONNE, since: '2026-11-30T14:10:00.000Z', expiresAt: '2026-12-01T02:11:00.000Z' };

afterEach(() => {
  delete process.env.SECRETS_AT_REST_KEY;
});

describe('la déclaration', () => {
  it('chaque Sang est servi par défaut : l\'état à la minute dans user:<Sang>, et un push « declared » ; l\'émetteur sait à combien', async () => {
    const m = monde();
    expect(await m.declarer()).toEqual({ kind: 'recorded', state: ETAT, servedCount: 2 });
    for (const id of [SANG, SANG_2]) {
      expect(m.vers(id)).toEqual([{ room: ROOMS.user(id), event: SERVER_EVENTS.UNWELL_DECLARED, data: { userId: PERSONNE, state: ETAT } }]);
      expect(m.poussesA(id)).toEqual(['declared']);
    }
  });

  it('un Sang exclu, un Proche (même avec un accord stocké), un bloqueur, l\'équipe face à un utilisateur : rien', async () => {
    const m = monde();
    await m.declarer();
    for (const id of [SANG_EXCLU, PROCHE, BLOQUEUR, ANALYSTE, ADMIN]) {
      expect(m.vers(id)).toEqual([]);
      expect(m.poussesA(id)).toEqual([]);
    }
  });

  it('sans accord global, avec une version périmée, ou sous 15 ans déclarés : refusé, rien n\'est rangé ni servi', async () => {
    for (const options of [
      { consent: {} },
      { consent: { ...CONSENT, unwellAlertConsentVersion: '2026-01-01' } },
      { birthDate: MINOR_BIRTH },
    ]) {
      const m = monde(options);
      expect(await m.declarer()).toEqual({ kind: 'consent-required' });
      expect(m.emissions).toEqual([]);
      expect(m.pushes).toEqual([]);
      expect(m.cache.entries.size).toBe(0);
    }
  });

  it('G2 — entre comptes de l\'équipe sans lien : rien par défaut ; servi sur un accord stocké', async () => {
    const parDefaut = monde({ role: 'ANALYST' });
    await parDefaut.declarer();
    expect(parDefaut.vers(ANALYSTE)).toEqual([]);
    expect(parDefaut.vers(ADMIN)).toEqual([]);
    const accorde = monde({ role: 'ANALYST', accordsStockes: [ADMIN] });
    await accorde.declarer();
    expect(accorde.vers(ADMIN)).toHaveLength(1);
    expect(accorde.vers(ANALYSTE)).toEqual([]);
  });

  it('déjà déclaré : rien n\'est repoussé, l\'état servi reste le même', async () => {
    const m = monde();
    await m.declarer();
    m.avancer(20 * MIN);
    expect(await m.declarer()).toEqual({ kind: 'deduplicated', state: ETAT, servedCount: 2 });
    expect(m.vers(SANG)).toHaveLength(1);
    expect(m.poussesA(SANG)).toEqual(['declared']);
  });

  it('la SyncPill : l\'annonce seulement au Sang en conversation avec moi', async () => {
    const m = monde({ enConversation: [SANG] });
    await m.declarer();
    expect(m.vers(SANG)[0]?.data).toEqual({ userId: PERSONNE, state: ETAT, announcement: { kind: 'declared', at: '2026-11-30T14:10:00.000Z' } });
    expect(m.vers(SANG_2)[0]?.data).toEqual({ userId: PERSONNE, state: ETAT });
  });

  it('anti-abus : au-delà de trois déclarations poussées sur 24 h, l\'état se sert sans push', async () => {
    const m = monde();
    for (let i = 0; i < 4; i += 1) {
      await m.declarer();
      await m.allerMieux();
      m.avancer(MIN);
    }
    expect(m.poussesA(SANG).filter((kind) => kind === 'declared')).toHaveLength(3);
    expect(m.vers(SANG).filter((e) => e.event === SERVER_EVENTS.UNWELL_DECLARED)).toHaveLength(4);
  });

  it('au repos, scellé : aucune clé ne porte l\'identifiant du compte, aucune valeur l\'instant en clair', async () => {
    process.env.SECRETS_AT_REST_KEY = KEY;
    const m = monde();
    await m.declarer();
    expect([...m.cache.entries.keys()].some((key) => key.includes(PERSONNE))).toBe(false);
    expect([...m.cache.entries.values()].some((entry) => entry.value.includes('2026-11-30T14:10'))).toBe(false);
  });
});

describe('M1 — un état rangé et poussé ne remonte jamais une erreur, et la levée suit toujours la bannière', () => {
  it('le verrou reste pris après les pushes : la déclaration répond rangée, et « ça va mieux » lève quand même chaque bannière livrée', async () => {
    const m = monde();
    m.verrouPrisApresLePush();
    expect(await m.declarer()).toEqual({ kind: 'recorded', state: ETAT, servedCount: 2 });
    m.libererVerrou();
    expect(await m.allerMieux()).toBe(true);
    for (const id of [SANG, SANG_2]) expect(m.poussesA(id)).toEqual(['declared', 'lifted']);
  });

  it('le verrou reste pris après les pushes : le retrait de l\'accord lève aussi chaque bannière livrée, et rien ne reste au repos', async () => {
    const m = monde();
    m.verrouPrisApresLePush();
    await m.declarer();
    m.libererVerrou();
    await m.retirerAccord();
    for (const id of [SANG, SANG_2]) expect(m.poussesA(id)).toEqual(['declared', 'lifted']);
    expect([...m.cache.entries.keys()].filter((key) => !key.startsWith('unwell:pushed:'))).toEqual([]);
  });
});

describe('« Ça va mieux »', () => {
  it('efface chez tous les Sangs servis (better) et remplace la bannière livrée ; rien à effacer ensuite', async () => {
    const m = monde();
    await m.declarer();
    expect(await m.allerMieux()).toBe(true);
    for (const id of [SANG, SANG_2]) {
      expect(m.vers(id).at(-1)).toEqual({ room: ROOMS.user(id), event: SERVER_EVENTS.UNWELL_CLEARED, data: { userId: PERSONNE, reason: 'better' } });
      expect(m.poussesA(id)).toEqual(['declared', 'lifted']);
    }
    expect(await m.allerMieux()).toBe(false);
    expect(await unwellSnapshotFor(m.deps, SANG)).toEqual({ items: [] });
  });
});

describe('le retrait', () => {
  it('le retrait de l\'accord global efface chez tous (withdrawn), lève la bannière, et ferme la collecte', async () => {
    const m = monde();
    await m.declarer();
    await m.retirerAccord();
    expect(m.vers(SANG).at(-1)?.data).toEqual({ userId: PERSONNE, reason: 'withdrawn' });
    expect(m.poussesA(SANG)).toEqual(['declared', 'lifted']);
    expect(await m.declarer()).toEqual({ kind: 'consent-required' });
    expect(await unwellSnapshotFor(m.deps, SANG)).toEqual({ items: [] });
  });

  it('exclure UN Sang après la déclaration : lui seul perd l\'état et sa bannière', async () => {
    const m = monde();
    await m.declarer();
    m.exclure(SANG);
    await refreshUnwellBetween(m.deps, { userA: PERSONNE, userB: SANG });
    expect(m.vers(SANG).at(-1)?.data).toEqual({ userId: PERSONNE, reason: 'withdrawn' });
    expect(m.poussesA(SANG)).toEqual(['declared', 'lifted']);
    expect(m.poussesA(SANG_2)).toEqual(['declared']);
  });

  it('un collègue qui perd son rôle d\'équipe perd l\'état et sa bannière', async () => {
    const m = monde({ role: 'ANALYST', accordsStockes: [ADMIN] });
    await m.declarer();
    m.changerRole(ADMIN, 'USER');
    await reconcileUnwellOfAccount(m.deps, ADMIN);
    expect(m.vers(ADMIN).at(-1)?.data).toEqual({ userId: PERSONNE, reason: 'withdrawn' });
    expect(m.poussesA(ADMIN)).toEqual(['declared', 'lifted']);
  });
});

describe('le rattrapage', () => {
  it('le Sang servi retrouve l\'état ; un exclu, un Proche : rien ; après 12 h : rien', async () => {
    const m = monde();
    await m.declarer();
    expect(await unwellSnapshotFor(m.deps, SANG)).toEqual({ items: [ETAT] });
    expect(await unwellSnapshotFor(m.deps, SANG_EXCLU)).toEqual({ items: [] });
    expect(await unwellSnapshotFor(m.deps, PROCHE)).toEqual({ items: [] });
    m.avancer(12 * 60 * MIN);
    expect(await unwellSnapshotFor(m.deps, SANG)).toEqual({ items: [] });
  });

  it('après 12 h, une nouvelle déclaration repart', async () => {
    const m = monde();
    await m.declarer();
    m.avancer(12 * 60 * MIN + MIN);
    expect((await m.declarer()).kind).toBe('recorded');
    expect(m.poussesA(SANG)).toEqual(['declared', 'declared']);
  });
});
