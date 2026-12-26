/** Le journal du Kernel nomme l'appareil par son modèle et son système (#24492), de l'écriture de l'événement à la route. */
import Fastify, { type FastifyRequest } from 'fastify';
import kernelMeRoutes from '../../../routes/me/kernel';
import { hashKernelToken, type KernelAttemptContext, type KernelSideEffects } from '../KernelVaultService';
import { kernelAttemptContextFrom, kernelNotices } from '../kernel-effects';
import { fakeKernelPrisma } from './kernel-fake-prisma';

const OWNER = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const SESSION = 'session-du-coffre';
const AGENT = 'Meeshy/3.4 CFNetwork/1568 Darwin/24.2.0';

type Line = { eventType: string; status: string; createdAt: Date; metadata?: unknown; userAgent?: string | null; geoLocation?: string | null; ipAddress?: string | null };

async function journal() {
  const lines: Line[] = [];
  const securityEvent = {
    create: async ({ data }: { data: Omit<Line, 'createdAt'> }) => { lines.unshift({ createdAt: new Date(), ...data }); return { id: 'ligne' }; },
    findMany: async ({ select }: { select: Record<string, boolean> }) =>
      lines.map((line) => Object.fromEntries(Object.entries(line).filter(([column]) => select[column]))),
  };
  const prisma = { ...fakeKernelPrisma(), securityEvent };
  const vault = await prisma.kernelVault.create({ data: { userId: OWNER, opaqueRecord: 'record', wrappedMasterKey: 'mk' } });
  await prisma.kernelSession.create({ data: { userId: OWNER, vaultId: vault.id, epoch: 1, tokenHash: hashKernelToken(SESSION), expiresAt: new Date(Date.now() + 60_000) } });
  const notices = kernelNotices(prisma as never, undefined);
  const app = Fastify();
  app.decorate('prisma', prisma as never);
  app.decorate('authenticate', (async (request: FastifyRequest) => {
    Object.assign(request, { authContext: { isAuthenticated: true, registeredUser: { id: OWNER } } });
  }) as never);
  const effects = { ...notices, emitState() {}, async removeBlobs() {} } as KernelSideEffects;
  await app.register(kernelMeRoutes, { opaque: {} as never, effects, store: {} as never });
  const record = (context: KernelAttemptContext | null, metadata?: Record<string, unknown>) =>
    notices.recordSecurityEvent({ userId: OWNER, eventType: 'KERNEL_UNLOCK_FAILED', severity: 'MEDIUM', status: 'FAILED', description: 'essai', metadata, context });
  const read = async (): Promise<Array<{ device: string | null }>> => {
    const response = await app.inject({ method: 'GET', url: '/kernel/attempts', headers: { 'x-kernel-session': SESSION } });
    expect(response.statusCode).toBe(200);
    return response.json().data;
  };
  return { lines, record, read };
}

const requestFrom = (headers: Record<string, string>) => ({ headers: { 'user-agent': AGENT, ...headers }, ip: '127.0.0.1', socket: {} }) as unknown as FastifyRequest;

describe('GET /kernel/attempts — l’appareil', () => {
  it('se lit par son modèle et son système, pas par l’agent brut', async () => {
    const { lines, record, read } = await journal();
    const context = await kernelAttemptContextFrom(requestFrom({ 'x-meeshy-platform': 'ios', 'x-meeshy-device': 'iPhone15,2', 'x-meeshy-os': '18.2' }));
    await record(context, { consecutiveFailures: 1 });
    const [{ device }] = await read();
    expect(device).toContain('iPhone15,2');
    expect(device).toContain('iOS 18.2');
    expect(device).not.toContain('CFNetwork');
    expect(lines[0].metadata).toMatchObject({ consecutiveFailures: 1 });
  });

  it('préfère le nom courant du modèle quand l’app le déclare', async () => {
    const { record, read } = await journal();
    await record(await kernelAttemptContextFrom(requestFrom({ 'x-meeshy-platform': 'ios', 'x-meeshy-device': 'iPhone15,2', 'x-meeshy-device-name': 'iPhone 14 Pro', 'x-meeshy-os': '18.2' })));
    expect((await read())[0].device).toMatch(/^iPhone 14 Pro · iOS 18\.2/);
  });

  it('retombe sur l’agent pour une ligne d’avant, et sur rien sans appareil', async () => {
    const { lines, record, read } = await journal();
    await record(null);
    lines.unshift({ eventType: 'KERNEL_UNLOCKED', status: 'SUCCESS', createdAt: new Date(), metadata: { consecutiveFailures: 0 }, userAgent: AGENT });
    expect((await read()).map((row) => row.device)).toEqual([AGENT, null]);
  });
});
