/**
 * Une session du Kernel ne s'ouvre qu'avec le code EN VIGUEUR à l'instant où
 * elle s'ouvre (#26096, #26097), et l'annonce d'un effacement survit à un arrêt.
 * Les croisements se jouent un par un sur le double, puis ensemble sur un vrai
 * MongoDB : lui seul départage deux écritures simultanées.
 */
import * as opaque from '@serenity-kit/opaque';
import { KERNEL_CATEGORIES, KernelVaultService, type KernelPrisma, type KernelSideEffects } from '../KernelVaultService';
import { KERNEL_OPAQUE_SERVER_IDENTIFIER, serenityKernelOpaqueServer } from '../KernelOpaqueServer';
import { kernelNotices } from '../kernel-effects';
import { withdrawAttempt } from '../kernel-erase';
import { resumeErasureNotices } from '../kernel-erasure-notice';
import { EmailService } from '../../EmailService';
import type { RecipientAddressState } from '../../email/recipient-policy';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { KERNEL_CONTACT_SUGGESTION_INDEXES } from '../../../migrations/named/kernel-contact-alias-friend-suggestion-indexes';
import { fakeKernelPrisma } from './kernel-fake-prisma';
import { sealedKey } from './kernel-sealed-fixtures';

const mockSendViaBrevo = jest.fn(async () => ({ success: true, messageId: 'm' }));
jest.mock('../../email/providers', () => ({ sendViaBrevo: () => mockSendViaBrevo(), sendViaSendGrid: jest.fn(), sendViaMailgun: jest.fn() }));

jest.setTimeout(120_000);

const identifiers = { server: KERNEL_OPAQUE_SERVER_IDENTIFIER };
const keyStretching = 'memory-constrained' as const;
const OLD = '483920';
const NEW = '111222';
type Door = 'VAULT' | 'IMAGE' | 'VIDEO';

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

  it('changer le code du Kernel ne retire pas l’essai d’un dossier, qui ne compte toujours pas (#26902)', async () => {
    const h = await setup();
    await (await h.change(h.sessionToken, OLD, 'IMAGE'))();
    const change = await h.change(h.sessionToken, NEW);
    const guess = await h.prove('faux', 'IMAGE', h.sessionToken);
    await change();
    expect(h.ledger().pendingTarget).toBe('IMAGE');
    await guess();
    expect(h.ledger()).toMatchObject({ consecutiveFailures: 0, pendingLoginId: null });
  });

  it('changer le code d’un dossier ne rend pas l’essai du Kernel : il reste compté', async () => {
    const h = await setup();
    const change = await h.change(h.sessionToken, OLD, 'IMAGE');
    const guess = await h.prove('faux');
    await change();
    expect(h.ledger().pendingTarget).toBe('VAULT');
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

  it('une session refermée au moment même d’ouvrir : l’essai est rendu, sans interruption comptée', async () => {
    const h = await setup();
    await (await h.change(h.sessionToken, OLD, 'IMAGE'))();
    const open = await h.prove(OLD, 'IMAGE', h.sessionToken);
    // Le double n'annule rien : ce qu'une transaction annulée aurait laissé se remet ici.
    const run = h.prisma.$transaction;
    h.prisma.$transaction = async (write) => {
      h.prisma.$transaction = run;
      await h.service.lock(h.user, h.sessionToken);
      const before = { ...h.ledger() };
      return run(write).catch((error) => { Object.assign(h.ledger(), before); throw error; });
    };
    await expect(open()).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(h.ledger()).toMatchObject({ pendingLoginId: null, consecutiveFailures: 0 });
  });

  it.each(['VAULT', 'IMAGE'] as const)('un nœud d’avant change le code (%s) sans retirer l’essai : rien ne s’ouvre', async (door) => {
    const h = await setup();
    const session = door === 'VAULT' ? null : h.sessionToken;
    if (door !== 'VAULT') await (await h.change(h.sessionToken, OLD, door))();
    // Le code du dossier vient d'un autre appareil : cette session ne l'a pas ouvert.
    h.prisma.kernelSession.rows[0].openedCategories = [];
    const open = await h.prove(OLD, door, session);
    const row = door === 'VAULT' ? h.prisma.kernelVault.rows[0] : h.prisma.kernelCategoryKey.rows.find(({ category }) => category === door)!;
    row.opaqueRecord = `${row.opaqueRecord.slice(0, -2)}AA`;
    await expect(open()).rejects.toMatchObject({ code: 'NO_ATTEMPT' });
    expect(h.alive()).toBe(1);
    expect(h.prisma.kernelSession.rows[0].openedCategories).toEqual([]);
  });

  it('un effacement commencé pendant l’essai : rien ne s’ouvre', async () => {
    const h = await setup();
    const open = await h.prove(OLD);
    const run = h.prisma.$transaction;
    h.prisma.$transaction = async (write) => { h.prisma.$transaction = run; h.prisma.kernelVault.rows[0].state = 'DESTROYING'; return run(write); };
    await expect(open()).rejects.toMatchObject({ code: 'VAULT_DESTROYED' });
    expect(h.alive()).toBe(1);
  });

  it('une session refermée au moment de changer le code d’un dossier : le code ne change pas', async () => {
    const h = await setup();
    const change = await h.change(h.sessionToken, NEW, 'IMAGE');
    const run = h.prisma.$transaction;
    h.prisma.$transaction = async (write) => { h.prisma.$transaction = run; await h.service.lock(h.user, h.sessionToken); return run(write); };
    await expect(change()).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(h.prisma.kernelCategoryKey.rows.find(({ category }) => category === 'IMAGE')!.mode).toBe('INHERITED');
  });

  it('le code qu’un autre appareil vient de poser sur un dossier ne s’écrase pas', async () => {
    const h = await setup();
    const grant = await (await h.prove(OLD))();
    if (!grant?.ok) throw new Error('ouverture refusée');
    const other = await h.change(grant.grant.sessionToken, NEW, 'IMAGE');
    const run = h.prisma.$transaction;
    h.prisma.$transaction = async (write) => { h.prisma.$transaction = run; await other(); return run(write); };
    await expect(h.service.finishCodeChange(h.user, h.sessionToken, { target: 'IMAGE', mode: 'INHERITED', wrappedKey: sealedKey('a') }))
      .rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(h.prisma.kernelCategoryKey.rows.find(({ category }) => category === 'IMAGE')!.mode).toBe('OWN_CODE');
  });

  it('changer le code d’un dossier le referme sur les autres appareils', async () => {
    const h = await setup();
    const grant = await (await h.prove(OLD))();
    if (!grant?.ok) throw new Error('ouverture refusée');
    const other = grant.grant.sessionToken;
    await (await h.change(h.sessionToken, OLD, 'IMAGE'))();
    expect(await h.opens(OLD, 'IMAGE', h.sessionToken)).toBe(true);
    expect(await h.opens(OLD, 'IMAGE', other)).toBe(true);
    await (await h.change(h.sessionToken, NEW, 'IMAGE'))();
    await expect(h.service.requireCategoryAccess(h.user, other, 'IMAGE')).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    await expect(h.service.requireCategoryAccess(h.user, h.sessionToken, 'IMAGE')).resolves.toBeDefined();
  });

  it('un dossier refermé pendant qu’on en ouvre un autre ne se rouvre pas', async () => {
    const h = await setup();
    const grant = await (await h.prove(OLD))();
    if (!grant?.ok) throw new Error('ouverture refusée');
    const other = grant.grant.sessionToken;
    for (const door of ['IMAGE', 'VIDEO'] as const) await (await h.change(h.sessionToken, OLD, door))();
    expect(await h.opens(OLD, 'IMAGE', h.sessionToken)).toBe(true);
    expect(await h.opens(OLD, 'IMAGE', other)).toBe(true);
    const recode = await h.change(h.sessionToken, NEW, 'IMAGE');
    const open = await h.prove(OLD, 'VIDEO', other);
    const run = h.prisma.$transaction;
    h.prisma.$transaction = async (write) => { h.prisma.$transaction = run; await recode(); return run(write); };
    expect((await open())?.ok).toBe(true);
    await expect(h.service.requireCategoryAccess(h.user, other, 'IMAGE')).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    await expect(h.service.requireCategoryAccess(h.user, other, 'VIDEO')).resolves.toBeDefined();
  });

  it.each(['VAULT', 'IMAGE'] as const)('un changement de code (%s) commencé avant la pause n’aboutit pas pendant elle', async (door) => {
    const h = await setup();
    await h.opens('000000');
    const recode = await h.change(h.sessionToken, NEW, door);
    const run = h.prisma.$transaction;
    h.prisma.$transaction = async (write) => {
      h.prisma.$transaction = run;
      h.ledger().lockedUntil = new Date(Date.now() + 3_600_000);
      return run(write);
    };
    await expect(recode()).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
  });

  it('retirer un essai écrit toujours une valeur neuve, sinon MongoDB n’y verrait aucun conflit', async () => {
    const h = await setup();
    const before = new Date(Date.now() + 60_000);
    h.ledger().updatedAt = before;
    const write = h.prisma.kernelAttemptLedger.updateMany;
    const dates: Date[] = [];
    h.prisma.kernelAttemptLedger.updateMany = async (args: any) => { dates.push(args.data.updatedAt); return write(args); };
    await withdrawAttempt(h.prisma as never, h.ledger().vaultId, 'VAULT', new Date());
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
  /** Quatre comptes à la fois : la preuve se calcule dans CE processus, et plus de monde y ferait expirer des transactions. */
  const waves = async <T>(count: number, play: (n: number) => Promise<T>): Promise<T[]> => {
    const played: T[] = [];
    for (let from = 0; from < count; from += 4) {
      played.push(...await Promise.all(Array.from({ length: Math.min(4, count - from) }, (_, n) => play(from + n))));
    }
    return played;
  };

  it('aucune session née de l’ancien code ne survit au changement, quel que soit l’ordre', async () => {
    const outcomes = await waves(24, async (n) => {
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
    });
    expect(outcomes.map(({ changed, others }) => ({ changed, others }))).toEqual(outcomes.map(() => ({ changed: 'fulfilled', others: 1 })));
  });

  it('les premiers effacements d’une base neuve aboutissent ensemble', async () => {
    const bare = realPrisma(mongo.url('kernel_bare'));
    try {
      const all = Array.from({ length: 6 }, (_, n) => kernel(bare as never, userAt(200 + n)));
      for (const k of all) await k.create(OLD);
      await Promise.all(all.map((k) => k.service.destroy(k.user, 'USER_REQUEST', null)));
      expect(await bare.kernelVault.count({ where: { state: 'DESTROYED' } })).toBe(6);
    } finally {
      await bare.$disconnect();
    }
  });

  it('un effacement et une ouverture ensemble : aucune session ne reste', async () => {
    const left = await waves(12, async (n) => {
      const k = kernel(prisma as never, userAt(300 + n));
      await k.create(OLD);
      const open = await k.prove(OLD);
      await Promise.allSettled([pause(n % 4).then(() => k.service.destroy(k.user, 'USER_REQUEST', null)), open()]);
      const vault = await prisma.kernelVault.findUniqueOrThrow({ where: { userId: k.user } });
      return { state: vault.state, sessions: await prisma.kernelSession.count({ where: { vaultId: vault.id } }) };
    });
    expect(left).toEqual(left.map(() => ({ state: 'DESTROYED', sessions: 0 })));
  });

  it('un nœud d’avant change le code pendant l’ouverture : aucune session de l’ancien ne reste', async () => {
    const outcomes = await waves(24, async (n) => {
      const k = kernel(prisma as never, userAt(400 + n));
      const { sessionToken } = await k.create(OLD);
      const vault = await prisma.kernelVault.findUniqueOrThrow({ where: { userId: k.user } });
      const mine = await prisma.kernelSession.findFirstOrThrow({ where: { vaultId: vault.id } });
      await k.service.requireSession(k.user, sessionToken);
      const open = await k.prove(OLD);
      const legacy = () => prisma.$transaction(async (tx) => {
        await tx.kernelVault.updateMany({ where: { id: vault.id, opaqueRecord: vault.opaqueRecord }, data: { opaqueRecord: `${vault.opaqueRecord!.slice(0, -2)}AA` } });
        await tx.kernelSession.deleteMany({ where: { vaultId: vault.id, NOT: { id: mine.id } } });
      });
      const [changed] = await Promise.allSettled([pause(n).then(legacy), open()]);
      return { changed: changed.status, sessions: await prisma.kernelSession.count({ where: { vaultId: vault.id } }) };
    });
    const landed = outcomes.filter(({ changed }) => changed === 'fulfilled');
    expect(landed.length).toBeGreaterThan(0);
    expect(landed.map(({ sessions }) => sessions)).toEqual(landed.map(() => 1));
  });

  it('une adresse qu’on n’a pas pu lire ne perd pas l’annonce : le courriel part au passage suivant', async () => {
    const k = kernel(prisma as never, userAt(101));
    await k.create(OLD);
    let readable = false;
    const recipientLookup = async (): Promise<RecipientAddressState> => {
      if (!readable) throw new Error('base muette');
      return 'verified';
    };
    const previousKey = process.env.BREVO_API_KEY;
    process.env.BREVO_API_KEY = 'cle-de-test';
    const mails = new EmailService({ recipientLookup });
    if (previousKey === undefined) delete process.env.BREVO_API_KEY; else process.env.BREVO_API_KEY = previousKey;
    const people = {
      securityEvent: { create: async () => ({ id: 'e' }) },
      user: { findUnique: async () => ({ email: 'awa@example.com', firstName: 'Awa', displayName: null, systemLanguage: 'fr', timezone: null }) },
    };
    const notices = kernelNotices(people as never, mails);
    const service = new KernelVaultService({ prisma: prisma as never, opaque: serenityKernelOpaqueServer(serverSetup), effects: { ...notices, emitState() {}, async removeBlobs() {} } });
    const due = () => prisma.kernelErasureNotice.count({ where: { userId: k.user } });
    await service.destroy(k.user, 'USER_REQUEST', null);
    expect(await due()).toBe(1);
    expect(mockSendViaBrevo).not.toHaveBeenCalled();
    readable = true;
    await resumeErasureNotices(prisma as never, notices, () => new Date(Date.now() + 2 * 3600_000));
    expect(mockSendViaBrevo).toHaveBeenCalledTimes(1);
    expect(await due()).toBe(0);
  });

  it('une annonce impossible ne fait pas échouer un effacement abouti', async () => {
    const k = kernel(prisma as never, userAt(102));
    await k.create(OLD);
    const service = new KernelVaultService({
      prisma: prisma as never, opaque: serenityKernelOpaqueServer(serverSetup),
      effects: { async sendAlert() {}, async recordSecurityEvent() { throw new Error('coupure'); }, emitState() {}, async removeBlobs() {} },
    });
    await expect(service.destroy(k.user, 'USER_REQUEST', null)).resolves.toBeUndefined();
    expect(await prisma.kernelErasureNotice.count({ where: { userId: k.user } })).toBe(1);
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
