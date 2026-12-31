/**
 * Les messages, publications et communautés à part (#26896), par les ROUTES et le vrai OPAQUE. Prouvé ici : un dossier à
 * part n'existe qu'au geste de son propriétaire ; son code se pose, se demande et se retire comme celui d'Images ; sans
 * lui, rien n'en sort, ni clé, ni ligne, ni déplacement.
 */
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import * as opaque from '@serenity-kit/opaque';
import { KERNEL_CATEGORIES } from '@meeshy/shared/types/kernel-kept';
import kernelMeRoutes from '../../../routes/me/kernel';
import type { KernelSideEffects } from '../KernelVaultService';
import { serenityKernelOpaqueServer, KERNEL_OPAQUE_SERVER_IDENTIFIER } from '../KernelOpaqueServer';
import type { MediaObjectStore } from '../../storage/objects/MediaObjectStore';
import { fakeKernelPrisma } from './kernel-fake-prisma';
import { sealedKey } from './kernel-sealed-fixtures';

jest.setTimeout(120_000);

const USER = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const CODE = 'soleil42mer';
const KEY_A = 'A'.repeat(80);
const KEY_B = 'B'.repeat(80);
const MIB = 1024 * 1024;
const identifiers = { server: KERNEL_OPAQUE_SERVER_IDENTIFIER };

let serverSetup: string;
beforeAll(async () => {
  await opaque.ready;
  serverSetup = opaque.server.createSetup();
});

const silent: KernelSideEffects = { async sendAlert() {}, async recordSecurityEvent() {}, emitState() {}, async removeBlobs() {} };

function memoryStore(): MediaObjectStore {
  const parts = new Set<string>();
  return {
    async write(key: string) { parts.add(key); },
    async head(key: string) { return parts.has(key) ? { size: 1 } : null; },
  } as unknown as MediaObjectStore;
}

async function harness(schema: { categoryKeyIndex?: boolean } = {}) {
  const prisma = fakeKernelPrisma(schema);
  const app: FastifyInstance = Fastify({ bodyLimit: 50 * MIB });
  app.decorate('prisma', prisma as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    Object.assign(request, { authContext: { isAuthenticated: true, registeredUser: { id: request.headers['x-user'] ?? USER } } });
  });
  await app.register(kernelMeRoutes, { opaque: serenityKernelOpaqueServer(serverSetup), effects: silent, store: memoryStore() });
  await app.ready();

  const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, options: { payload?: unknown; session?: string; user?: string } = {}) => {
    const raw = Buffer.isBuffer(options.payload);
    const response = await app.inject({
      method, url,
      headers: {
        ...(options.session ? { 'x-kernel-session': options.session } : {}),
        ...(options.user ? { 'x-user': options.user } : {}),
        ...(raw ? { 'content-type': 'application/octet-stream' } : {}),
      },
      ...(options.payload === undefined ? {} : { payload: options.payload as object }),
    });
    return { status: response.statusCode, body: response.json() };
  };

  const setup = async (extra: Record<string, unknown> = {}, user = USER) => {
    const start = opaque.client.startRegistration({ password: CODE });
    const started = await call('POST', '/kernel/setup/start', { user, payload: { registrationRequest: start.registrationRequest } });
    const registered = opaque.client.finishRegistration({
      password: CODE, registrationResponse: started.body.data.registrationResponse, clientRegistrationState: start.clientRegistrationState, identifiers, keyStretching: 'memory-constrained',
    });
    return call('POST', '/kernel/setup/finish', {
      user,
      payload: {
        registrationRecord: registered.registrationRecord,
        wrappedMasterKey: sealedKey('wrapped-mk'),
        categories: KERNEL_CATEGORIES.map((category) => ({ category, wrappedKey: sealedKey(`wrapped-${category}`) })),
        ...extra,
      },
    });
  };
  /** Pose, change ou (`null`) retire le code propre d'un dossier, comme un appareil. */
  const recode = async (session: string, target: string, code: string | null, wrappedKey: string) => {
    if (code === null) return finish(session, { target, mode: 'INHERITED', wrappedKey });
    const start = opaque.client.startRegistration({ password: code });
    const started = await call('POST', '/kernel/code/start', { session, payload: { target, registrationRequest: start.registrationRequest } });
    if (started.status !== 200) return started;
    const { registrationRecord } = opaque.client.finishRegistration({
      password: code, registrationResponse: started.body.data.registrationResponse, clientRegistrationState: start.clientRegistrationState, identifiers, keyStretching: 'memory-constrained',
    });
    return finish(session, { target, mode: 'OWN_CODE', wrappedKey, registrationRecord });
  };
  const finish = (session: string, change: object) => call('POST', '/kernel/code/finish', { session, payload: change });
  const unlock = async (code = CODE, target = 'VAULT', session?: string) => {
    const start = opaque.client.startLogin({ password: code });
    const started = await call('POST', '/kernel/unlock/start', { session, payload: { target, startLoginRequest: start.startLoginRequest } });
    if (started.status !== 200) return started;
    const done = opaque.client.finishLogin({ password: code, loginResponse: started.body.data.loginResponse, clientLoginState: start.clientLoginState, identifiers, keyStretching: 'memory-constrained' });
    if (!done) return call('POST', '/kernel/unlock/abort', { session, payload: { loginId: started.body.data.loginId } });
    return call('POST', '/kernel/unlock/finish', { session, payload: { loginId: started.body.data.loginId, finishLoginRequest: done.finishLoginRequest } });
  };
  const keep = async (session: string, clientItemId: string, category = 'KEPT') => {
    const { status, body } = await call('POST', '/kernel/items', { session, payload: { clientItemId, category, encryptedManifest: 'm', wrappedDek: sealedKey(`dek-${clientItemId}`), cipherSize: 4124, partCount: 1 } });
    if (status !== 200) return { status, id: '' };
    await call('PUT', `/kernel/items/${body.data.id}/parts/0`, { session, payload: Buffer.from('sealed') });
    await call('POST', `/kernel/items/${body.data.id}/commit`, { session });
    return { status, id: body.data.id as string };
  };
  const move = (session: string, from: string, to: string, ids: readonly string[]) =>
    call('POST', '/kernel/items/move', { session, payload: { from, to, items: ids.map((id) => ({ id, wrappedDek: sealedKey(`moved-${id}`) })) } });
  const listed = async (session: string, category: string) => call('GET', `/kernel/items?category=${category}`, { session });
  const status = async () => (await call('GET', '/kernel')).body.data;
  const apart = (session: string, folder: string, wrappedKey = KEY_B) => call('POST', '/kernel/folders', { session, payload: { folder, wrappedKey } });
  const opened = async () => (await setup({ folders: [{ folder: 'KEPT', wrappedKey: KEY_A }] })).body.data.sessionToken as string;
  return { prisma, call, setup, recode, unlock, keep, move, listed, status, apart, opened };
}

const KEPT_STATE = { folder: 'KEPT', ready: true, itemCount: 0 };

describe('un dossier à part', () => {
  it('n’existe pas tant que personne ne le demande, puis se dit à côté de KEPT', async () => {
    const h = await harness();
    const session = await h.opened();
    expect((await h.status()).folders).toEqual([KEPT_STATE]);
    expect((await h.apart(session, 'KEPT_MESSAGE')).body.data).toEqual({ folder: 'KEPT_MESSAGE', wrappedKey: KEY_B, mode: 'INHERITED' });
    const status = await h.status();
    expect(status.folders).toEqual([KEPT_STATE, { folder: 'KEPT_MESSAGE', ready: true, itemCount: 0, mode: 'INHERITED' }]);
    expect(status.categories.map((row: { category: string }) => row.category)).toEqual([...KERNEL_CATEGORIES]);
  });

  it('ne reçoit rien avant d’exister, et sa clé ne s’écrase jamais', async () => {
    const h = await harness();
    const session = await h.opened();
    const { id } = await h.keep(session, 'kept-1');
    expect((await h.keep(session, 'kept-2', 'KEPT_POST')).status).toBe(400);
    expect((await h.move(session, 'KEPT', 'KEPT_POST', [id])).status).toBe(400);
    await h.apart(session, 'KEPT_POST');
    expect((await h.apart(session, 'KEPT_POST', KEY_A)).body.data.wrappedKey).toBe(KEY_B);
  });

  it('aucun code ne se prépare pour un dossier qui n’existe pas encore', async () => {
    const h = await harness();
    const session = await h.opened();
    expect((await h.recode(session, 'KEPT_MESSAGE', 'lune77sable', KEY_A)).status).toBe(400);
  });

  it('KEPT ne prend toujours pas de code propre', async () => {
    const h = await harness();
    const session = await h.opened();
    expect((await h.recode(session, 'KEPT', 'autre42code', KEY_B)).status).toBe(400);
  });
});

describe('ranger à part', () => {
  it('l’élément change de dossier et de clé, et garde le reste', async () => {
    const h = await harness();
    const session = await h.opened();
    const { id } = await h.keep(session, 'kept-1');
    await h.apart(session, 'KEPT_MESSAGE');
    expect((await h.move(session, 'KEPT', 'KEPT_MESSAGE', [id])).body.data).toEqual({ moved: [id], already: [] });
    expect((await h.listed(session, 'KEPT')).body.data).toEqual([]);
    expect((await h.listed(session, 'KEPT_MESSAGE')).body.data).toMatchObject([{ id, clientItemId: 'kept-1', category: 'KEPT_MESSAGE', encryptedManifest: 'm', wrappedDek: sealedKey(`moved-${id}`) }]);
  });

  it('rejoué après une réponse perdue, il se dit déjà fait et ne réécrit pas la clé', async () => {
    const h = await harness();
    const session = await h.opened();
    const { id } = await h.keep(session, 'kept-1');
    await h.apart(session, 'KEPT_MESSAGE');
    await h.move(session, 'KEPT', 'KEPT_MESSAGE', [id]);
    expect((await h.move(session, 'KEPT', 'KEPT_MESSAGE', [id])).body.data).toEqual({ moved: [], already: [id] });
  });

  it('un ajout en cours et un dépôt non converti restent où ils sont', async () => {
    const h = await harness();
    const session = await h.opened();
    await h.apart(session, 'KEPT_MESSAGE');
    const pending = await h.keep(session, 'pending');
    const sealed = await h.keep(session, 'sealed');
    h.prisma.kernelItem.rows.forEach((row) => {
      if (row.id === pending.id) row.state = 'PENDING';
      if (row.id === sealed.id) Object.assign(row, { state: 'DEPOSITED', depositKeyId: 'une-paire' });
    });
    expect((await h.move(session, 'KEPT', 'KEPT_MESSAGE', [pending.id, sealed.id])).body.data).toEqual({ moved: [], already: [] });
  });

  it.each([
    ['un média n’en fait pas partie', { from: 'IMAGE', to: 'KEPT_MESSAGE' }],
    ['ni un dossier vers lui-même', { from: 'KEPT', to: 'KEPT' }],
    ['ni une clé mal formée', { from: 'KEPT', to: 'KEPT_MESSAGE', items: [{ id: 'a'.repeat(24), wrappedDek: 'x' }] }],
    ['ni un identifiant deux fois', { from: 'KEPT', to: 'KEPT_MESSAGE', items: [1, 2].map(() => ({ id: 'a'.repeat(24), wrappedDek: KEY_A })) }],
    ['ni une page trop longue', { from: 'KEPT', to: 'KEPT_MESSAGE', items: Array.from({ length: 51 }, (_, i) => ({ id: i.toString(16).padStart(24, '0'), wrappedDek: KEY_A })) }],
  ])('%s', async (_, payload) => {
    const h = await harness();
    const session = await h.opened();
    await h.apart(session, 'KEPT_MESSAGE');
    const items = [{ id: 'a'.repeat(24), wrappedDek: KEY_A }];
    expect((await h.call('POST', '/kernel/items/move', { session, payload: { items, ...payload } })).status).toBe(400);
  });

  it('sans session, rien ne bouge', async () => {
    const h = await harness();
    await h.opened();
    expect((await h.move('', 'KEPT', 'KEPT_MESSAGE', ['a'.repeat(24)])).status).toBe(403);
  });
});

describe('le code d’un dossier à part', () => {
  const OWN = 'lune77sable';
  const separated = async () => {
    const h = await harness();
    const session = await h.opened();
    const { id } = await h.keep(session, 'kept-1');
    await h.apart(session, 'KEPT_MESSAGE');
    await h.move(session, 'KEPT', 'KEPT_MESSAGE', [id]);
    const posed = await h.recode(session, 'KEPT_MESSAGE', OWN, KEY_A);
    expect(posed.status).toBe(200);
    return { h, id, here: session };
  };

  it('ouvrir le Kernel ne donne ni la clé du dossier, ni ses lignes, ni le droit de les sortir ou d’en ajouter', async () => {
    const { h, id } = await separated();
    const grant = (await h.unlock()).body.data;
    expect(grant.folders).toEqual([{ folder: 'KEPT', wrappedKey: KEY_A }, { folder: 'KEPT_MESSAGE', mode: 'OWN_CODE', wrappedKey: null }]);
    const session = grant.sessionToken as string;
    expect((await h.listed(session, 'KEPT_MESSAGE')).status).toBe(403);
    expect((await h.call('GET', `/kernel/items/${id}`, { session })).status).toBe(403);
    expect((await h.move(session, 'KEPT_MESSAGE', 'KEPT', [id])).status).toBe(403);
    expect((await h.keep(session, 'kept-2', 'KEPT_MESSAGE')).status).toBe(403);
    expect((await h.recode(session, 'KEPT_MESSAGE', null, KEY_B)).status).toBe(403);
    expect((await h.apart(session, 'KEPT_MESSAGE')).body.data.wrappedKey).toBeNull();
  });

  it('un client qui ignore ces dossiers et rejoue son ajout apprend qu’il est gardé, sans la clé', async () => {
    const { h, id } = await separated();
    const session = (await h.unlock()).body.data.sessionToken as string;
    const again = await h.call('POST', '/kernel/items', { session, payload: { clientItemId: 'kept-1', category: 'KEPT', encryptedManifest: 'm', wrappedDek: sealedKey('neuve'), cipherSize: 4124, partCount: 1 } });
    expect(again.body.data).toEqual({ id, state: 'COMMITTED', partCount: 1, wrappedDek: '' });
  });

  it('son code l’ouvre, dans `folders` seulement', async () => {
    const { h, id } = await separated();
    const session = (await h.unlock()).body.data.sessionToken as string;
    expect((await h.unlock('mauvais99code', 'KEPT_MESSAGE', session)).status).toBe(400);
    const grant = (await h.unlock(OWN, 'KEPT_MESSAGE', session)).body.data;
    expect(grant).toMatchObject({ target: 'KEPT_MESSAGE', wrappedMasterKey: null, categories: [], folders: [{ folder: 'KEPT_MESSAGE', mode: 'OWN_CODE', wrappedKey: KEY_A }] });
    expect((await h.listed(session, 'KEPT_MESSAGE')).body.data).toMatchObject([{ id }]);
  });

  it('retiré, le dossier revient au code du Kernel sans rien déplacer', async () => {
    const { h, here } = await separated();
    expect((await h.recode(here, 'KEPT_MESSAGE', null, KEY_B)).status).toBe(200);
    expect((await h.status()).folders[1]).toEqual({ folder: 'KEPT_MESSAGE', ready: true, itemCount: 1, mode: 'INHERITED' });
    expect((await h.unlock()).body.data.folders[1]).toEqual({ folder: 'KEPT_MESSAGE', mode: 'INHERITED', wrappedKey: KEY_B });
  });
});

describe('le code oublié d’un dossier, par les routes (#26902)', () => {
  it('la copie se pose après coup, puis sort de l’ouverture du Kernel qui la demande', async () => {
    const h = await harness();
    const session = await h.opened();
    await h.apart(session, 'KEPT_MESSAGE');
    await h.recode(session, 'KEPT_MESSAGE', 'lune77sable', KEY_A);
    const stateOf = async () => (await h.status()).folders.find(({ folder }: { folder: string }) => folder === 'KEPT_MESSAGE');
    expect(await stateOf()).toMatchObject({ mode: 'OWN_CODE', recoverable: false });
    const kept = await h.call('POST', '/kernel/folders/recovery', { session, payload: { folder: 'KEPT_MESSAGE', wrappedKey: KEY_A, recoveryKey: KEY_B } });
    expect(kept).toMatchObject({ status: 200, body: { data: { folder: 'KEPT_MESSAGE', recoverable: true } } });
    expect(await stateOf()).toMatchObject({ recoverable: true });

    const start = opaque.client.startLogin({ password: CODE });
    const { body } = await h.call('POST', '/kernel/unlock/start', { session, payload: { target: 'VAULT', startLoginRequest: start.startLoginRequest } });
    const { finishLoginRequest } = opaque.client.finishLogin({ password: CODE, loginResponse: body.data.loginResponse, clientLoginState: start.clientLoginState, identifiers, keyStretching: 'memory-constrained' })!;
    const opened = await h.call('POST', '/kernel/unlock/finish', { session, payload: { loginId: body.data.loginId, finishLoginRequest, recover: 'KEPT_MESSAGE' } });
    expect(opened).toMatchObject({ status: 200, body: { data: { sessionToken: session, recovery: { folder: 'KEPT_MESSAGE', recoveryKey: KEY_B } } } });
  });

  it('un code de dossier faux répond ce que les clients livrés lisent : aucun échec, aucune pause, aucun effacement', async () => {
    const h = await harness();
    const session = await h.opened();
    await h.recode(session, 'IMAGE', 'lune77sable', KEY_A);
    const refused = await h.unlock('faux', 'IMAGE', session);
    expect(refused).toMatchObject({ status: 400, body: { code: 'KERNEL_WRONG_CODE', consecutiveFailures: 0, lockedUntil: null, destroyed: false, attemptsBeforeNextConsequence: 3, nextFailureDestroys: false } });
  });
});
