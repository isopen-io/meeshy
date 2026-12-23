/**
 * Une ouverture interrompue n'est pas un code faux (#26124) : elle n'avance ni
 * l'échelle, ni la pause de l'échelle, ni les courriels, ni la destruction. Elle
 * a son compteur et ses pauses, qui ne détruisent jamais, parce que chaque
 * réponse à `startUnlock` permet à un client modifié d'essayer UN code sur place.
 */
import * as opaque from '@serenity-kit/opaque';
import { KernelVaultService, KERNEL_CATEGORIES, KERNEL_PENDING_ATTEMPT_MS, type KernelAlertRequest, type KernelSideEffects } from '../KernelVaultService';
import { serenityKernelOpaqueServer, KERNEL_OPAQUE_SERVER_IDENTIFIER, type KernelOpaqueServer } from '../KernelOpaqueServer';
import { resetKernelLedger } from '../kernel-erase';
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

async function openedVault(adapt: (server: KernelOpaqueServer) => KernelOpaqueServer = (server) => server) {
  const prisma = fakeKernelPrisma();
  let clock = new Date('2026-12-04T10:00:00Z');
  const alerts: KernelAlertRequest[] = [];
  const events: Array<{ eventType: string; description: string; severity: string }> = [];
  const effects: KernelSideEffects = {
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

  const begin = () => service.startUnlock(USER, 'VAULT', opaque.client.startLogin({ password: CODE }).startLoginRequest, null, null);
  async function attempt(code: string) {
    const login = opaque.client.startLogin({ password: code });
    const { loginId, loginResponse } = await service.startUnlock(USER, 'VAULT', login.startLoginRequest, null, null);
    const done = opaque.client.finishLogin({ password: code, loginResponse, clientLoginState: login.clientLoginState, identifiers, keyStretching: 'memory-constrained' });
    if (!done) { await service.abortUnlock(USER, loginId, null); return false; }
    return (await service.finishUnlock(USER, loginId, done.finishLoginRequest, null, null)).ok;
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
  return { prisma, service, alerts, events, advance, begin, attempt, interrupt, interruptTimes, active, ledger: () => prisma.kernelAttemptLedger.rows[0]!, now: () => clock };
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
      await h.interruptTimes(1);
      h.advance(48 * HOUR);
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
    const findUnique = h.prisma.kernelAttemptLedger.findUnique;
    h.prisma.kernelAttemptLedger.findUnique = async (args: unknown) => {
      h.prisma.kernelAttemptLedger.findUnique = findUnique;
      const seen = await findUnique(args);
      h.advance(1);
      return seen;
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

describe('le client n’a rien reçu : rien n’est compté', () => {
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
