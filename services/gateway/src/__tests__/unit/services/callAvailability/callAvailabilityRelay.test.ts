/**
 * « DISPO POUR UN APPEL » (#18743, TEL-07) — je dis à mes Amis que je peux être appelé·e : le statut dans
 * `user:<Ami>` (depuis, à la minute ; jusqu'à, minute supérieure), l'annonce SyncPill s'il est en conversation
 * avec moi, et un push à la pose. Dès Ami, sans accord supplémentaire ; chacun excluable ; le mode fantôme coupe
 * tout ; l'équipe (ANALYST+) se voit au niveau Sang (#16623). Je l'éteins à la main, ou il s'éteint seul.
 *
 * @jest-environment node
 */
import { afterEach, describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import {
  callAvailabilitySnapshotFor,
  clearCallAvailability,
  forgetCallAvailabilityOf,
  readCallAvailability,
  reconcileCallAvailabilityOfAccount,
  refreshCallAvailabilityAudience,
  refreshCallAvailabilityBetween,
  setCallAvailability,
  type CallAvailabilityPush,
  type CallAvailabilityRelayDeps,
} from '../../../../services/callAvailability/callAvailabilityRelay';
import { ADULT_BIRTH, messagingWorld, table, type CircleLink } from '../../../helpers/messaging-circle-world';
import { batteryCacheInMemory } from '../battery/batteryWorld';

const PERSONNE = '6400000000000000000000e1';
const AMI = '6400000000000000000000f1';
const AMI_EXCLU = '6400000000000000000000f2';
const SANG = '6400000000000000000000b1';
const CONNAISSANCE = '6400000000000000000000c1';
const BLOQUEUR = '6400000000000000000000d1';
const ANALYSTE = '6400000000000000000000a1';
const ADMIN = '6400000000000000000000a2';

const KEY = Buffer.alloc(32, 7).toString('base64');
const T0 = Date.parse('2026-12-04T16:29:40.000Z');
const MIN = 60_000;
const PARIS = 'Europe/Paris';

type Emission = { readonly room: string; readonly event: string; readonly data: Record<string, unknown> };

const LIENS: readonly CircleLink[] = [
  [PERSONNE, AMI, 'FRIEND'],
  [PERSONNE, AMI_EXCLU, 'FRIEND'],
  [PERSONNE, SANG, 'BLOOD'],
  [PERSONNE, CONNAISSANCE, 'ACQUAINTANCE'],
  [PERSONNE, BLOQUEUR, 'FRIEND'],
];
const ROLE: Readonly<Record<string, string>> = { [ANALYSTE]: 'ANALYST', [ADMIN]: 'ADMIN' };

type Options = {
  readonly role?: string;
  readonly fantome?: boolean;
  readonly enConversation?: readonly string[];
  readonly livre?: boolean;
};

function monde(options: Options = {}) {
  const world = messagingWorld({
    links: LIENS,
    users: [PERSONNE, AMI, AMI_EXCLU, SANG, CONNAISSANCE, BLOQUEUR, ANALYSTE, ADMIN].map((id) => ({
      id,
      birthDate: ADULT_BIRTH,
      role: id === PERSONNE ? (options.role ?? 'USER') : (ROLE[id] ?? 'USER'),
      ...(id === BLOQUEUR ? { blockedUserIds: [PERSONNE] } : {}),
      ...(id === PERSONNE && options.fantome ? { locationGhostAt: new Date(T0 - MIN) } : {}),
    })),
  });
  const settings = table([{ ownerId: PERSONNE, otherId: AMI_EXCLU, callAvailabilityShared: false }]);
  const emissions: Emission[] = [];
  const pushes: CallAvailabilityPush[] = [];
  const conversing = new Set(options.enConversation ?? []);
  const cache = batteryCacheInMemory();
  const clock = { now: T0 };
  const deps: CallAvailabilityRelayDeps = {
    prisma: { ...world.prisma, relationFeatureSetting: settings } as unknown as PrismaClient,
    cache,
    io: { to: (room: string) => ({ emit: (event: string, data: Record<string, unknown>) => emissions.push({ room, event, data }) }) } as unknown as CallAvailabilityRelayDeps['io'],
    now: () => clock.now,
    inConversation: async ({ readerIds }) => new Set(readerIds.filter((id) => conversing.has(id))),
    push: async (push) => {
      pushes.push(push);
      return options.livre ?? true;
    },
  };
  const user = (id: string) => world.users.rows.find((r) => r.id === id) as Record<string, unknown>;
  return {
    deps,
    cache,
    emissions,
    pushes,
    poser: (duration: 'hour' | 'evening' = 'hour') => setCallAvailability(deps, { userId: PERSONNE, duration, timeZone: PARIS }),
    eteindre: () => clearCallAvailability(deps, PERSONNE),
    avancer: (ms: number) => {
      clock.now += ms;
    },
    exclure: (otherId: string) => {
      const row = settings.rows.find((r) => r.ownerId === PERSONNE && r.otherId === otherId);
      if (row) row.callAvailabilityShared = false;
      else settings.rows.push({ ownerId: PERSONNE, otherId, callAvailabilityShared: false });
    },
    entrerEnFantome: () => Object.assign(user(PERSONNE), { locationGhostAt: new Date(clock.now) }),
    sortirDuFantome: () => Object.assign(user(PERSONNE), { locationGhostAt: null }),
    desactiver: (id: string) => Object.assign(user(id), { deactivatedAt: new Date(clock.now) }),
    vers: (id: string) => emissions.filter((e) => e.room === ROOMS.user(id)),
    poussesA: (id: string) => pushes.filter((p) => p.readerId === id).map((p) => p.kind),
  };
}

const ETAT = { userId: PERSONNE, since: '2026-12-04T16:29:00.000Z', until: '2026-12-04T17:30:00.000Z' };
const SERVIS = [AMI, SANG];
const JAMAIS = [AMI_EXCLU, CONNAISSANCE, BLOQUEUR, ANALYSTE, ADMIN];

afterEach(() => {
  delete process.env.SECRETS_AT_REST_KEY;
});

describe('la pose', () => {
  it('chaque Ami (et au-dessus) est servi par défaut : le statut dans user:<lecteur>, un push « available » ; l\'émetteur sait à combien', async () => {
    const m = monde();
    expect(await m.poser()).toEqual({ kind: 'recorded', state: ETAT, servedCount: 2 });
    for (const id of SERVIS) {
      expect(m.vers(id)).toEqual([{ room: ROOMS.user(id), event: SERVER_EVENTS.CALL_AVAILABILITY_UPDATED, data: { userId: PERSONNE, state: ETAT } }]);
      expect(m.poussesA(id)).toEqual(['available']);
    }
    expect(m.pushes.find((p) => p.readerId === AMI)).toEqual({ readerId: AMI, emitterId: PERSONNE, kind: 'available', until: '2026-12-04T17:29:40.000Z' });
  });

  it('une Connaissance, un Ami exclu, un bloqueur, l\'équipe face à un utilisateur : rien, pas même un indice', async () => {
    const m = monde();
    await m.poser();
    for (const id of JAMAIS) {
      expect(m.vers(id)).toEqual([]);
      expect(m.poussesA(id)).toEqual([]);
      expect(await callAvailabilitySnapshotFor(m.deps, id)).toEqual({ items: [] });
    }
  });

  it('entre comptes de l\'équipe, sans lien, le statut est servi (niveau Sang, #16623)', async () => {
    const m = monde({ role: 'ANALYST' });
    await m.poser();
    expect(m.vers(ADMIN)).toHaveLength(1);
    expect(m.poussesA(ADMIN)).toEqual(['available']);
  });

  it('en mode fantôme : rien n\'est servi ni poussé, mais mon statut reste le mien sur mes appareils', async () => {
    const m = monde({ fantome: true });
    expect(await m.poser()).toEqual({ kind: 'recorded', state: ETAT, servedCount: 0 });
    expect(m.emissions).toEqual([]);
    expect(m.pushes).toEqual([]);
    expect(await callAvailabilitySnapshotFor(m.deps, AMI)).toEqual({ items: [] });
    expect(await readCallAvailability(m.deps, PERSONNE)).toEqual({ available: true, since: ETAT.since, availableUntil: ETAT.until });
  });

  it('« ce soir » : jusqu\'à minuit à Paris', async () => {
    const m = monde();
    const outcome = await m.poser('evening');
    expect(outcome.state.until).toBe('2026-12-04T23:00:00.000Z');
  });

  it('reposer pendant un statut en cours remplace sa fin, sans push ni annonce, le début inchangé', async () => {
    const m = monde({ enConversation: [AMI] });
    await m.poser();
    m.avancer(10 * MIN);
    const evening = { ...ETAT, until: '2026-12-04T23:00:00.000Z' };
    expect(await m.poser('evening')).toEqual({ kind: 'extended', state: evening, servedCount: 2 });
    expect(m.vers(AMI).at(-1)?.data).toEqual({ userId: PERSONNE, state: evening });
    expect(m.poussesA(AMI)).toEqual(['available']);
  });

  it('la SyncPill : l\'annonce seulement au lecteur en conversation avec moi', async () => {
    const m = monde({ enConversation: [AMI] });
    await m.poser();
    expect(m.vers(AMI)[0]?.data).toEqual({ userId: PERSONNE, state: ETAT, announcement: { kind: 'available', at: ETAT.since } });
    expect(m.vers(SANG)[0]?.data).toEqual({ userId: PERSONNE, state: ETAT });
  });

  it('anti-abus : au-delà de trois poses poussées sur 24 h, le statut se sert sans push', async () => {
    const m = monde();
    for (let i = 0; i < 4; i += 1) {
      await m.poser();
      await m.eteindre();
      m.avancer(MIN);
    }
    expect(m.poussesA(AMI).filter((kind) => kind === 'available')).toHaveLength(3);
    expect(m.vers(AMI).filter((e) => e.event === SERVER_EVENTS.CALL_AVAILABILITY_UPDATED)).toHaveLength(4);
  });

  it('au repos, scellé : aucune clé ne porte l\'identifiant du compte, aucune valeur l\'instant en clair', async () => {
    process.env.SECRETS_AT_REST_KEY = KEY;
    const m = monde();
    await m.poser();
    expect([...m.cache.entries.keys()].some((key) => key.includes(PERSONNE))).toBe(false);
    expect([...m.cache.entries.values()].some((entry) => entry.value.includes('2026-12-04T16:29'))).toBe(false);
  });
});

describe('l\'extinction', () => {
  it('à la main : effacé chez tous les lecteurs servis (ended), la bannière livrée remplacée ; rien à effacer ensuite', async () => {
    const m = monde();
    await m.poser();
    expect(await m.eteindre()).toBe(true);
    for (const id of SERVIS) {
      expect(m.vers(id).at(-1)).toEqual({ room: ROOMS.user(id), event: SERVER_EVENTS.CALL_AVAILABILITY_CLEARED, data: { userId: PERSONNE, reason: 'ended' } });
      expect(m.poussesA(id)).toEqual(['available', 'ended']);
    }
    expect(await m.eteindre()).toBe(false);
    expect(await callAvailabilitySnapshotFor(m.deps, AMI)).toEqual({ items: [] });
    expect(await readCallAvailability(m.deps, PERSONNE)).toEqual({ available: false, since: null, availableUntil: null });
  });

  it('une pose dont le push n\'a été livré à aucun appareil ne pousse pas de fin', async () => {
    const m = monde({ livre: false });
    await m.poser();
    await m.eteindre();
    expect(m.poussesA(AMI)).toEqual(['available']);
    expect(m.vers(AMI).at(-1)?.data).toEqual({ userId: PERSONNE, reason: 'ended' });
  });

  it('seul, à la fin annoncée : plus servi, plus le mien, et une nouvelle pose repart', async () => {
    const m = monde();
    await m.poser();
    m.avancer(61 * MIN);
    expect(await callAvailabilitySnapshotFor(m.deps, AMI)).toEqual({ items: [] });
    expect(await readCallAvailability(m.deps, PERSONNE)).toEqual({ available: false, since: null, availableUntil: null });
    expect((await m.poser()).kind).toBe('recorded');
  });
});

describe('le retrait de l\'accès', () => {
  it('exclure UN Ami après la pose : lui seul perd le statut (withdrawn) et sa bannière', async () => {
    const m = monde();
    await m.poser();
    m.exclure(AMI);
    await refreshCallAvailabilityBetween(m.deps, { userA: PERSONNE, userB: AMI });
    expect(m.vers(AMI).at(-1)?.data).toEqual({ userId: PERSONNE, reason: 'withdrawn' });
    expect(m.poussesA(AMI)).toEqual(['available', 'ended']);
    expect(m.poussesA(SANG)).toEqual(['available']);
    expect(await callAvailabilitySnapshotFor(m.deps, AMI)).toEqual({ items: [] });
  });

  it('entrer en mode fantôme après la pose : effacé chez tous', async () => {
    const m = monde();
    await m.poser();
    m.entrerEnFantome();
    await refreshCallAvailabilityAudience(m.deps, PERSONNE);
    for (const id of SERVIS) expect(m.vers(id).at(-1)?.data).toEqual({ userId: PERSONNE, reason: 'withdrawn' });
    expect(await callAvailabilitySnapshotFor(m.deps, SANG)).toEqual({ items: [] });
  });

  it('un compte qui part est oublié : effacé chez tous (withdrawn), sa fin poussée, plus rien au repos', async () => {
    const m = monde();
    await m.poser();
    await forgetCallAvailabilityOf(m.deps, PERSONNE);
    for (const id of SERVIS) {
      expect(m.vers(id).at(-1)?.data).toEqual({ userId: PERSONNE, reason: 'withdrawn' });
      expect(m.poussesA(id)).toEqual(['available', 'ended']);
    }
    expect(await readCallAvailability(m.deps, PERSONNE)).toEqual({ available: false, since: null, availableUntil: null });
  });

  it('un compte désactivé : ses lecteurs perdent son statut', async () => {
    const m = monde();
    await m.poser();
    m.desactiver(PERSONNE);
    await reconcileCallAvailabilityOfAccount(m.deps, PERSONNE);
    for (const id of SERVIS) expect(m.vers(id).at(-1)?.data).toEqual({ userId: PERSONNE, reason: 'withdrawn' });
  });
});

describe('le rattrapage', () => {
  it('un lecteur qui se reconnecte ne prend pas le verrou d\'un émetteur SANS statut : ses poses ne s\'en trouvent pas ralenties', async () => {
    const m = monde();
    const verrous: string[] = [];
    const setnx = m.cache.setnx.bind(m.cache);
    m.cache.setnx = async (key: string, value: string, seconds: number) => {
      verrous.push(key);
      return setnx(key, value, seconds);
    };
    expect(await callAvailabilitySnapshotFor(m.deps, AMI)).toEqual({ items: [] });
    expect(verrous).toEqual([]);
  });

  it('à la connexion, un Ami relit le statut en cours ; il recevra ensuite son effacement', async () => {
    const m = monde();
    await m.poser();
    expect(await callAvailabilitySnapshotFor(m.deps, AMI)).toEqual({ items: [ETAT] });
    await m.eteindre();
    expect(m.vers(AMI).at(-1)?.data).toEqual({ userId: PERSONNE, reason: 'ended' });
  });

  it('sortir du mode fantôme pendant la pose : les lecteurs reçoivent le statut, sans push ni annonce', async () => {
    const m = monde({ fantome: true, enConversation: [AMI] });
    await m.poser();
    m.sortirDuFantome();
    await refreshCallAvailabilityAudience(m.deps, PERSONNE);
    for (const id of SERVIS) expect(m.vers(id)).toEqual([{ room: ROOMS.user(id), event: SERVER_EVENTS.CALL_AVAILABILITY_UPDATED, data: { userId: PERSONNE, state: ETAT } }]);
    expect(m.pushes).toEqual([]);
    for (const id of JAMAIS) expect(m.vers(id)).toEqual([]);
  });
});
