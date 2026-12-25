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
  const world = async (ledger: { pendingExpiresAt: Date; interruptedOpenings?: number; interruptedInWindow?: number; interruptedWindowAt?: Date; interruptedAt?: Date; consecutiveFailures?: number }) => {
    const prisma = realPrisma(mongo.url(`kernel_attempts_${(databases += 1)}`));
    clients.push(prisma);
    const { id: userId } = await prisma.user.create({
      data: { username: 'awa', firstName: 'Awa', lastName: 'Diop', email: 'awa@example.com', password: 'x', systemLanguage: 'fr' },
    });
    const vault = await prisma.kernelVault.create({ data: { userId, opaqueRecord: 'r', wrappedMasterKey: 'k' } });
    await prisma.kernelAttemptLedger.create({ data: { vaultId: vault.id, pendingLoginId: LOGIN, pendingTarget: 'VAULT', pendingServerState: 'etat', ...ledger } });
    const mails: string[] = [];
    const notices = kernelNotices(prisma, {
      async sendKernelInterruptedEmail() { mails.push('interrompue'); return { success: true }; },
      async sendKernelAlertEmail({ kind }: { kind: string }) { mails.push(kind); return { success: true }; },
    } as never);
    const service = new KernelVaultService({
      prisma, opaque: serenityKernelOpaqueServer(opaque.server.createSetup()), effects: { ...notices, emitState() {}, async removeBlobs() {} },
    });
    const journal = (eventType: string) => prisma.securityEvent.count({ where: { userId, eventType } });
    const kept = () => prisma.kernelAttemptLedger.findUniqueOrThrow({ where: { vaultId: vault.id } });
    return { service, userId, mails, journal, kept };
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
});
