/**
 * Une session du Kernel ne s'ouvre qu'avec le code EN VIGUEUR à l'instant où
 * elle s'ouvre (#26096, #26097), et l'annonce d'un effacement survit à un arrêt.
 * Les croisements se jouent un par un sur le double, puis ensemble sur un vrai
 * MongoDB : lui seul départage deux écritures simultanées.
 */
import * as opaque from '@serenity-kit/opaque';
import { KERNEL_CATEGORIES, KernelVaultService, type KernelPrisma, type KernelSideEffects } from '../KernelVaultService';
import { KERNEL_OPAQUE_SERVER_IDENTIFIER, serenityKernelOpaqueServer } from '../KernelOpaqueServer';
import { withdrawAttempt } from '../kernel-erase';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { KERNEL_CONTACT_SUGGESTION_INDEXES } from '../../../migrations/named/kernel-contact-alias-friend-suggestion-indexes';
import { fakeKernelPrisma } from './kernel-fake-prisma';
import { sealedKey } from './kernel-sealed-fixtures';

jest.setTimeout(120_000);

const identifiers = { server: KERNEL_OPAQUE_SERVER_IDENTIFIER };
const keyStretching = 'memory-constrained' as const;
const OLD = '483920';
const NEW = '111222';
type Door = 'VAULT' | 'IMAGE';

let serverSetup: string;
beforeAll(async () => {
  await opaque.ready;
  serverSetup = opaque.server.createSetup();
});

function kernel(prisma: KernelPrisma, user = 'aaaaaaaaaaaaaaaaaaaaaaaa') {
  const effects: KernelSideEffects = { async sendAlert() {}, async recordSecurityEvent() {}, emitState() {}, async removeBlobs() {} };
  const service = new KernelVaultService({ prisma, opaque: serenityKernelOpaqueServer(serverSetup), effects });
  const record = async (code: string, respond: (request: string) => Promise<{ registrationResponse: string }>) => {
    const start = opaque.client.startRegistration({ password: code });
    const { registrationResponse } = await respond(start.registrationRequest);
    return opaque.client.finishRegistration({ password: code, registrationResponse, clientRegistrationState: start.clientRegistrationState, identifiers, keyStretching }).registrationRecord;
  };
  const create = async (code: string) => service.finishSetup(user, {
    registrationRecord: await record(code, (request) => service.startSetup(user, request)),
    wrappedMasterKey: sealedKey('mk'),
    categories: KERNEL_CATEGORIES.map((category) => ({ category, wrappedKey: sealedKey(category) })),
  });
  /** Prépare un changement de code ; la fonction rendue l'enregistre. */
  const change = async (session: string, code: string, door: Door = 'VAULT') => {
    const registrationRecord = await record(code, (request) => service.startCodeChange(user, session, door, request));
    return () => service.finishCodeChange(user, session, { target: door, mode: 'OWN_CODE', registrationRecord, wrappedKey: sealedKey(code) });
  };
  /** Prouve le code ; la fonction rendue ouvre. */
  const prove = async (code: string, door: Door = 'VAULT', session: string | null = null) => {
    const start = opaque.client.startLogin({ password: code });
    const { loginId, loginResponse } = await service.startUnlock(user, door, start.startLoginRequest, session);
    const done = opaque.client.finishLogin({ password: code, loginResponse, clientLoginState: start.clientLoginState, identifiers, keyStretching });
    if (!done) return async () => { await service.abortUnlock(user, loginId, null); return null; };
    return () => service.finishUnlock(user, loginId, done.finishLoginRequest, null, session);
  };
  const opens = async (code: string, door: Door = 'VAULT', session: string | null = null) => (await (await prove(code, door, session))())?.ok ?? false;
  return { service, user, create, change, prove, opens };
}

describe('le code qui ouvre est celui en vigueur', () => {
  const setup = async () => {
    const prisma = fakeKernelPrisma();
    const k = kernel(prisma as never);
    const { sessionToken } = await k.create(OLD);
    const alive = () => prisma.kernelSession.rows.length;
    return { ...k, prisma, sessionToken, alive, ledger: () => prisma.kernelAttemptLedger.rows[0] };
  };

  it('l’ancien code prouvé, puis changé : rien ne s’ouvre, et aucun échec n’est compté', async () => {
    const h = await setup();
    const change = await h.change(h.sessionToken, NEW);
    const open = await h.prove(OLD);
    await change();
    await expect(open()).rejects.toMatchObject({ code: 'NO_ATTEMPT' });
    expect(h.alive()).toBe(1);
    expect(h.ledger()).toMatchObject({ consecutiveFailures: 0, pendingLoginId: null });
    expect(h.ledger().interruptedOpenings ?? 0).toBe(0);
    expect(await h.opens(NEW)).toBe(true);
  });

  it('changé entre la vérification du code et la création de la session : rien ne s’ouvre', async () => {
    const h = await setup();
    const change = await h.change(h.sessionToken, NEW);
    const open = await h.prove(OLD);
    const run = h.prisma.$transaction;
    h.prisma.$transaction = async (write) => { h.prisma.$transaction = run; await change(); return run(write); };
    await expect(open()).rejects.toMatchObject({ code: 'NO_ATTEMPT' });
    expect(h.alive()).toBe(1);
  });

  it('changé pendant la réservation : l’essai prouve le nouveau code, jamais l’ancien', async () => {
    const h = await setup();
    const change = await h.change(h.sessionToken, NEW);
    const run = h.prisma.$transaction;
    const during = () => { h.prisma.$transaction = async (write) => { h.prisma.$transaction = run; await change(); return run(write); }; };
    during();
    expect(await h.opens(OLD)).toBe(false);
    expect(await h.opens(NEW)).toBe(true);
  });

  it('un dossier à code propre suit la même règle', async () => {
    const h = await setup();
    await (await h.change(h.sessionToken, OLD, 'IMAGE'))();
    expect(await h.opens(OLD, 'IMAGE', h.sessionToken)).toBe(true);
    const change = await h.change(h.sessionToken, NEW, 'IMAGE');
    const open = await h.prove(OLD, 'IMAGE', h.sessionToken);
    await change();
    await expect(open()).rejects.toMatchObject({ code: 'NO_ATTEMPT' });
    expect(await h.opens(NEW, 'IMAGE', h.sessionToken)).toBe(true);
  });

  it('changer le code du Kernel ne rend pas l’essai d’un dossier : il reste compté', async () => {
    const h = await setup();
    await (await h.change(h.sessionToken, OLD, 'IMAGE'))();
    const change = await h.change(h.sessionToken, NEW);
    const guess = await h.prove('faux', 'IMAGE', h.sessionToken);
    await change();
    expect(h.ledger().pendingTarget).toBe('IMAGE');
    await guess();
    expect(h.ledger().consecutiveFailures).toBe(1);
  });

  it('une session refermée pendant l’essai d’un dossier : refusé, sans interruption comptée', async () => {
    const h = await setup();
    await (await h.change(h.sessionToken, OLD, 'IMAGE'))();
    const open = await h.prove(OLD, 'IMAGE', h.sessionToken);
    await h.service.lock(h.user, h.sessionToken);
    await expect(open()).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(h.ledger().pendingLoginId).toBeNull();
  });

  it('retirer un essai écrit toujours une valeur neuve, sinon MongoDB n’y verrait aucun conflit', async () => {
    const h = await setup();
    const before = new Date(Date.now() + 60_000);
    h.ledger().updatedAt = before;
    const write = h.prisma.kernelAttemptLedger.updateMany;
    const dates: Date[] = [];
    h.prisma.kernelAttemptLedger.updateMany = async (args: any) => { dates.push(args.data.updatedAt); return write(args); };
    await withdrawAttempt(h.prisma as never, h.ledger().vaultId, 'VAULT');
    expect(dates[0]!.getTime()).toBeGreaterThan(before.getTime());
  });
});

describeWithMongod('ouvrir et changer le code ensemble, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('kernel_code'));
    for (const { collection, key, unique } of KERNEL_CONTACT_SUGGESTION_INDEXES.filter((spec) => spec.collection.startsWith('Kernel'))) {
      await prisma.$runCommandRaw({ createIndexes: collection, indexes: [{ key, name: Object.keys(key).join('_'), unique }] });
    }
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const userAt = (n: number) => n.toString(16).padStart(24, 'a');
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it('aucune session née de l’ancien code ne survit au changement, quel que soit l’ordre', async () => {
    const outcomes = await Promise.all(Array.from({ length: 24 }, async (_, n) => {
      const k = kernel(prisma as never, userAt(n));
      const { sessionToken } = await k.create(OLD);
      const change = await k.change(sessionToken, NEW);
      const early = n % 2 === 0 ? await k.prove(OLD) : null;
      const [changed, opened] = await Promise.allSettled([
        pause(n % 5).then(change),
        early ? early() : k.prove(OLD).then((open) => open()),
      ]);
      const vault = await prisma.kernelVault.findUniqueOrThrow({ where: { userId: k.user } });
      const others = await prisma.kernelSession.count({ where: { vaultId: vault.id } });
      return { changed: changed.status, others, opened: opened.status };
    }));
    expect(outcomes.map(({ changed, others }) => ({ changed, others }))).toEqual(outcomes.map(() => ({ changed: 'fulfilled', others: 1 })));
  });

  it('l’annonce d’un effacement naît avec sa clôture, et une seule fois', async () => {
    const k = kernel(prisma as never, userAt(100));
    await k.create(OLD);
    const alerts: string[] = [];
    const slow = new KernelVaultService({
      prisma: prisma as never, opaque: serenityKernelOpaqueServer(serverSetup),
      effects: { async sendAlert({ email }) { alerts.push(email); return false; }, async recordSecurityEvent() {}, emitState() {}, async removeBlobs() {} },
    });
    await Promise.all([slow.destroy(k.user, 'USER_REQUEST', null), slow.destroy(k.user, 'USER_REQUEST', null)]);
    expect(alerts).toEqual(['destroyed']);
    const [notice, ...more] = await prisma.kernelErasureNotice.findMany({ where: { userId: k.user } });
    expect(more).toEqual([]);
    expect(notice).toMatchObject({ reason: 'USER_REQUEST', mailedAt: null });
    expect(notice!.journaledAt).toBeInstanceOf(Date);
  });
});
