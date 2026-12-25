/**
 * Les essais du Kernel sur un MongoDB RÉEL (#26124, #21491) : de vrais conflits
 * d'écriture. Un double exécute les écritures l'une après l'autre : il ne prouve
 * rien d'une course.
 *
 * @jest-environment node
 */
import * as opaque from '@serenity-kit/opaque';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { KernelVaultService } from '../KernelVaultService';
import { serenityKernelOpaqueServer } from '../KernelOpaqueServer';
import { kernelNotices } from '../kernel-effects';
import { interruptedErasures } from '../kernel-erase';
import { hashKernelToken } from '../kernel-tokens';
import { countFailedAttempt } from '../kernel-failed-attempt';

jest.setTimeout(120_000);

const TOGETHER = 8;
const LOGIN = 'essai';
const HOUR = 3600_000;

describeWithMongod('les essais du Kernel, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  const clients: Array<{ $disconnect(): Promise<void> }> = [];
  let databases = 0;

  beforeAll(async () => {
    await opaque.ready;
    mongo = await startReplicaSet();
  });
  afterAll(async () => {
    await Promise.all(clients.map((client) => client.$disconnect()));
    await mongo?.stop();
  });

  /** Un coffre dont un essai est en place, et le vrai journal de sécurité. */
  const world = async (ledger: { pendingExpiresAt: Date; interruptedOpenings?: number; interruptedInWindow?: number; interruptedWindowAt?: Date; interruptedAt?: Date; consecutiveFailures?: number; lastFailureAt?: Date }, onEvent: (eventType: string) => Promise<void> = async () => {}) => {
    const prisma = realPrisma(mongo.url(`kernel_attempts_${(databases += 1)}`));
    clients.push(prisma);
    const { id: userId } = await prisma.user.create({
      data: { username: 'awa', firstName: 'Awa', lastName: 'Diop', email: 'awa@example.com', password: 'x', systemLanguage: 'fr' },
    });
    const vault = await prisma.kernelVault.create({ data: { userId, opaqueRecord: 'r', wrappedMasterKey: 'k', codeChangedAt: new Date('2026-01-01') } });
    await prisma.kernelAttemptLedger.create({ data: { vaultId: vault.id, pendingLoginId: LOGIN, pendingTarget: 'VAULT', pendingServerState: 'etat', ...ledger } });
    const mails: string[] = [];
    const notices = kernelNotices(prisma, {
      async sendKernelInterruptedEmail() { mails.push('interrompue'); return { success: true }; },
      async sendKernelAlertEmail({ kind }: { kind: string }) { mails.push(kind); return { success: true }; },
    } as never);
    const service = new KernelVaultService({
      prisma, opaque: serenityKernelOpaqueServer(opaque.server.createSetup()), effects: {
        ...notices,
        async recordSecurityEvent(event) { await onEvent(event.eventType); return notices.recordSecurityEvent(event); },
        emitState() {},
        async removeBlobs() {},
      },
    });
    const journal = (eventType: string) => prisma.securityEvent.count({ where: { userId, eventType } });
    const kept = () => prisma.kernelAttemptLedger.findUniqueOrThrow({ where: { vaultId: vault.id } });
    const state = async () => (await prisma.kernelVault.findUniqueOrThrow({ where: { id: vault.id } })).state;
    return { prisma, vaultId: vault.id, service, userId, mails, journal, kept, state };
  };

  it('huit lectures d’état d’un même essai échu : une interruption, une ligne au journal, un courriel', async () => {
    const now = Date.now();
    const w = await world({
      pendingExpiresAt: new Date(now - 1000),
      interruptedOpenings: 4, interruptedInWindow: 4, interruptedAt: new Date(now - 48 * HOUR), interruptedWindowAt: new Date(now - 72 * HOUR),
    });
    await Promise.all(Array.from({ length: TOGETHER }, () => w.service.status(w.userId)));
    expect(await w.kept()).toMatchObject({ interruptedOpenings: 5, interruptedInWindow: 5, consecutiveFailures: 0, pendingLoginId: null });
    expect(await w.journal('KERNEL_UNLOCK_INTERRUPTED')).toBe(1);
    expect(w.mails).toEqual(['interrompue']);
  });

  it('huit abandons du même essai : un seul échec compté, sa pause posée, un courriel', async () => {
    const now = Date.now();
    const w = await world({ pendingExpiresAt: new Date(now + HOUR), consecutiveFailures: 2 });
    const settled = await Promise.allSettled(Array.from({ length: TOGETHER }, () => w.service.abortUnlock(w.userId, LOGIN, null)));
    expect(settled.some(({ status }) => status === 'fulfilled')).toBe(true);
    const ledger = await w.kept();
    expect(ledger).toMatchObject({ consecutiveFailures: 3, pendingLoginId: null });
    expect(ledger.lockedUntil!.getTime()).toBeGreaterThanOrEqual(now + HOUR);
    expect(await w.journal('KERNEL_UNLOCK_FAILED')).toBe(1);
    expect(w.mails).toEqual(['first-alert']);
  });

  const failed = 'KERNEL_UNLOCK_FAILED';

  it('la passerelle s’arrête au 10e échec : le coffre est déjà condamné, plus rien ne s’ouvre et la reprise le finit', async () => {
    const w = await world({ pendingExpiresAt: new Date(Date.now() + HOUR), consecutiveFailures: 9 }, async (type) => { if (type === failed) throw new Error('arrêt'); });
    await expect(w.service.abortUnlock(w.userId, LOGIN, null)).rejects.toThrow('arrêt');
    expect(await w.state()).toBe('DESTROYING');
    expect(await w.service.status(w.userId)).toMatchObject({ state: 'DESTROYED' });
    expect(await interruptedErasures(w.prisma, new Date(Date.now() + HOUR))).toEqual([expect.objectContaining({ vaultId: w.vaultId, reason: 'FAILURES' })]);
  });

  it('aucun essai ne part pendant que le 10e échec se journalise', async () => {
    const during: unknown[] = [];
    const { startLoginRequest } = opaque.client.startLogin({ password: '483920' });
    const w: Awaited<ReturnType<typeof world>> = await world({ pendingExpiresAt: new Date(Date.now() + HOUR), consecutiveFailures: 9 }, async (type) => {
      if (type === failed) during.push(await w.service.startUnlock(w.userId, 'VAULT', startLoginRequest, null).catch(({ code }) => code));
    });
    expect(await w.service.abortUnlock(w.userId, LOGIN, null)).toMatchObject({ destroyed: true });
    expect(during).toEqual(['VAULT_DESTROYED']);
    expect(await w.state()).toBe('DESTROYED');
  });

  it('un coffre resté actif à dix échecs, d’avant ce correctif, se détruit au premier regard ; recréé, il n’hérite de rien', async () => {
    const past = new Date(Date.now() - HOUR);
    const w = await world({ pendingExpiresAt: past, consecutiveFailures: 10, lastFailureAt: past });
    await w.prisma.kernelVault.updateMany({ data: { codeChangedAt: new Date() } });
    expect(await w.service.status(w.userId)).toMatchObject({ state: 'ACTIVE' });
    await w.prisma.kernelVault.updateMany({ data: { codeChangedAt: new Date('2026-01-01') } });
    expect(await w.service.status(w.userId)).toMatchObject({ state: 'DESTROYED' });
    expect(w.mails).toContain('destroyed');
  });

  it('une session qui sert sans cesse n’empêche ni de compter l’échec, ni de poser la pause', async () => {
    for (let round = 0; round < 5; round += 1) {
      const w = await world({ pendingExpiresAt: new Date(Date.now() + HOUR), consecutiveFailures: 2 });
      await w.prisma.kernelSession.create({ data: { tokenHash: hashKernelToken('jeton'), vaultId: w.vaultId, userId: w.userId, epoch: 1, expiresAt: new Date(Date.now() + HOUR) } });
      let running = true;
      const reads = Array.from({ length: TOGETHER }, async () => { while (running) await w.service.requireSession(w.userId, 'jeton').catch(() => undefined); });
      try {
        expect(await w.service.abortUnlock(w.userId, LOGIN, null)).toMatchObject({ consecutiveFailures: 3, lockedUntil: expect.any(String) });
      } finally {
        running = false;
        await Promise.all(reads);
      }
      expect(await w.kept()).toMatchObject({ consecutiveFailures: 3, pendingLoginId: null });
      await expect(w.service.requireSession(w.userId, 'jeton')).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    }
  });

  it('la pause ferme une session dont la ligne est restée : la passerelle s’est arrêtée avant de la ranger', async () => {
    const w = await world({ pendingExpiresAt: new Date(Date.now() - HOUR) });
    await w.prisma.kernelSession.create({ data: { tokenHash: hashKernelToken('jeton'), vaultId: w.vaultId, userId: w.userId, epoch: 1, expiresAt: new Date(Date.now() + HOUR) } });
    expect(await w.service.requireSession(w.userId, 'jeton')).toMatchObject({ vaultId: w.vaultId });
    await w.prisma.kernelAttemptLedger.updateMany({ data: { lockedUntil: new Date(Date.now() + HOUR) } });
    await expect(w.service.requireSession(w.userId, 'jeton')).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
  });

  it('la pause referme les sessions avant que l’échec se journalise', async () => {
    const w = await world({ pendingExpiresAt: new Date(Date.now() + HOUR), consecutiveFailures: 2 }, async (type) => { if (type === failed) throw new Error('arrêt'); });
    await w.prisma.kernelSession.create({ data: { tokenHash: 'h', vaultId: w.vaultId, userId: w.userId, epoch: 1, expiresAt: new Date(Date.now() + HOUR) } });
    await expect(w.service.abortUnlock(w.userId, LOGIN, null)).rejects.toThrow('arrêt');
    expect(await w.prisma.kernelSession.count()).toBe(0);
  });

  it('un compteur illisible s’arrête sur une erreur, jamais dans une boucle', async () => {
    const w = await world({ pendingExpiresAt: new Date(Date.now() + HOUR) });
    await w.prisma.$runCommandRaw({ update: 'KernelAttemptLedger', updates: [{ q: {}, u: { $unset: { consecutiveFailures: '' } } }] });
    await expect(countFailedAttempt(w.prisma, { vaultId: w.vaultId, epoch: 1, loginId: LOGIN, now: new Date(), destroyAt: 10 })).rejects.toThrow('never settled');
  });
});
