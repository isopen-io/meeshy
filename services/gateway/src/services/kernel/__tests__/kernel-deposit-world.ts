/**
 * Les routes du Kernel et de ses dépôts sur un Prisma et un stockage en mémoire
 * (#25158). Un coffre prêt, une session ouverte et une paire par dossier sont
 * posés d'avance ; les échanges OPAQUE réels ont leur propre témoin.
 */
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { KERNEL_FOLDERS, type KernelFolder } from '@meeshy/shared/types/kernel-kept';
import kernelMeRoutes, { type KernelRoutesOptions } from '../../../routes/me/kernel';
import kernelDepositMeRoutes from '../../../routes/me/kernel-deposits';
import type { MediaObjectStore, ObjectBody } from '../../storage/objects/MediaObjectStore';
import type { KernelOpaqueServer } from '../KernelOpaqueServer';
import { hashKernelToken, type KernelSideEffects } from '../KernelVaultService';
import { fakeKernelPrisma } from './kernel-fake-prisma';
import { sealedKey } from './kernel-sealed-fixtures';

export const ME = 'a'.repeat(24);
export const OTHER = 'b'.repeat(24);
export const SESSION = 'session-du-coffre';
export const EPOCH = 3;

const bytesOf = (label: string, length: number) => {
  const block = createHash('sha512').update(label).digest();
  return Buffer.concat([block, block]).subarray(0, length);
};
export const publicKeyOf = (label: string) => Buffer.concat([Buffer.from([5]), bytesOf(label, 32)]).toString('base64url');
export const keyIdOf = (publicKey: string) => createHash('sha256').update(Buffer.from(publicKey, 'base64url')).digest('base64url');
export const sealOf = (label: string) => Buffer.concat([Buffer.from([1]), bytesOf(label, 80)]).toString('base64url');
export const pairOf = (folder: string) => ({ publicKey: publicKeyOf(folder), sealedPrivateKey: sealedKey(`sk-${folder}`) });
export const keyIdFor = (folder: string) => keyIdOf(pairOf(folder).publicKey);

/** Un stockage dont une écriture se retient à la demande. */
export function memoryStore() {
  const files = new Map<string, Buffer>();
  let hold: Promise<void> | null = null;
  const store = {
    files,
    /** La prochaine écriture attend `release` ; `started` dit qu'elle est en vol. */
    holdNextWrite() {
      let release!: () => void;
      let begin!: () => void;
      const started = new Promise<void>((resolve) => { begin = resolve; });
      hold = new Promise<void>((resolve) => { release = resolve; });
      const held = hold;
      store.write = async (key: string, object: ObjectBody) => {
        if (hold === held) { hold = null; begin(); await held; }
        files.set(key, object.body as Buffer);
      };
      return { release, started };
    },
    /** Ce qui se passe pendant que la prochaine part est cherchée. */
    duringNextHead(meanwhile: () => Promise<unknown>) {
      const { head } = store;
      store.head = async (key: string) => {
        store.head = head;
        await meanwhile();
        return head(key);
      };
    },
    async write(key: string, object: ObjectBody) { files.set(key, object.body as Buffer); },
    async head(key: string) { return files.has(key) ? { size: files.get(key)!.length, etag: 'e', lastModified: null, contentType: null } : null; },
    async read(key: string) { return files.has(key) ? Readable.from(files.get(key)!) : null; },
    async remove(key: string) { files.delete(key); },
  };
  return store as typeof store & MediaObjectStore;
}

export type KernelTestPrisma = ReturnType<typeof fakeKernelPrisma>;

type WorldOptions = Partial<KernelRoutesOptions> & { readonly prisma?: any; readonly redis?: unknown; readonly notificationService?: unknown };

/** Les deux jeux de routes, montés comme en production ; `x-user` nomme le compte. */
export async function kernelApp({ prisma, redis = null, notificationService, ...options }: WorldOptions & { readonly store: MediaObjectStore }) {
  const states: Array<{ userId: string; reason: string; epoch: number; origin?: string }> = [];
  const events: Array<Parameters<KernelSideEffects['recordSecurityEvent']>[0]> = [];
  const effects: KernelSideEffects = {
    async sendAlert() {},
    async recordSecurityEvent(event) { events.push(event); },
    emitState(userId, reason, epoch, origin) { states.push({ userId, reason, epoch, ...(origin ? { origin } : {}) }); },
    async removeBlobs(keys) { for (const key of keys) await options.store.remove(key); },
  };
  const app = Fastify({ bodyLimit: 16 * 1024 * 1024 });
  app.decorate('prisma', prisma as never);
  app.decorate('redis', redis as never);
  if (notificationService) app.decorate('notificationService' as never, notificationService as never);
  app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    const id = request.headers['x-user'];
    if (!id) return reply.code(401).send({ success: false, error: 'Authentication required', code: 'UNAUTHORIZED' });
    Object.assign(request, { authContext: { isAuthenticated: true, registeredUser: { id } } });
  });
  const routes = { opaque: {} as KernelOpaqueServer, effects, depositsEnabled: () => true, ...options };
  await app.register(kernelMeRoutes, routes);
  await app.register(kernelDepositMeRoutes, routes);
  return { app, states, events };
}

type CallOptions = { readonly user?: string; readonly session?: string | null; readonly token?: string; readonly deposits?: boolean; readonly body?: unknown };

export function caller(app: Awaited<ReturnType<typeof kernelApp>>['app']) {
  return async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, { user = ME, session = null, token, deposits = false, body }: CallOptions = {}) => {
    const raw = Buffer.isBuffer(body);
    const response = await app.inject({
      method, url,
      headers: {
        'x-user': user,
        ...(session ? { 'x-kernel-session': session } : {}),
        ...(token ? { 'x-kernel-deposit': token } : {}),
        ...(deposits ? { 'x-kernel-deposits': '1' } : {}),
        ...(raw ? { 'content-type': 'application/octet-stream' } : {}),
      },
      ...(body === undefined ? {} : { payload: body as Buffer }),
    });
    const json = String(response.headers['content-type'] ?? '').includes('json') ? response.json() : null;
    return { status: response.statusCode, code: json?.code as string | undefined, data: json?.data, json, headers: response.headers, raw: response.rawPayload };
  };
}

export const depositBody = (clientItemId: string, change: Record<string, unknown> = {}) => {
  const folder = (change.folder as KernelFolder | undefined) ?? 'IMAGE';
  return {
    clientItemId, folder, epoch: EPOCH, keyId: keyIdFor(folder), depositSeal: sealOf(`dek-${clientItemId}`),
    encryptedManifest: 'bWFuaWZlc3Rl', cipherSize: 28, partCount: 1, ...change,
  };
};

export const itemBody = (clientItemId: string, change: Record<string, unknown> = {}) => ({
  clientItemId, category: 'IMAGE', encryptedManifest: 'bWFuaWZlc3Rl', wrappedDek: sealedKey(`dek-${clientItemId}`), cipherSize: 28, partCount: 1, ...change,
});

/** Les gestes d'un appareil, par la passerelle que `call` atteint. */
function deviceOn(call: ReturnType<typeof caller>) {
  return {
    start: (clientItemId: string, change: Record<string, unknown> = {}) => call('POST', '/kernel/deposits', { body: depositBody(clientItemId, change) }),
    part: (id: string, token: string, bytes: Buffer = Buffer.from('chiffre'), n = 0, user = ME) => call('PUT', `/kernel/deposits/${id}/parts/${n}`, { token, body: bytes, user }),
    commit: (id: string, token: string, user = ME) => call('POST', `/kernel/deposits/${id}/commit`, { token, user }),
    abandon: (id: string, token: string, user = ME) => call('DELETE', `/kernel/deposits/${id}`, { token, user }),
    withCode: (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown, deposits = true) => call(method, url, { session: SESSION, deposits, body }),
  };
}

export async function kernelWorld(options: Omit<WorldOptions, 'store'> & { readonly store?: ReturnType<typeof memoryStore>; readonly provisioned?: readonly KernelFolder[] } = {}) {
  const prisma: KernelTestPrisma = options.prisma ?? fakeKernelPrisma();
  const store = options.store ?? memoryStore();
  let clock = new Date('2026-12-24T12:00:00Z');
  const { app, states, events } = await kernelApp({ now: () => clock, ...options, prisma, store });
  const vault = await prisma.kernelVault.create({ data: { userId: ME, state: 'ACTIVE', epoch: EPOCH, opaqueRecord: 'r', wrappedMasterKey: sealedKey('mk') } });
  const provisioned = options.provisioned ?? KERNEL_FOLDERS;
  for (const folder of KERNEL_FOLDERS) {
    const { publicKey, sealedPrivateKey } = pairOf(folder);
    await prisma.kernelCategoryKey.create({
      data: {
        vaultId: vault.id, category: folder, mode: 'INHERITED', wrappedKey: sealedKey(`ck-${folder}`), epoch: EPOCH,
        ...(provisioned.includes(folder) ? { depositPublicKey: publicKey, depositSealedPrivateKey: sealedPrivateKey, depositKeyId: keyIdOf(publicKey) } : {}),
      },
    });
  }
  await prisma.kernelSession.create({
    data: { tokenHash: hashKernelToken(SESSION), vaultId: vault.id, userId: ME, epoch: EPOCH, openedCategories: [], expiresAt: new Date('2030-01-01T00:00:00Z') },
  });
  const call = caller(app);
  const row = (id: string) => prisma.kernelItem.findFirst({ where: { id } }) as Promise<Record<string, any> | null>;
  const vaultRow = () => prisma.kernelVault.findFirst({ where: { id: vault.id } }) as Promise<Record<string, any>>;
  const setVault = (data: Record<string, unknown>) => prisma.kernelVault.update({ where: { id: vault.id }, data });
  const setKey = (category: string, data: Record<string, unknown>) => prisma.kernelCategoryKey.updateMany({ where: { vaultId: vault.id, category }, data });

  const { start, part, commit, abandon, withCode } = deviceOn(call);
  /** Un dépôt gardé d'un bout à l'autre. */
  const deposit = async (clientItemId: string, bytes = Buffer.from('chiffre'), change: Record<string, unknown> = {}) => {
    const { data } = await start(clientItemId, change);
    await part(data.id, data.depositToken, bytes);
    const kept = await commit(data.id, data.depositToken);
    expect(kept.data).toEqual({ id: data.id, state: 'DEPOSITED' });
    return data.id as string;
  };
  /** Le parcours du code, tel que les appareils le jouent aujourd'hui. Rend l'état final et ce qui se relit. */
  const addWithCode = async (clientItemId: string, bytes: Buffer = Buffer.from('par le code'), change: Record<string, unknown> = {}) => {
    const created = await withCode('POST', '/kernel/items', itemBody(clientItemId, change));
    if (created.status !== 200 || created.data.state !== 'PENDING') return created;
    await withCode('PUT', `/kernel/items/${created.data.id}/parts/0`, bytes);
    return withCode('POST', `/kernel/items/${created.data.id}/commit`);
  };
  const reread = async (id: string, n = 0) => (await withCode('GET', `/kernel/items/${id}/parts/${n}`)).raw.toString();

  return {
    app, prisma, store, states, events, vaultId: vault.id as string, call, row, vaultRow, setVault, setKey,
    start, part, commit, abandon, deposit, withCode, addWithCode, reread,
    advance: (ms: number) => { clock = new Date(clock.getTime() + ms); },
    now: () => clock,
    items: () => prisma.kernelItem.findMany({}) as Promise<Array<Record<string, any>>>,
    /** Une autre passerelle, sur la même base et le même stockage. */
    otherGateway: async () => deviceOn(caller((await kernelApp({ now: () => clock, ...options, prisma, store })).app)),
  };
}
