/**
 * Une ouverture interrompue n'est pas un code faux (#26124) : elle n'avance ni
 * l'échelle, ni la pause de l'échelle, ni les courriels, ni la destruction. Elle
 * a son compteur et ses pauses, qui ne détruisent jamais, parce que chaque
 * réponse à `startUnlock` permet à un client modifié d'essayer UN code sur place.
 */
import * as opaque from '@serenity-kit/opaque';
import { KernelVaultService, KERNEL_CATEGORIES, KERNEL_PENDING_ATTEMPT_MS, type KernelAlertRequest, type KernelInterruptedNotice, type KernelSideEffects } from '../KernelVaultService';
import { serenityKernelOpaqueServer, KERNEL_OPAQUE_SERVER_IDENTIFIER, type KernelOpaqueServer } from '../KernelOpaqueServer';
import { resetKernelLedger } from '../kernel-erase';
import { KERNEL_EVENT_TYPES, kernelJournalTypes } from '../kernel-journal';
import { kernelNotices } from '../kernel-effects';
import { fakeKernelPrisma } from './kernel-fake-prisma';
import { sealedKey } from './kernel-sealed-fixtures';

jest.setTimeout(120_000);

const USER = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const CODE = '483920';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const identifiers = { server: KERNEL_OPAQUE_SERVER_IDENTIFIER };

let serverSetup: string;
beforeAll(async () => {
  await opaque.ready;
  serverSetup = opaque.server.createSetup();
});

/** Ce que l'avis lit et marque : les événements de sécurité et le compte. */
function noticePrisma(now: () => Date) {
  let events: Array<{ id: string; eventType: string; createdAt: Date }> = [];
  return {
    securityEvent: {
      findFirst: async ({ where }: { where: { eventType: string; createdAt: { gt: Date } } }) => events.find((e) => e.eventType === where.eventType && e.createdAt > where.createdAt.gt) ?? null,
      create: async ({ data }: { data: { eventType: string } }) => { const row = { ...data, id: String(events.length), createdAt: now() }; events = [...events, row]; return row; },
      deleteMany: async ({ where }: { where: { id: string } }) => { events = events.filter((e) => e.id !== where.id); },
    },
    written: () => events.map(({ eventType }) => eventType),
    user: { findUnique: async () => ({ email: 'x@example.com', firstName: 'Awa', displayName: null, systemLanguage: 'fr', timezone: 'Europe/Paris' }) },
  };
}

async function openedVault(adapt: (server: KernelOpaqueServer) => KernelOpaqueServer = (server) => server) {
  const prisma = fakeKernelPrisma();
  let clock = new Date('2026-12-04T10:00:00Z');
  const alerts: KernelAlertRequest[] = [];
  const events: Array<{ eventType: string; description: string; severity: string }> = [];
  const notices: KernelInterruptedNotice[] = [];
  const effects: KernelSideEffects = {
    async sendInterruptedNotice(n) { notices.push(n); },
    async sendAlert(r) { alerts.push(r); },
    async recordSecurityEvent(e) { events.push(e); },
    emitState() {},
    async removeBlobs() {},
  };
  const service = new KernelVaultService({ prisma, opaque: adapt(serenityKernelOpaqueServer(serverSetup)), effects, now: () => clock });
  const advance = (ms: number) => { clock = new Date(clock.getTime() + ms); };

  const start = opaque.client.startRegistration({ password: CODE });
  const { registrationResponse } = await service.startSetup(USER, start.registrationRequest);
  const finish = opaque.client.finishRegistration({
    password: CODE, registrationResponse, clientRegistrationState: start.clientRegistrationState, identifiers, keyStretching: 'memory-constrained',
  });
  await service.finishSetup(USER, {
    registrationRecord: finish.registrationRecord,
    wrappedMasterKey: sealedKey('wrapped-mk'),
    categories: KERNEL_CATEGORIES.map((category) => ({ category, wrappedKey: sealedKey(`wrapped-${category}`) })),
  });

  const begin = () => service.startUnlock(USER, 'VAULT', opaque.client.startLogin({ password: CODE }).startLoginRequest, null);
  /** Le premier message, et la preuve que l'appareil en tire ; `null` : il voit lui-même que le code est faux. */
  async function prove(code: string) {
    const login = opaque.client.startLogin({ password: code });
    const { loginId, loginResponse } = await service.startUnlock(USER, 'VAULT', login.startLoginRequest, null);
    const done = opaque.client.finishLogin({ password: code, loginResponse, clientLoginState: login.clientLoginState, identifiers, keyStretching: 'memory-constrained' });
    return { loginId, finishLoginRequest: done?.finishLoginRequest ?? null };
  }
  async function attempt(code: string) {
    const { loginId, finishLoginRequest } = await prove(code);
    if (!finishLoginRequest) { await service.abortUnlock(USER, loginId, null); return false; }
    return (await service.finishUnlock(USER, loginId, finishLoginRequest, null, null)).ok;
  }
  /** La réponse est partie, plus rien ne revient ; l'interruption est constatée au passage suivant. */
  async function interrupt() {
    await begin();
    advance(KERNEL_PENDING_ATTEMPT_MS);
    await service.status(USER);
  }
  async function interruptTimes(times: number) {
    for (let n = 0; n < times; n++) {
      await interrupt();
      advance(24 * HOUR);
    }
  }
  const active = async () => {
    const status = await service.status(USER);
    if (status.state !== 'ACTIVE') throw new Error(status.state);
    return status;
  };
  return { prisma, service, alerts, notices, events, advance, begin, prove, attempt, interrupt, interruptTimes, active, ledger: () => prisma.kernelAttemptLedger.rows[0]!, now: () => clock };
}

const refusalOf = (attempt: Promise<unknown>) => attempt.then(() => null, (error) => ({ code: error.code, ...error.details }));

describe('une ouverture interrompue n’est pas un code faux', () => {
  it('trente interruptions de suite : aucun échec, aucune pause de l’échelle, aucun courriel, aucune destruction', async () => {
    const h = await openedVault();
    await h.interruptTimes(30);
    const status = await h.active();
    expect(status.consecutiveFailures).toBe(0);
    expect(status.lockedUntil).toBeNull();
    expect(h.alerts).toEqual([]);
    expect(h.events.map((e) => e.eventType)).not.toContain('KERNEL_UNLOCK_FAILED');
    expect(await h.attempt(CODE)).toBe(true);
  });

  it('les codes déjà faux restent comptés : ni avancés, ni remis à zéro', async () => {
    const h = await openedVault();
    await h.attempt('1');
    await h.attempt('2');
    await h.interrupt();
    expect((await h.active()).consecutiveFailures).toBe(2);
    await h.attempt('3');
    expect((await h.active()).consecutiveFailures).toBe(3);
    expect(h.alerts.map((a) => a.email)).toEqual(['first-alert']);
  });

  it('le journal dit « ouverture interrompue », sans parler de code', async () => {
    const h = await openedVault();
    await h.interrupt();
    const [event] = h.events.filter((e) => e.eventType === 'KERNEL_UNLOCK_INTERRUPTED');
    expect(event).toMatchObject({ severity: 'LOW', description: 'My Kernel: opening interrupted' });
  });

  it('dix codes vérifiés faux détruisent toujours le coffre, interruptions mêlées ou non', async () => {
    const h = await openedVault();
    for (let n = 1; n <= 10; n++) {
      h.advance(48 * HOUR);
      await h.interruptTimes(1);
      await h.attempt(`bad${n}`);
    }
    expect((await h.service.status(USER)).state).toBe('DESTROYED');
  });
});

describe('les ouvertures interrompues restent limitées à part', () => {
  it.each([[1, 0], [2, 0], [3, 5 * MINUTE], [4, 15 * MINUTE], [5, HOUR], [6, 6 * HOUR], [7, 24 * HOUR], [12, 24 * HOUR]])(
    'après %i interruptions de suite : pause de %i ms',
    async (times, pause) => {
      const h = await openedVault();
      await h.interruptTimes(times - 1);
      await h.interrupt();
      if (pause > 0) {
        expect(await refusalOf(h.begin())).toEqual({
          code: 'ATTEMPT_IN_PROGRESS', reason: 'interrupted', retryAt: new Date(h.now().getTime() + pause).toISOString(),
        });
        h.advance(pause);
      }
      expect(await h.attempt(CODE)).toBe(true);
    }
  );

  it('la pause part de la fin de l’essai : celui de la veille ne ferme pas la porte au retour', async () => {
    const h = await openedVault();
    await h.interrupt();
    await h.interrupt();
    await h.begin();
    h.advance(24 * HOUR);
    expect((await h.active()).unlockRetryAt).toBeNull();
    expect(await h.attempt(CODE)).toBe(true);
  });

  it('l’état annonce l’heure de reprise, sans toucher aux essais restants', async () => {
    const h = await openedVault();
    for (let n = 0; n < 3; n++) await h.interrupt();
    expect(await h.active()).toMatchObject({
      unlockRetryAt: new Date(h.now().getTime() + 5 * MINUTE).toISOString(), lockedUntil: null, consecutiveFailures: 0, attemptsBeforeNextConsequence: 3,
    });
  });

  it('au-delà de 10 en 30 jours, chaque interruption repose 24 h, même après un succès ; 30 jours plus tard, plus rien', async () => {
    const h = await openedVault();
    for (let n = 0; n < 10; n++) {
      await h.interrupt();
      expect(await h.attempt(CODE)).toBe(true);
    }
    await h.interrupt();
    expect(await refusalOf(h.begin())).toMatchObject({ retryAt: new Date(h.now().getTime() + 24 * HOUR).toISOString(), reason: 'interrupted' });
    h.advance(24 * HOUR);
    expect(await h.attempt(CODE)).toBe(true);
    h.advance(30 * 24 * HOUR);
    await h.interrupt();
    expect(await h.attempt(CODE)).toBe(true);
  });

  it('une ouverture réussie remet le compteur à zéro', async () => {
    const h = await openedVault();
    await h.interruptTimes(6);
    expect(await h.attempt(CODE)).toBe(true);
    await h.interrupt();
    await h.interrupt();
    expect(await h.attempt(CODE)).toBe(true);
  });

  it('un code faux ne remet pas le compteur à zéro', async () => {
    const h = await openedVault();
    await h.interrupt();
    await h.interrupt();
    await h.attempt('1');
    await h.interrupt();
    expect(await refusalOf(h.begin())).toMatchObject({ reason: 'interrupted' });
  });

  it('un compteur déjà en base, sans les champs nouveaux, fonctionne', async () => {
    const h = await openedVault();
    delete h.ledger().interruptedOpenings;
    delete h.ledger().interruptedAt;
    for (let n = 0; n < 3; n++) await h.interrupt();
    expect(h.ledger().interruptedOpenings).toBe(3);
    expect(await refusalOf(h.begin())).toMatchObject({ reason: 'interrupted' });
  });

  it('un effacement en retard ne rend pas ses essais au coffre suivant', async () => {
    const h = await openedVault();
    const before = h.now();
    for (let n = 0; n < 3; n++) await h.interrupt();
    await resetKernelLedger(h.prisma, h.ledger().vaultId, before);
    expect(h.ledger().interruptedOpenings).toBe(3);
    await resetKernelLedger(h.prisma, h.ledger().vaultId, h.now());
    expect(await h.attempt(CODE)).toBe(true);
  });

  it('la remise à zéro ne garde aucune trace des essais, date du dernier échec comprise', async () => {
    const h = await openedVault();
    await h.attempt('1');
    expect(h.ledger()).toMatchObject({ consecutiveFailures: 1, lastFailureAt: h.now() });
    await resetKernelLedger(h.prisma, h.ledger().vaultId, h.now());
    expect(h.ledger()).toMatchObject({ consecutiveFailures: 0, lastFailureAt: null, lockedUntil: null, interruptedAt: null });
  });
});

describe('aucun essai n’échappe au compte, aucun ne se compte deux fois', () => {
  it('huit constats simultanés de la même interruption en comptent une', async () => {
    const h = await openedVault();
    await h.begin();
    h.advance(KERNEL_PENDING_ATTEMPT_MS);
    await Promise.all(Array.from({ length: 8 }, () => h.service.status(USER)));
    expect(h.ledger().interruptedOpenings).toBe(1);
    expect(h.events.filter((e) => e.eventType === 'KERNEL_UNLOCK_INTERRUPTED')).toHaveLength(1);
  });

  it('huit ouvertures simultanées après une interruption : une compte, une seule est réservée', async () => {
    const h = await openedVault();
    await h.begin();
    h.advance(KERNEL_PENDING_ATTEMPT_MS);
    const outcomes = await Promise.all(Array.from({ length: 8 }, () => refusalOf(h.begin())));
    expect(outcomes.filter((o) => o === null)).toHaveLength(1);
    expect(h.ledger().interruptedOpenings).toBe(1);
  });

  it('un essai échu entre le constat et la réservation n’est pas recouvert sans être compté', async () => {
    const h = await openedVault();
    await h.begin();
    h.advance(KERNEL_PENDING_ATTEMPT_MS - 1);
    const vaults = h.prisma.kernelVault;
    const findUnique = vaults.findUnique;
    let reads = 0;
    vaults.findUnique = async (args: unknown) => {
      reads += 1;
      if (reads === 2) h.advance(1);
      return findUnique(args);
    };
    await refusalOf(h.begin());
    await h.service.status(USER);
    expect(h.ledger().interruptedOpenings).toBe(1);
  });

  it('la preuve arrivée trop tard : interruption, jamais code faux', async () => {
    const h = await openedVault();
    const { loginId } = await h.begin();
    h.advance(KERNEL_PENDING_ATTEMPT_MS);
    const forged = Buffer.alloc(64, 7).toString('base64url');
    expect(await refusalOf(h.service.finishUnlock(USER, loginId, forged, null, null))).toMatchObject({ code: 'NO_ATTEMPT' });
    expect((await h.active()).consecutiveFailures).toBe(0);
    expect(h.ledger().interruptedOpenings).toBe(1);
  });
});

describe('les courses', () => {
  it('une pause posée entre la lecture et la réservation arrête l’ouverture', async () => {
    const h = await openedVault();
    const transaction = h.prisma.$transaction;
    h.prisma.$transaction = (async (run: never) => {
      h.prisma.$transaction = transaction;
      Object.assign(h.ledger(), { interruptedOpenings: 7, interruptedAt: h.now(), interruptedWindowAt: h.now(), interruptedInWindow: 7 });
      return transaction(run);
    }) as typeof transaction;
    expect(await refusalOf(h.begin())).toMatchObject({ code: 'ATTEMPT_IN_PROGRESS', reason: 'interrupted' });
    expect(h.ledger().pendingLoginId ?? null).toBeNull();
  });

  it('une preuve juste vérifiée après l’échéance n’ouvre rien', async () => {
    let late = () => {};
    const h = await openedVault((server) => ({ ...server, finishLogin: async (...args) => { const proven = await server.finishLogin(...args); late(); return proven; } }));
    late = () => h.advance(KERNEL_PENDING_ATTEMPT_MS);
    expect(await refusalOf(h.attempt(CODE))).toMatchObject({ code: 'NO_ATTEMPT' });
    expect(h.prisma.kernelSession.rows).toHaveLength(1);
  });

  it('l’échéance passe pendant le calcul et l’essai est constaté : aucune réponse ne part', async () => {
    let during = async () => {};
    const h = await openedVault((server) => ({ ...server, startLogin: async (...args) => { const started = await server.startLogin(...args); await during(); return started; } }));
    during = async () => { h.advance(KERNEL_PENDING_ATTEMPT_MS); await h.service.status(USER); };
    expect(await refusalOf(h.begin())).toMatchObject({ code: 'NO_ATTEMPT' });
    expect(h.ledger().interruptedOpenings).toBe(0);
  });

  it('l’échéance passe pendant le calcul, sans constat : aucune réponse ne part non plus', async () => {
    let during = () => {};
    const h = await openedVault((server) => ({ ...server, startLogin: async (...args) => { const started = await server.startLogin(...args); during(); return started; } }));
    during = () => h.advance(KERNEL_PENDING_ATTEMPT_MS);
    expect(await refusalOf(h.begin())).toMatchObject({ code: 'NO_ATTEMPT' });
  });

  it('la réponse part entre la lecture du constat et son écriture : l’essai n’est pas rendu sans être compté', async () => {
    const h = await openedVault();
    await h.begin();
    const state = h.ledger().pendingServerState;
    h.ledger().pendingServerState = null;
    h.advance(KERNEL_PENDING_ATTEMPT_MS);
    const transaction = h.prisma.$transaction;
    h.prisma.$transaction = (async (run: never) => {
      h.prisma.$transaction = transaction;
      h.ledger().pendingServerState = state;
      return transaction(run);
    }) as typeof transaction;
    await h.service.status(USER);
    await h.service.status(USER);
    expect(h.ledger().interruptedOpenings).toBe(1);
  });
});

describe('le propriétaire le sait', () => {
  it('prévenu dès la 5e de suite, jamais avant', async () => {
    const h = await openedVault();
    await h.interruptTimes(4);
    expect(h.notices).toEqual([]);
    await h.interruptTimes(7);
    expect(h.notices.map((n) => n.interruptions)).toEqual([5, 6, 7, 8, 9, 10, 11]);
  });

  it('dès la 10e en 30 jours, même entrecoupées de succès', async () => {
    const h = await openedVault();
    for (let n = 0; n < 5; n++) {
      await h.interruptTimes(2);
      expect(await h.attempt(CODE)).toBe(true);
    }
    expect(h.notices.map((n) => n.interruptions)).toEqual([10]);
  });

  it('un courriel raté à la 5e : la 6e prévient', async () => {
    const h = await openedVault();
    await h.interruptTimes(6);
    let clock = new Date('2026-12-04T10:00:00Z');
    const attempts: number[] = [];
    const email = { sendKernelInterruptedEmail: async ({ interruptions }: { interruptions: number }) => { attempts.push(interruptions); return { success: attempts.length > 1 }; } };
    const notices = kernelNotices(noticePrisma(() => clock) as never, email as never);
    for (const notice of h.notices) {
      clock = notice.at;
      await notices.sendInterruptedNotice!(notice);
    }
    expect(attempts).toEqual([5, 6]);
  });

  it('au plus un courriel par 24 h ; un envoi raté ne les consomme pas', async () => {
    let clock = new Date('2026-12-04T10:00:00Z');
    const sent: unknown[] = [];
    const prisma = noticePrisma(() => clock);
    let success = true;
    const email = { sendKernelInterruptedEmail: async (data: unknown) => { sent.push(data); return { success }; } };
    const notices = kernelNotices(prisma as never, email as never);
    const notify = () => notices.sendInterruptedNotice!({ userId: USER, interruptions: 5, retryAt: null, at: clock });
    await notify();
    await notify();
    expect(sent).toHaveLength(1);
    expect(KERNEL_EVENT_TYPES).toEqual(expect.arrayContaining(prisma.written()));
    clock = new Date(clock.getTime() + 24 * HOUR);
    await notify();
    expect(sent).toHaveLength(2);

    clock = new Date(clock.getTime() + 24 * HOUR);
    success = false;
    await notify();
    success = true;
    await notify();
    await notify();
    expect(sent).toHaveLength(4);
  });

  it('le journal sert tout type KERNEL_UNLOCK*, l’interruption seulement à qui sait la montrer', () => {
    expect(kernelJournalTypes({ everything: false, interrupted: true })).toEqual(expect.arrayContaining(KERNEL_EVENT_TYPES.filter((type) => type.startsWith('KERNEL_UNLOCK'))));
    const before = kernelJournalTypes({ everything: false, interrupted: false });
    for (const type of ['KERNEL_UNLOCK_INTERRUPTED', 'KERNEL_DESTROYED', 'KERNEL_CATEGORY_CODE_CHANGED', 'KERNEL_DEPOSIT_SETTING_CHANGED'] as const) expect(before).not.toContain(type);
    expect(kernelJournalTypes({ everything: true, interrupted: false })).toEqual(KERNEL_EVENT_TYPES);
    expect(KERNEL_EVENT_TYPES).toContain('KERNEL_DEPOSIT_SETTING_CHANGED');
  });
});

describe('le client n’a rien reçu : rien n’est compté', () => {
  it('la passerelle arrêtée entre la réservation et la réponse : la place est rendue sans compter', async () => {
    const h = await openedVault();
    await h.begin();
    h.ledger().pendingServerState = null;
    h.advance(KERNEL_PENDING_ATTEMPT_MS);
    await h.service.status(USER);
    expect(h.ledger()).toMatchObject({ pendingLoginId: null, interruptedOpenings: 0 });
  });

  it('un essai remplacé pendant le calcul ne reçoit aucune réponse', async () => {
    let steal = () => {};
    const h = await openedVault((server) => ({ ...server, startLogin: async (...args) => { const started = await server.startLogin(...args); steal(); return started; } }));
    steal = () => { h.ledger().pendingLoginId = 'un-autre'; };
    expect(await refusalOf(h.begin())).toMatchObject({ code: 'NO_ATTEMPT' });
  });

  it('le registre des essais ne s’est pas écrit : l’appareil recommence, et l’ouverture passe ensuite', async () => {
    const h = await openedVault();
    const { kernelAttemptLedger } = h.prisma;
    const { create } = kernelAttemptLedger;
    await kernelAttemptLedger.deleteMany({});
    kernelAttemptLedger.create = async () => { kernelAttemptLedger.create = create; throw new Error('base injoignable'); };
    expect(await refusalOf(h.begin())).toEqual({ code: 'UNAVAILABLE', retryAfter: 2 });
    expect(await h.attempt(CODE)).toBe(true);
  });

  it('un essai en place sans échéance ne bloque pas le coffre', async () => {
    const h = await openedVault();
    await h.begin();
    h.ledger().pendingExpiresAt = null;
    expect(await refusalOf(h.begin())).toBeNull();
  });

  describe('un code juste que la base n’a pas pu inscrire : la place est rendue, et l’essai suivant ouvre', () => {
    /** `lose` casse la base une fois le code prouvé, et rend de quoi la réparer. */
    const lost = async (lose: (prisma: Awaited<ReturnType<typeof openedVault>>['prisma']) => () => void) => {
      let repair: (() => void) | null = null;
      const h = await openedVault((server) => ({ ...server, finishLogin: async (...args) => { const proven = await server.finishLogin(...args); repair ??= lose(h.prisma); return proven; } }));
      expect(await refusalOf(h.attempt(CODE))).toEqual({ code: 'UNAVAILABLE', retryAfter: 2 });
      repair!();
      expect(h.ledger()).toMatchObject({ pendingLoginId: null });
      expect(await h.attempt(CODE)).toBe(true);
      expect(h.ledger().interruptedOpenings ?? 0).toBe(0);
    };

    it.each([
      ['trop sollicitée', 'P2034', 'write conflict'],
      ['trop lente', 'P2028', 'Transaction already closed: a query cannot be executed on an expired transaction'],
      ['injoignable', 'P1001', 'connection refused'],
    ])('%s (%s)', async (_what, code, message) => lost((prisma) => {
      const { $transaction } = prisma;
      prisma.$transaction = () => Promise.reject(Object.assign(new Error(message), { code }));
      return () => { prisma.$transaction = $transaction; };
    }));

    it('dès la lecture des clés', async () => lost(({ kernelCategoryKey }) => {
      const { findMany } = kernelCategoryKey;
      kernelCategoryKey.findMany = () => Promise.reject(new Error('connection refused'));
      return () => { kernelCategoryKey.findMany = findMany; };
    }));

  });

  type Harness = Awaited<ReturnType<typeof openedVault>>;
  /** Une base que l'on coupe et que l'on rétablit : plus une transaction, plus une écriture du compteur, plus une lecture. */
  function outage({ prisma }: Harness) {
    let refusals = 0;
    const unlessDown = <A, T>(run: (args: A) => Promise<T>) => (args: A) =>
      (refusals > 0 ? Promise.reject(new Error(`connection refused ${(refusals -= 1)}`)) : run(args));
    const { kernelVault, kernelAttemptLedger, kernelCategoryKey } = prisma;
    prisma.$transaction = unlessDown(prisma.$transaction) as typeof prisma.$transaction;
    kernelAttemptLedger.updateMany = unlessDown(kernelAttemptLedger.updateMany);
    kernelVault.findUnique = unlessDown(kernelVault.findUnique);
    kernelAttemptLedger.findUnique = unlessDown(kernelAttemptLedger.findUnique);
    kernelCategoryKey.findMany = unlessDown(kernelCategoryKey.findMany);
    return { lasting: () => { refusals = Infinity; }, refusing: (times: number) => { refusals = times; }, repair: () => { refusals = 0; } };
  }

  /** La prochaine transaction est appliquée, puis vient `then` ; `losing` : sa réponse n'arrive jamais. */
  function afterNextWrite({ prisma }: Harness, then: () => void, losing: boolean) {
    const { $transaction } = prisma;
    prisma.$transaction = (async (run: never) => {
      prisma.$transaction = $transaction;
      const written = await $transaction(run);
      then();
      if (losing) throw new Error('connection reset');
      return written;
    }) as typeof $transaction;
  }
  /** La n-ième lecture de cette table manque ; les autres répondent. */
  function refuseRead({ prisma }: Harness, table: 'kernelVault' | 'kernelAttemptLedger', nth = 1) {
    const { findUnique } = prisma[table];
    let reads = 0;
    prisma[table].findUnique = async (args: unknown) => {
      reads += 1;
      if (reads === nth) throw new Error('connection refused');
      return findUnique(args);
    };
  }
  /** La prochaine transaction n'écrit rien. */
  function refuseNextWrite({ prisma }: Harness) {
    const { $transaction } = prisma;
    prisma.$transaction = () => { prisma.$transaction = $transaction; return Promise.reject(new Error('connection refused')); };
  }

  /** Un code juste, et la base qui tombe au moment de l'inscrire. */
  async function lostAtTheEnd(fail: ((base: ReturnType<typeof outage>) => void) | null, interruptions = 0) {
    const h = await openedVault((server) => ({ ...server, finishLogin: async (...args) => { const proven = await server.finishLogin(...args); fail?.(base); fail = null; return proven; } }));
    const base = outage(h);
    await h.interruptTimes(interruptions);
    const started = h.now();
    return { h, base, started, refusal: await refusalOf(h.attempt(CODE)) };
  }
  const RETRY = { code: 'UNAVAILABLE', retryAfter: 2 };

  describe('un code juste, et une base qui ne rend pas la place (#26564)', () => {
    it('une panne passagère : la place est rendue au bout de quelques tentatives, et l’essai suivant ouvre', async () => {
      const { h, refusal } = await lostAtTheEnd((base) => base.refusing(3));
      expect(refusal).toEqual(RETRY);
      expect(h.ledger()).toMatchObject({ pendingLoginId: null });
      expect(await h.attempt(CODE)).toBe(true);
      expect(h.ledger().interruptedOpenings ?? 0).toBe(0);
    });

    it('une panne qui dure : la réponse donne l’échéance de l’essai, celle que lira l’ouverture suivante', async () => {
      const { h, base, started, refusal } = await lostAtTheEnd((b) => b.lasting());
      const retryAt = new Date(started.getTime() + KERNEL_PENDING_ATTEMPT_MS).toISOString();
      expect(refusal).toEqual({ code: 'ATTEMPT_IN_PROGRESS', retryAt });
      base.repair();
      expect(await refusalOf(h.begin())).toEqual({ code: 'ATTEMPT_IN_PROGRESS', retryAt });
      h.advance(KERNEL_PENDING_ATTEMPT_MS);
      expect(await refusalOf(h.begin())).toBeNull();
    });

    it('la pause que cette ouverture perdue ajoutera est comprise dans le délai', async () => {
      const { h, base, started, refusal } = await lostAtTheEnd((b) => b.lasting(), 2);
      const retryAt = new Date(started.getTime() + KERNEL_PENDING_ATTEMPT_MS + 5 * MINUTE).toISOString();
      expect(refusal).toEqual({ code: 'ATTEMPT_IN_PROGRESS', retryAt, reason: 'interrupted' });
      base.repair();
      h.advance(KERNEL_PENDING_ATTEMPT_MS);
      expect(await refusalOf(h.begin())).toEqual(refusal);
      h.advance(5 * MINUTE);
      expect(await refusalOf(h.begin())).toBeNull();
    });

    it('un refus du Kernel reste le sien, même quand la place n’est pas rendue', async () => {
      const h = await openedVault((server) => ({
        ...server,
        finishLogin: async (...args) => {
          const proven = await server.finishLogin(...args);
          const { kernelVault, kernelAttemptLedger } = h.prisma;
          const { updateMany } = kernelAttemptLedger;
          kernelVault.rows[0]!.state = 'DESTROYING';
          kernelAttemptLedger.updateMany = (write) => ('consecutiveFailures' in write.data ? updateMany(write) : Promise.reject(new Error('connection refused')));
          return proven;
        },
      }));
      expect(await refusalOf(h.attempt(CODE))).toEqual({ code: 'VAULT_DESTROYED' });
    });
  });

  it('la réponse n’a pas pu être inscrite : elle ne part pas, la place est rendue sans compter', async () => {
    const h = await openedVault((server) => ({ ...server, startLogin: async (...args) => { const started = await server.startLogin(...args); base.refusing(1); return started; } }));
    const base = outage(h);
    expect(await refusalOf(h.begin())).toEqual(RETRY);
    expect(h.ledger()).toMatchObject({ pendingLoginId: null });
  });

  it('jamais écrite, ni la place rendue : le délai est l’échéance de l’essai, sans pause, car rien ne s’en comptera', async () => {
    let fail: (() => void) | null = null;
    const h = await openedVault((server) => ({ ...server, startLogin: async (...args) => { const started = await server.startLogin(...args); fail?.(); return started; } }));
    const base = outage(h);
    await h.interruptTimes(2);
    fail = base.lasting;
    const retryAt = new Date(h.now().getTime() + KERNEL_PENDING_ATTEMPT_MS).toISOString();
    expect(await refusalOf(h.begin())).toEqual({ code: 'ATTEMPT_IN_PROGRESS', retryAt });
    fail = null;
    base.repair();
    h.advance(KERNEL_PENDING_ATTEMPT_MS);
    expect(await refusalOf(h.begin())).toBeNull();
    expect(h.ledger().interruptedOpenings).toBe(2);
  });

  it('écrite sans que la base l’ait confirmé, ni la place rendue : le délai est l’échéance, et l’ouverture suivante dit la pause qui s’y ajoute', async () => {
    let cut: (() => void) | null = null;
    const h = await openedVault((server) => ({ ...server, startLogin: async (...args) => { const started = await server.startLogin(...args); cut?.(); return started; } }));
    const base = outage(h);
    await h.interruptTimes(2);
    cut = () => afterNextWrite(h, base.lasting, true);
    const expiry = h.now().getTime() + KERNEL_PENDING_ATTEMPT_MS;
    expect(await refusalOf(h.begin())).toEqual({ code: 'ATTEMPT_IN_PROGRESS', retryAt: new Date(expiry).toISOString() });
    cut = null;
    base.repair();
    h.advance(KERNEL_PENDING_ATTEMPT_MS);
    expect(await refusalOf(h.begin())).toEqual({ code: 'ATTEMPT_IN_PROGRESS', retryAt: new Date(expiry + 5 * MINUTE).toISOString(), reason: 'interrupted' });
    expect(h.ledger().interruptedOpenings).toBe(3);
  });

  describe('la place vient d’être prise, et la base manque (#26564)', () => {
    const reserving = async (cut: (base: ReturnType<typeof outage>) => void, losing: boolean) => {
      const h = await openedVault();
      const base = outage(h);
      afterNextWrite(h, () => cut(base), losing);
      return { h, base, refusal: await refusalOf(h.begin()) };
    };
    const MISSED = [['la lecture du code en vigueur', false], ['la réponse de la réservation', true]] as const;

    it.each(MISSED)('%s manque : la place se rend sans compter, et l’essai suivant ouvre', async (_what, losing) => {
      const { h, refusal } = await reserving((base) => { if (!losing) base.refusing(1); }, losing);
      expect(refusal).toEqual(RETRY);
      expect(h.ledger()).toMatchObject({ pendingLoginId: null });
      expect(await h.attempt(CODE)).toBe(true);
      expect(h.ledger().interruptedOpenings ?? 0).toBe(0);
    });

    it.each(MISSED)('%s manque et la panne dure : la réponse donne l’échéance, celle que lira l’ouverture suivante', async (_what, losing) => {
      const { h, base, refusal } = await reserving(({ lasting }) => lasting(), losing);
      expect(refusal).toEqual({ code: 'ATTEMPT_IN_PROGRESS', retryAt: new Date(h.now().getTime() + KERNEL_PENDING_ATTEMPT_MS).toISOString() });
      base.repair();
      expect(await refusalOf(h.begin())).toEqual(refusal);
      h.advance(KERNEL_PENDING_ATTEMPT_MS);
      expect(await refusalOf(h.begin())).toBeNull();
      expect(h.ledger().interruptedOpenings ?? 0).toBe(0);
    });

    it('la réservation n’a rien écrit : l’appareil recommence', async () => {
      const h = await openedVault();
      refuseNextWrite(h);
      expect(await refusalOf(h.begin())).toEqual(RETRY);
      expect(await h.attempt(CODE)).toBe(true);
    });
  });

  describe('la base manque hors de la place de l’essai : la même demande se refait (#26665)', () => {
    /** Les lectures d'une ouverture, dans leur ordre, avant qu'aucune place soit prise. */
    it.each([
      ['le coffre', 'kernelVault', 1],
      ['le coffre, au constat de l’essai échu', 'kernelVault', 2],
      ['le coffre, relu', 'kernelVault', 3],
      ['le registre, au constat de l’essai échu', 'kernelAttemptLedger', 1],
      ['le registre', 'kernelAttemptLedger', 2],
    ] as const)('%s : rien n’est réservé, et l’ouverture passe ensuite', async (_what, table, nth) => {
      const h = await openedVault();
      refuseRead(h, table, nth);
      expect(await refusalOf(h.begin())).toEqual(RETRY);
      expect(h.ledger().pendingLoginId ?? null).toBeNull();
      expect(await h.attempt(CODE)).toBe(true);
      expect(h.ledger()).toMatchObject({ consecutiveFailures: 0 });
      expect(h.ledger().interruptedOpenings ?? 0).toBe(0);
    });

    it.each([['la session', 'kernelSession', 'findUnique'], ['le code en vigueur', 'kernelCategoryKey', 'findFirst']] as const)('à la porte d’un dossier, %s', async (_what, table, read) => {
      const h = await openedVault();
      const { loginId, finishLoginRequest } = await h.prove(CODE);
      const opened = await h.service.finishUnlock(USER, loginId, finishLoginRequest!, null, null);
      if (!opened.ok) throw new Error('le coffre s’ouvre');
      const key = h.prisma.kernelCategoryKey.rows.find((row) => row.category === 'IMAGE')!;
      Object.assign(key, { mode: 'OWN_CODE', opaqueRecord: h.prisma.kernelVault.rows[0]!.opaqueRecord });
      const door = () => h.service.startUnlock(USER, 'IMAGE', opaque.client.startLogin({ password: CODE }).startLoginRequest, opened.grant.sessionToken);
      const answer = h.prisma[table][read];
      h.prisma[table][read] = async () => { h.prisma[table][read] = answer; throw new Error('connection refused'); };
      expect(await refusalOf(door())).toEqual(RETRY);
      expect(await refusalOf(door())).toBeNull();
    });

    it('la place est déjà prise, et le registre ne se lit pas : l’essai en place n’y perd rien', async () => {
      const h = await openedVault();
      const { loginId, finishLoginRequest } = await h.prove(CODE);
      refuseRead(h, 'kernelAttemptLedger', 3);
      expect(await refusalOf(h.begin())).toEqual(RETRY);
      expect(await refusalOf(h.begin())).toEqual({ code: 'ATTEMPT_IN_PROGRESS', retryAt: new Date(h.now().getTime() + KERNEL_PENDING_ATTEMPT_MS).toISOString() });
      expect(await h.service.finishUnlock(USER, loginId, finishLoginRequest!, null, null)).toMatchObject({ ok: true });
    });

    it('un refus du Kernel reste le sien', async () => {
      const h = await openedVault();
      h.prisma.kernelVault.rows[0]!.state = 'DESTROYING';
      expect(await refusalOf(h.begin())).toEqual({ code: 'VAULT_DESTROYED' });
    });
  });

  describe('la preuve arrive, et la base manque avant qu’elle soit examinée (#26564)', () => {
    const proving = async (code = CODE) => {
      const h = await openedVault();
      const base = outage(h);
      const { loginId, finishLoginRequest } = await h.prove(code);
      return { h, base, loginId, finish: (proof = finishLoginRequest!) => h.service.finishUnlock(USER, loginId, proof, null, null), abort: () => h.service.abortUnlock(USER, loginId, null) };
    };
    const FORGED = Buffer.alloc(64, 7).toString('base64url');

    it.each(['kernelVault', 'kernelAttemptLedger'] as const)('une lecture de %s manque : cela ne se voit pas, le code juste ouvre', async (table) => {
      const { h, finish } = await proving();
      refuseRead(h, table);
      expect(await finish()).toMatchObject({ ok: true });
      expect(h.ledger().interruptedOpenings ?? 0).toBe(0);
    });

    it('trois lectures de suite manquent : le code juste ouvre encore', async () => {
      const { base, finish } = await proving();
      base.refusing(3);
      expect(await finish()).toMatchObject({ ok: true });
    });

    it('l’époque manque au moment de compter un code faux : il se compte quand même', async () => {
      const { h, finish } = await proving();
      refuseRead(h, 'kernelVault', 2);
      expect(await finish(FORGED)).toMatchObject({ ok: false, failure: { consecutiveFailures: 1 } });
    });

    it('une panne qui dure : l’essai reste en place, et la même demande, refaite, ouvre', async () => {
      const { h, base, loginId, finish } = await proving();
      base.lasting();
      expect(await refusalOf(finish())).toEqual(RETRY);
      base.repair();
      expect(h.ledger()).toMatchObject({ pendingLoginId: loginId });
      expect(await finish()).toMatchObject({ ok: true });
      expect(h.ledger().interruptedOpenings ?? 0).toBe(0);
    });

    it('un code faux déclaré pendant la panne : la demande se refait, et l’échec se compte une fois', async () => {
      const { h, base, abort } = await proving('1');
      base.lasting();
      expect(await refusalOf(abort())).toEqual(RETRY);
      base.repair();
      expect(await abort()).toMatchObject({ consecutiveFailures: 1 });
      expect(await refusalOf(abort())).toEqual({ code: 'NO_ATTEMPT' });
      expect(h.ledger()).toMatchObject({ consecutiveFailures: 1, interruptedOpenings: 0 });
    });

    it('un code faux que la base n’a pas compté : la demande se refait, et il se compte une fois', async () => {
      const { h, finish } = await proving();
      refuseNextWrite(h);
      expect(await refusalOf(finish(FORGED))).toEqual(RETRY);
      expect(await finish(FORGED)).toMatchObject({ ok: false, failure: { consecutiveFailures: 1 } });
      expect(h.ledger()).toMatchObject({ consecutiveFailures: 1, pendingLoginId: null });
    });
  });

  it('une requête que la bibliothèque refuse garde son refus, même quand la base ne rend pas la place', async () => {
    const h = await openedVault((server) => ({ ...server, startLogin: async () => { base.lasting(); throw new Error('illisible'); } }));
    const base = outage(h);
    expect(await refusalOf(h.begin())).toEqual({ code: 'INVALID_INPUT', reason: 'opaque' });
  });

  it('une requête que la bibliothèque refuse rend la place aussitôt', async () => {
    let broken = true;
    const h = await openedVault((server) => ({
      ...server,
      startLogin: (...args) => (broken ? Promise.reject(new Error('illisible')) : server.startLogin(...args)),
    }));
    expect(await refusalOf(h.begin())).toMatchObject({ code: 'INVALID_INPUT' });
    broken = false;
    expect((await h.active()).consecutiveFailures).toBe(0);
    expect(h.ledger().interruptedOpenings ?? 0).toBe(0);
    expect(await h.attempt(CODE)).toBe(true);
  });
});
