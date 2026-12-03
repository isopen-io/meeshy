/**
 * AUDIT ADVERSARIAL du sommeil déduit (#18740, commit 7aac46d07) — témoins ROUGES des constats.
 *
 * Chaque `it` décrit le comportement ATTENDU par la décision
 * (`decisions/2026-11-30-le-sommeil-deduit-se-partage-sous-un-accord-propre-18740.md`) ; il tombe
 * sur le code livré. Aucun code de production n'est touché ici.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { SLEEP_CONSENT_VERSION } from '@meeshy/shared/types/sleep';
import { relationPairKey } from '@meeshy/shared/types/relation';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { refreshSleepBetween, reportSleep, sleepSnapshotFor, withdrawSleepConsent, type SleepRelayDeps } from '../../../../services/sleep/sleepRelay';
import { readSleep } from '../../../../services/sleep/sleepStore';
import { withdrawRitualSharesOfUser, withdrawSharesAfterDrop, withdrawSharesTheLinkDoesNotOpen } from '../../../../services/relations/ritualShareWithdrawal';
import { ADULT_BIRTH, messagingWorld, table, type CircleLink, type Row } from '../../../helpers/messaging-circle-world';
import { batteryCacheInMemory } from '../battery/batteryWorld';

const PERSONNE = '6500000000000000000000e1';
const SANG = '6500000000000000000000b1';
const PROCHE = '6500000000000000000000c1';
const ADMIN = '6500000000000000000000a2';

const T0 = Date.parse('2026-11-30T22:41:13.000Z');
const MIN = 60_000;
const iso = (ms: number): string => new Date(ms).toISOString();
const CONSENT = { sleepSharingConsentedAt: new Date('2026-11-29T00:00:00.000Z'), sleepSharingConsentVersion: SLEEP_CONSENT_VERSION };

type Emission = { readonly room: string; readonly event: string; readonly data: Record<string, unknown> };

const LIENS: readonly CircleLink[] = [
  [PERSONNE, SANG, 'BLOOD'],
  [PERSONNE, PROCHE, 'CLOSE'],
];

function monde(options: { readonly personneRole?: string } = {}) {
  const world = messagingWorld({
    links: LIENS,
    users: [PERSONNE, SANG, PROCHE, ADMIN].map((id) => ({
      id,
      birthDate: ADULT_BIRTH,
      role: id === ADMIN ? 'ADMIN' : id === PERSONNE ? (options.personneRole ?? 'USER') : 'USER',
      ...(id === PERSONNE ? CONSENT : {}),
    })),
  });
  const rows = table([
    { ownerId: PERSONNE, otherId: SANG, sleepShared: true },
    { ownerId: PERSONNE, otherId: PROCHE, sleepShared: true },
    { ownerId: PERSONNE, otherId: ADMIN, sleepShared: true },
  ]);
  const settings = { ...rows, findUnique: (args: { where: Row; select?: Record<string, unknown> }) => rows.findUnique({ ...args, where: (args.where.ownerId_otherId as Row | undefined) ?? args.where }) };
  const notification = { findRaw: async () => [], deleteMany: async () => ({ count: 0 }) };
  const emissions: Emission[] = [];
  const clock = { now: T0 };
  const prisma = { ...world.prisma, relationFeatureSetting: settings, notification } as unknown as PrismaClient;
  const deps: SleepRelayDeps = {
    prisma,
    cache: batteryCacheInMemory(),
    io: { to: (room: string) => ({ emit: (event: string, data: Record<string, unknown>) => emissions.push({ room, event, data }) }) } as unknown as SleepRelayDeps['io'],
    now: () => clock.now,
    inConversation: async () => new Set<string>(),
    isTrackedDevice: async () => true,
  };
  const user = (id: string) => world.users.rows.find((r) => r.id === id) as Record<string, unknown>;
  const report = (d: SleepRelayDeps, state: 'asleep' | 'awake') =>
    reportSleep(d, { userId: PERSONNE, sessionId: 's1', report: { state, since: iso(clock.now), source: 'inferred' } });
  return {
    deps,
    prisma,
    rows,
    world,
    user,
    report,
    avancer: (ms: number) => { clock.now += ms; },
    retirerAccordAvec: (d: SleepRelayDeps) => withdrawSleepConsent(d, PERSONNE, async () => {
      Object.assign(user(PERSONNE), { sleepSharingConsentedAt: null, sleepSharingConsentVersion: null });
    }),
    vers: (userId: string) => emissions.filter((e) => e.room === ROOMS.user(userId)),
  };
}

describe('constat 1 — l\'accord est jugé HORS du verrou : un rapport qui croise le retrait est RANGÉ', () => {
  it('un rapport parti avant le retrait et rangé après ne range rien : la collecte est fermée', async () => {
    const m = monde();
    let crossed = false;
    const racing: SleepRelayDeps = {
      ...m.deps,
      // Le hook s'exécute APRÈS `sleepConsentGiven` et AVANT `withSleepLock` : la fenêtre réelle d'un retrait concurrent.
      isTrackedDevice: async () => {
        if (!crossed) {
          crossed = true;
          await m.retirerAccordAvec(m.deps);
        }
        return true;
      },
    };
    const outcome = await m.report(racing, 'asleep');
    expect(outcome).toBe('consent-required');
    expect(await readSleep(m.deps.cache, PERSONNE)).toBeNull();
  });

  it('…et ce qui a été rangé pendant le retrait n\'est pas servi après un nouvel accord', async () => {
    const m = monde();
    let crossed = false;
    const racing: SleepRelayDeps = {
      ...m.deps,
      isTrackedDevice: async () => {
        if (!crossed) {
          crossed = true;
          await m.retirerAccordAvec(m.deps);
        }
        return true;
      },
    };
    await m.report(racing, 'asleep');
    m.avancer(30 * MIN);
    Object.assign(m.user(PERSONNE), CONSENT);
    expect((await sleepSnapshotFor(m.deps, SANG)).items).toEqual([]);
  });
});

describe('constat 2 — un accord devenu caduc hors du retrait (texte changé, âge déclaré) n\'efface pas chez tous', () => {
  it('au premier rejeu d\'une paire, la clé disparaît : TOUS les lecteurs du registre reçoivent l\'effacement', async () => {
    const m = monde();
    await m.report(m.deps, 'asleep');
    expect(m.vers(SANG).at(-1)?.event).toBe(SERVER_EVENTS.SLEEP_UPDATED);
    Object.assign(m.user(PERSONNE), { sleepSharingConsentVersion: '2026-11-01' });
    await refreshSleepBetween(m.deps, { userA: PERSONNE, userB: PROCHE });
    expect(m.vers(PROCHE).at(-1)?.event).toBe(SERVER_EVENTS.SLEEP_CLEARED);
    expect(m.vers(SANG).at(-1)?.event).toBe(SERVER_EVENTS.SLEEP_CLEARED);
  });

  it('un rapport refusé pour accord caduc efface l\'état déjà servi, au lieu de le laisser jusqu\'à 16 h', async () => {
    const m = monde();
    await m.report(m.deps, 'asleep');
    Object.assign(m.user(PERSONNE), { birthDate: new Date('2013-01-01T00:00:00.000Z') });
    expect(await m.report(m.deps, 'awake')).toBe('consent-required');
    expect(m.vers(SANG).at(-1)?.event).toBe(SERVER_EVENTS.SLEEP_CLEARED);
    expect(await readSleep(m.deps.cache, PERSONNE)).toBeNull();
  });
});

describe('constat 3 — l\'accord STOCKÉ du sommeil survit à ce qui éteint celui de la batterie', () => {
  const now = new Date('2026-12-01T10:00:00.000Z');

  it('un lien qui baisse sous Proche éteint l\'accord : remonté, il ne repart pas sans nouveau geste', async () => {
    const m = monde();
    await m.world.prisma.userRelation.updateMany({ where: relationPairKey(PERSONNE, PROCHE), data: { grantedByLow: 'FRIEND', grantedByHigh: 'FRIEND' } });
    await withdrawSharesAfterDrop(m.prisma as never, { actorId: PERSONNE, otherId: PROCHE, level: 'FRIEND', at: now });
    expect(m.rows.rows.find((r) => r.ownerId === PERSONNE && r.otherId === PROCHE)?.sleepShared).not.toBe(true);
  });

  it('la fin d\'un rôle d\'équipe éteint l\'accord donné à un collègue sans lien', async () => {
    const m = monde({ personneRole: 'USER' });
    await withdrawSharesTheLinkDoesNotOpen(m.prisma as never, { userId: PERSONNE, at: now });
    expect(m.rows.rows.find((r) => r.ownerId === PERSONNE && r.otherId === ADMIN)?.sleepShared).not.toBe(true);
  });

  it('un compte qui part (désactivation) éteint ses accords : une réactivation ne rallume rien', async () => {
    const m = monde();
    await withdrawRitualSharesOfUser(m.prisma as never, { userId: PERSONNE });
    expect(m.rows.rows.filter((r) => r.ownerId === PERSONNE && r.sleepShared === true)).toEqual([]);
  });
});
