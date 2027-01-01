/**
 * Le dossier KEPT du Kernel (#26055), à travers les ROUTES et le vrai OPAQUE.
 * Prouvé ici : un client livré voit exactement ce qu'il voyait ; une clé de
 * dossier ne s'écrase jamais ; un dépôt validé se relit par son identifiant ;
 * une liste ne charge jamais une page entière de gros manifestes.
 */
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as opaque from '@serenity-kit/opaque';
import { KERNEL_CATEGORIES, KERNEL_KEPT_FOLDERS, KERNEL_LIMITS } from '@meeshy/shared/types/kernel-kept';
import kernelMeRoutes from '../../../routes/me/kernel';
import type { KernelSideEffects } from '../KernelVaultService';
import { serenityKernelOpaqueServer, KERNEL_OPAQUE_SERVER_IDENTIFIER } from '../KernelOpaqueServer';
import type { MediaObjectStore } from '../../storage/objects/MediaObjectStore';
import { fakeKernelPrisma } from './kernel-fake-prisma';
import { sealedKey } from './kernel-sealed-fixtures';

jest.setTimeout(120_000);

const USER = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const OTHER = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const CODE = 'soleil42mer';
const KEY_A = 'A'.repeat(80);
const KEY_B = 'B'.repeat(80);
const MIB = 1024 * 1024;
const PAGE_BUDGET = 2 * MIB;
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

async function harness(schema: { categoryKeyIndex?: boolean } = {}, mayExport?: (userId: string) => Promise<boolean>) {
  const prisma = fakeKernelPrisma(schema);
  const app: FastifyInstance = Fastify({ bodyLimit: 50 * MIB });
  app.decorate('prisma', prisma as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    Object.assign(request, { authContext: { isAuthenticated: true, registeredUser: { id: request.headers['x-user'] ?? USER } } });
  });
  await app.register(kernelMeRoutes, { opaque: serenityKernelOpaqueServer(serverSetup), effects: silent, store: memoryStore(), mayExport });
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
    const finish = opaque.client.finishRegistration({
      password: CODE, registrationResponse: started.body.data.registrationResponse, clientRegistrationState: start.clientRegistrationState, identifiers, keyStretching: 'memory-constrained',
    });
    return call('POST', '/kernel/setup/finish', {
      user,
      payload: {
        registrationRecord: finish.registrationRecord,
        wrappedMasterKey: sealedKey('wrapped-mk'),
        categories: KERNEL_CATEGORIES.map((category) => ({ category, wrappedKey: sealedKey(`wrapped-${category}`) })),
        ...extra,
      },
    });
  };
  /** Un enregistrement OPAQUE valide pour un changement de code. */
  const record = async (target: string) => {
    const start = opaque.client.startRegistration({ password: CODE });
    const registrationResponse = opaque.server.createRegistrationResponse({ serverSetup, userIdentifier: target, registrationRequest: start.registrationRequest }).registrationResponse;
    return opaque.client.finishRegistration({ password: CODE, registrationResponse, clientRegistrationState: start.clientRegistrationState, identifiers, keyStretching: 'memory-constrained' }).registrationRecord;
  };
  const unlock = async () => {
    const start = opaque.client.startLogin({ password: CODE });
    const started = await call('POST', '/kernel/unlock/start', { payload: { startLoginRequest: start.startLoginRequest } });
    const done = opaque.client.finishLogin({
      password: CODE, loginResponse: started.body.data.loginResponse, clientLoginState: start.clientLoginState, identifiers, keyStretching: 'memory-constrained',
    });
    return call('POST', '/kernel/unlock/finish', { payload: { loginId: started.body.data.loginId, finishLoginRequest: done!.finishLoginRequest } });
  };
  const deposit = (session: string, clientItemId: string, more: Record<string, unknown> = {}) =>
    call('POST', '/kernel/items', { session, payload: { clientItemId, category: 'KEPT', encryptedManifest: 'm', wrappedDek: sealedKey(`dek-${clientItemId}`), cipherSize: 4124, partCount: 1, ...more } });
  const keep = async (session: string, clientItemId: string, more: Record<string, unknown> = {}) => {
    const { body } = await deposit(session, clientItemId, more);
    await call('PUT', `/kernel/items/${body.data.id}/parts/0`, { session, payload: Buffer.from('sealed') });
    await call('POST', `/kernel/items/${body.data.id}/commit`, { session });
    return body.data.id as string;
  };
  const opened = async () => {
    const session = (await setup({ folders: [{ folder: 'KEPT', wrappedKey: KEY_A }] })).body.data.sessionToken as string;
    return session;
  };
  return { prisma, call, record, setup, unlock, deposit, keep, opened };
}

describe('un client livré voit le même coffre qu’avant', () => {
  it('l’état et l’ouverture gardent quatre catégories exactement, dossier KEPT rempli', async () => {
    const h = await harness();
    const session = await h.opened();
    await h.keep(session, 'kept-1');

    const status = (await h.call('GET', '/kernel')).body.data;
    expect(status.categories).toEqual(KERNEL_CATEGORIES.map((category) => ({ category, mode: 'INHERITED', itemCount: 0 })));
    const grant = (await h.unlock()).body.data;
    expect(grant.categories).toEqual(KERNEL_CATEGORIES.map((category) => ({ category, mode: 'INHERITED', wrappedKey: sealedKey(`wrapped-${category}`) })));
  });

  it('une création sans `folders` réussit, et le dossier s’annonce non prêt', async () => {
    const h = await harness();
    expect((await h.setup()).status).toBe(200);
    expect((await h.call('GET', '/kernel')).body.data.folders).toEqual([{ folder: 'KEPT', ready: false, itemCount: 0 }]);
    expect((await h.unlock()).body.data.folders).toEqual([]);
  });

  it('la capacité se dit dans les trois états, la même pour tous, sans rien dire des dossiers', async () => {
    const h = await harness();
    const status = async () => (await h.call('GET', '/kernel')).body.data;
    expect(await status()).toEqual({ state: 'NONE', supportedFolders: [...KERNEL_KEPT_FOLDERS], mayExport: false });

    const session = await h.opened();
    await h.keep(session, 'kept-1');
    expect(await status()).toMatchObject({ state: 'ACTIVE', supportedFolders: [...KERNEL_KEPT_FOLDERS], folders: [{ folder: 'KEPT', ready: true, itemCount: 1 }] });

    h.prisma.kernelVault.rows.forEach((row) => { row.state = 'DESTROYED'; });
    const destroyed = await status();
    expect(destroyed.supportedFolders).toEqual([...KERNEL_KEPT_FOLDERS]);
    expect(Object.keys(destroyed).sort()).toEqual(['destroyedAt', 'epoch', 'mayExport', 'reason', 'state', 'supportedFolders']);
  });

  it('le droit d’exporter se dit pour le compte qui demande, et manque quand rien ne le prouve (#26949)', async () => {
    const h = await harness({}, async (userId) => userId === OTHER);
    const served = async (user: string) => (await h.call('GET', '/kernel', { user })).body.data.mayExport;
    expect([await served(USER), await served(OTHER)]).toEqual([false, true]);
    const unproven = await harness();
    expect((await unproven.call('GET', '/kernel')).body.data.mayExport).toBe(false);
  });

  it('une liste d’images d’avant, sans taille stockée, se sert comme avant', async () => {
    const h = await harness();
    const session = await h.opened();
    for (const n of [1, 2, 3]) await h.keep(session, `img-${n}`, { category: 'IMAGE' });
    h.prisma.kernelItem.rows.forEach((row) => { delete row.manifestBytes; });

    const page = (await h.call('GET', '/kernel/items?category=IMAGE&limit=2', { session })).body;

    expect(page.data.map((row: { clientItemId: string }) => row.clientItemId)).toEqual(['img-3', 'img-2']);
    expect(Object.keys(page.data[0]).sort()).toEqual(['category', 'cipherSize', 'clientItemId', 'createdAt', 'encryptedManifest', 'id', 'partCount', 'wrappedDek']);
    expect(page.pagination).toEqual({ limit: 2, hasMore: true, nextCursor: page.data[1].id });
  });

  it('la page de `/kernel/items` tient ses bornes : 50 par défaut, 1 pour zéro, 100 au plus, et `hasMore` à la frontière (#21607)', async () => {
    const h = await harness();
    const session = await h.opened();
    await h.keep(session, 'img-0', { category: 'IMAGE' });
    const [model] = h.prisma.kernelItem.rows;
    const fill = (count: number) => {
      h.prisma.kernelItem.rows.splice(0, h.prisma.kernelItem.rows.length, ...Array.from({ length: count }, (_, n) => ({ ...model, id: (n + 1).toString(16).padStart(24, '0'), clientItemId: `img-${n + 1}` })));
    };
    const page = async (query = '') => {
      const { data, pagination } = (await h.call('GET', `/kernel/items?category=IMAGE${query}`, { session })).body;
      return { served: data.length, last: data[data.length - 1]?.id, ...pagination };
    };

    fill(101);
    expect(await page()).toMatchObject({ served: 50, limit: 50, hasMore: true });
    expect(await page('&limit=0')).toMatchObject({ served: 1, limit: 1, hasMore: true });
    const full = await page('&limit=999999');
    expect(full).toMatchObject({ served: 100, limit: 100, hasMore: true, nextCursor: full.last });

    fill(50);
    expect(await page()).toMatchObject({ served: 50, hasMore: false, nextCursor: null });
  });
});

describe('la clé du dossier KEPT', () => {
  it('se dépose à la création du coffre et ressort à l’ouverture', async () => {
    const h = await harness();
    await h.opened();
    expect((await h.call('GET', '/kernel')).body.data.folders).toEqual([{ folder: 'KEPT', ready: true, itemCount: 0 }]);
    expect((await h.unlock()).body.data.folders).toEqual([{ folder: 'KEPT', wrappedKey: KEY_A }]);
  });

  it('se crée plus tard sur un coffre ancien, et ne s’écrase jamais', async () => {
    const h = await harness();
    const session = (await h.setup()).body.data.sessionToken as string;
    const create = (wrappedKey: string) => h.call('POST', '/kernel/folders', { session, payload: { folder: 'KEPT', wrappedKey } });

    expect((await create(KEY_A)).body.data).toEqual({ folder: 'KEPT', wrappedKey: KEY_A });
    expect((await create(KEY_B)).body.data).toEqual({ folder: 'KEPT', wrappedKey: KEY_A });
    expect((await h.unlock()).body.data.folders).toEqual([{ folder: 'KEPT', wrappedKey: KEY_A }]);
  });

  it('deux appareils la créent ensemble : les deux repartent avec la même', async () => {
    const h = await harness();
    const session = (await h.setup()).body.data.sessionToken as string;

    const answers = await Promise.all([KEY_A, KEY_B].map((wrappedKey) => h.call('POST', '/kernel/folders', { session, payload: { folder: 'KEPT', wrappedKey } })));

    expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
    expect(answers[0]!.body.data).toEqual(answers[1]!.body.data);
    expect(h.prisma.kernelCategoryKey.rows.filter((row) => row.category === 'KEPT')).toHaveLength(1);
  });

  it('sans l’index d’unicité, jamais posé en production, une seule clé existe encore et ne change plus', async () => {
    const h = await harness({ categoryKeyIndex: false });
    const session = (await h.setup()).body.data.sessionToken as string;
    const create = h.prisma.kernelCategoryKey.create;
    h.prisma.kernelCategoryKey.create = async (args: unknown) => { await new Promise((resolve) => setImmediate(resolve)); return create(args); };

    const answers = await Promise.all([KEY_A, KEY_B].map((wrappedKey) => h.call('POST', '/kernel/folders', { session, payload: { folder: 'KEPT', wrappedKey } })));

    const rows = h.prisma.kernelCategoryKey.rows.filter((row) => row.category === 'KEPT');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toMatch(/^[0-9a-f]{24}$/);
    expect(answers.map((answer) => [answer.status, answer.body.data.wrappedKey])).toEqual([[200, rows[0]!.wrappedKey], [200, rows[0]!.wrappedKey]]);
    expect((await h.unlock()).body.data.folders).toEqual([{ folder: 'KEPT', wrappedKey: rows[0]!.wrappedKey }]);
  });

  it('exige le coffre ouvert, le dossier KEPT et une clé scellée bien formée', async () => {
    const h = await harness();
    const session = (await h.setup()).body.data.sessionToken as string;
    const refused = [
      await h.call('POST', '/kernel/folders', { payload: { folder: 'KEPT', wrappedKey: KEY_A } }),
      await h.call('POST', '/kernel/folders', { session, payload: { folder: 'IMAGE', wrappedKey: KEY_A } }),
      await h.call('POST', '/kernel/folders', { session, payload: { folder: 'KEPT', wrappedKey: '' } }),
      await h.call('POST', '/kernel/folders', { session, payload: { folder: 'KEPT', wrappedKey: 'A'.repeat(79) } }),
    ];
    expect(refused.map((answer) => [answer.status, answer.body.code])).toEqual([
      [403, 'KERNEL_SESSION_REQUIRED'], [400, 'KERNEL_INVALID_INPUT'], [400, 'KERNEL_INVALID_INPUT'], [400, 'KERNEL_INVALID_INPUT'],
    ]);
    expect(h.prisma.kernelCategoryKey.rows.some((row) => row.category === 'KEPT')).toBe(false);
  });

  it('une clé mal formée à la création refuse tout, avant la moindre écriture', async () => {
    const h = await harness();
    expect((await h.setup({ folders: [{ folder: 'KEPT', wrappedKey: 'court' }] })).status).toBe(400);
    expect((await h.call('GET', '/kernel')).body.data.ready).toBe(false);
  });

  it('une clé restée d’une époque détruite n’est ni servie ni gardée', async () => {
    const h = await harness();
    const session = (await h.setup()).body.data.sessionToken as string;
    const vaultId = h.prisma.kernelVault.rows[0]!.id;
    await h.prisma.kernelCategoryKey.create({ data: { vaultId, category: 'KEPT', wrappedKey: KEY_B, epoch: 0 } });

    expect((await h.call('GET', '/kernel')).body.data.folders[0].ready).toBe(false);
    expect((await h.unlock()).body.data.folders).toEqual([]);
    expect((await h.call('POST', '/kernel/folders', { session, payload: { folder: 'KEPT', wrappedKey: KEY_A } })).body.data.wrappedKey).toBe(KEY_A);
  });

  it('KEPT n’a pas de code propre', async () => {
    const h = await harness();
    const session = await h.opened();
    expect((await h.call('POST', '/kernel/unlock/start', { session, payload: { target: 'KEPT', startLoginRequest: 'x' } })).status).toBe(400);
    expect((await h.call('POST', '/kernel/code/start', { session, payload: { target: 'KEPT', registrationRequest: 'x' } })).status).toBe(400);
  });
});

describe('déposer un élément gardé', () => {
  it('se refuse tant que le dossier n’a pas de clé', async () => {
    const h = await harness();
    const session = (await h.setup()).body.data.sessionToken as string;
    const refused = await h.deposit(session, 'kept-1');
    expect([refused.status, refused.body.code]).toEqual([400, 'KERNEL_INVALID_INPUT']);
    expect(h.prisma.kernelItem.rows).toHaveLength(0);
  });

  it('un nouvel essai retrouve l’élément ET la clé qui l’a scellé', async () => {
    const h = await harness();
    const session = await h.opened();
    const first = (await h.deposit(session, 'kept-1')).body.data;
    const again = (await h.deposit(session, 'kept-1', { wrappedDek: sealedKey('autre') })).body.data;
    expect(again).toEqual({ id: first.id, state: 'PENDING', partCount: 1, wrappedDek: sealedKey('dek-kept-1') });
  });

  it('deux envois simultanés du même élément n’en font qu’un', async () => {
    const h = await harness();
    const session = await h.opened();
    const answers = await Promise.all([h.deposit(session, 'kept-1'), h.deposit(session, 'kept-1')]);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
    expect(answers[0]!.body.data.id).toBe(answers[1]!.body.data.id);
  });

  it('un identifiant déjà pris dans un autre dossier est refusé, sans rien livrer', async () => {
    const h = await harness();
    const session = await h.opened();
    await h.deposit(session, 'meme', { category: 'IMAGE', wrappedDek: sealedKey('dek-secret') });
    const refused = await h.deposit(session, 'meme');
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).not.toContain(sealedKey('dek-secret'));
  });

  it('un dépôt interrompu avant son adresse la retrouve : ses parts ne tombent jamais à la racine', async () => {
    const h = await harness();
    const session = await h.opened();
    const { id } = (await h.deposit(session, 'kept-1')).body.data;
    const row = h.prisma.kernelItem.rows[0]!;
    row.storageKey = '';
    await h.deposit(session, 'kept-1');
    expect(row.storageKey).toBe(`kernel/${row.vaultId}/${id}`);
  });

  it('borne le manifeste scellé, en octets', async () => {
    const h = await harness();
    const session = await h.opened();
    const statusFor = async (id: string, encryptedManifest: string) => (await h.deposit(session, id, { encryptedManifest })).status;
    expect(await statusFor('juste', 'x'.repeat(KERNEL_LIMITS.maxSealedManifestBytes))).toBe(200);
    expect(await statusFor('trop', 'x'.repeat(KERNEL_LIMITS.maxSealedManifestBytes + 1))).toBe(400);
    expect(await statusFor('octets', 'é'.repeat(KERNEL_LIMITS.maxSealedManifestBytes / 2 + 1))).toBe(400);
  });
});

describe('tout ce que le serveur stocke a une borne', () => {
  const vectors = JSON.parse(readFileSync(join(__dirname, '../../../../../../packages/shared/fixtures/kernel-crypto.vectors.json'), 'utf8'));
  const UUID_LIVRE = '3F2504E0-4F89-41D3-9A0C-0305E82C3301';
  const reasonOf = (answer: { status: number; body: { code?: string; reason?: string } }) => [answer.status, answer.body.code, answer.body.reason];

  it.each(['IMAGE', 'VIDEO', 'DOCUMENT', 'AUDIO', 'KEPT'])('%s accepte la clé et l’identifiant que scellent les clients livrés', async (category) => {
    const h = await harness();
    const session = await h.opened();
    for (const clientItemId of [UUID_LIVRE, UUID_LIVRE.toLowerCase(), vectors.wrappedItemKey.clientItemId, Buffer.alloc(32, 255).toString('base64url'), 'a'.repeat(128)]) {
      expect((await h.deposit(session, clientItemId, { category, wrappedDek: vectors.wrappedItemKey.sealed })).status).toBe(200);
    }
  });

  it.each(['IMAGE', 'KEPT'])('%s refuse une clé d’élément qui n’est pas une clé scellée, sans rien écrire', async (category) => {
    const h = await harness();
    const session = await h.opened();
    for (const wrappedDek of ['', 'A'.repeat(79), 'A'.repeat(81), 'A'.repeat(3 * MIB), `${'A'.repeat(79)}=`, `${'A'.repeat(79)}\n`, `${KEY_A}\n`]) {
      expect(reasonOf(await h.deposit(session, 'kept-1', { category, wrappedDek }))).toEqual([400, 'KERNEL_INVALID_INPUT', 'wrappedDek']);
    }
    expect(h.prisma.kernelItem.rows).toHaveLength(0);
  });

  it.each(['IMAGE', 'KEPT'])('%s refuse un identifiant vide, trop long ou hors alphabet', async (category) => {
    const h = await harness();
    const session = await h.opened();
    for (const clientItemId of ['', 'a'.repeat(129), 'a'.repeat(3 * MIB), 'a:v1', 'même', 'a b', 'a\n']) {
      expect(reasonOf(await h.deposit(session, clientItemId, { category, wrappedDek: KEY_A }))).toEqual([400, 'KERNEL_INVALID_INPUT', 'clientItemId']);
    }
    expect(h.prisma.kernelItem.rows).toHaveLength(0);
  });

  it('la création accepte les clés des vecteurs partagés et refuse les autres, avant la moindre écriture', async () => {
    const h = await harness();
    const categories = (wrappedKey: string) => KERNEL_CATEGORIES.map((category) => ({ category, wrappedKey: category === 'AUDIO' ? wrappedKey : KEY_A }));
    const trop = 'A'.repeat(3 * MIB);
    expect(reasonOf(await h.setup({ categories: categories(trop) }))).toEqual([400, 'KERNEL_INVALID_INPUT', 'categories']);
    expect(reasonOf(await h.setup({ wrappedMasterKey: trop }))).toEqual([400, 'KERNEL_INVALID_INPUT', 'wrappedMasterKey']);
    expect(reasonOf(await h.setup({ registrationRecord: trop }))).toEqual([400, 'KERNEL_INVALID_INPUT', 'registrationRecord']);
    expect((await h.call('GET', '/kernel')).body.data.ready).toBe(false);
    expect(h.prisma.kernelCategoryKey.rows).toHaveLength(0);
    expect((await h.setup({ categories: categories(vectors.wrappedCategoryKey.sealed), wrappedMasterKey: vectors.wrappedMasterKey.sealed })).status).toBe(200);
  });

  it.each(['VAULT', 'IMAGE'])('un changement de code de %s refuse ce qui n’est pas une clé scellée, et garde l’ancienne', async (target) => {
    const h = await harness();
    const session = await h.opened();
    const change = (more: Record<string, unknown>) => h.call('POST', '/kernel/code/finish', { session, payload: { target, mode: 'OWN_CODE', registrationRecord, wrappedKey: KEY_B, ...more } });
    const registrationRecord = await h.record(target);
    const before = JSON.stringify([h.prisma.kernelVault.rows, h.prisma.kernelCategoryKey.rows]);
    expect(reasonOf(await change({ wrappedKey: 'A'.repeat(3 * MIB) }))).toEqual([400, 'KERNEL_INVALID_INPUT', 'wrappedKey']);
    expect(reasonOf(await change({ registrationRecord: 'A'.repeat(3 * MIB) }))).toEqual([400, 'KERNEL_INVALID_INPUT', 'registrationRecord']);
    expect(JSON.stringify([h.prisma.kernelVault.rows, h.prisma.kernelCategoryKey.rows])).toBe(before);
    expect((await change({})).status).toBe(200);
  });

  it('les quatre messages OPAQUE ont une longueur fixe : 43, 256, 128 et 86 caractères', () => {
    for (const password of ['', '4', '483920', 'é'.repeat(2_000)]) {
      const registration = opaque.client.startRegistration({ password });
      const registrationResponse = opaque.server.createRegistrationResponse({ serverSetup, userIdentifier: 'x', registrationRequest: registration.registrationRequest }).registrationResponse;
      const { registrationRecord } = opaque.client.finishRegistration({ password, registrationResponse, clientRegistrationState: registration.clientRegistrationState, identifiers, keyStretching: 'memory-constrained' });
      const login = opaque.client.startLogin({ password });
      const { loginResponse } = opaque.server.startLogin({ serverSetup, userIdentifier: 'x', registrationRecord, startLoginRequest: login.startLoginRequest, identifiers });
      const done = opaque.client.finishLogin({ password, loginResponse, clientLoginState: login.clientLoginState, identifiers, keyStretching: 'memory-constrained' })!;
      const messages = [registration.registrationRequest, registrationRecord, login.startLoginRequest, done.finishLoginRequest];
      expect(messages.map((message) => message.length)).toEqual([43, 256, 128, 86]);
      messages.forEach((message) => expect(message).toMatch(/^[A-Za-z0-9_-]+$/));
    }
  });

  it.each(['setup', 'code'])('%s/start répond 400, jamais 500, à une requête OPAQUE mal formée', async (step) => {
    const h = await harness();
    const session = await h.opened();
    for (const registrationRequest of ['', 'A'.repeat(42), 'A'.repeat(43), 'A'.repeat(3 * MIB), `${'A'.repeat(42)}é`]) {
      const answer = await h.call('POST', `/kernel/${step}/start`, step === 'setup' ? { user: OTHER, payload: { registrationRequest } } : { session, payload: { registrationRequest } });
      expect(reasonOf(answer)).toEqual([400, 'KERNEL_INVALID_INPUT', 'registrationRequest']);
    }
  });

  it('un message d’ouverture d’une autre taille se refuse sans réserver d’essai ni en compter un', async () => {
    const h = await harness();
    await h.opened();
    for (const startLoginRequest of ['', 'A'.repeat(127), 'A'.repeat(3 * MIB)]) {
      expect(reasonOf(await h.call('POST', '/kernel/unlock/start', { payload: { startLoginRequest } }))).toEqual([400, 'KERNEL_INVALID_INPUT', 'startLoginRequest']);
    }
    for (const finishLoginRequest of ['', 'A'.repeat(85), 'A'.repeat(3 * MIB)]) {
      expect(reasonOf(await h.call('POST', '/kernel/unlock/finish', { payload: { loginId: 'x', finishLoginRequest } }))).toEqual([400, 'KERNEL_INVALID_INPUT', 'finishLoginRequest']);
    }
    expect((await h.call('GET', '/kernel')).body.data.consecutiveFailures).toBe(0);
    expect((await h.unlock()).status).toBe(200);
  });

  it('un message de la bonne taille mais invalide ne vérifie aucun code : il ne compte pas, et la place est rendue (#26124)', async () => {
    const h = await harness();
    await h.opened();
    expect((await h.call('POST', '/kernel/unlock/start', { payload: { startLoginRequest: 'A'.repeat(128) } })).status).toBe(400);
    expect((await h.call('GET', '/kernel')).body.data).toMatchObject({ consecutiveFailures: 0, attemptInProgress: false, unlockRetryAt: null });
    expect((await h.unlock()).status).toBe(200);
  });

  it.each([['court', 'invalide'], ['de la bonne taille', 'A'.repeat(256)]])('un enregistrement illisible, %s, est refusé au dépôt : il aurait détruit le coffre au fil des essais', async (_label, registrationRecord) => {
    const h = await harness();
    const session = await h.opened();
    for (const target of ['VAULT', 'IMAGE']) {
      const refused = await h.call('POST', '/kernel/code/finish', { session, payload: { target, mode: 'OWN_CODE', registrationRecord, wrappedKey: KEY_B } });
      expect(reasonOf(refused)).toEqual([400, 'KERNEL_INVALID_INPUT', 'registrationRecord']);
    }
    expect((await h.unlock()).status).toBe(200);
    expect(reasonOf(await h.setup({ registrationRecord }, OTHER))).toEqual([400, 'KERNEL_INVALID_INPUT', 'registrationRecord']);
  });

  it('la taille annoncée et le nombre de parts vont ensemble, comme les calculent les clients livrés', async () => {
    const h = await harness();
    const session = await h.opened();
    const sizes = (plain: number) => {
      const segments = Math.max(1, Math.ceil(plain / MIB));
      return { cipherSize: plain + segments * 28, partCount: Math.ceil(segments / 7) };
    };
    for (const plain of [0, 1, MIB, MIB + 1, 7 * MIB, 7 * MIB + 1, 14 * MIB, 14 * MIB + 1, 511 * 7 * MIB + 1, 512 * 7 * MIB]) {
      expect((await h.deposit(session, `plain-${plain}`, sizes(plain))).status).toBe(200);
    }
    for (const more of [{ cipherSize: 1, partCount: 512 }, { cipherSize: 7 * MIB + 197, partCount: 1 }, { cipherSize: 0, partCount: 1 }, { cipherSize: null, partCount: 1 }, { cipherSize: 29.5, partCount: 1 }]) {
      expect(reasonOf(await h.deposit(session, 'faux', more))[2]).toBe('cipherSize');
    }
  });

  it('un manifeste qui n’est pas du base64url se refuse', async () => {
    const h = await harness();
    const session = await h.opened();
    for (const encryptedManifest of ['', 'é', '{"name":"clair"}', 'AA==']) expect(reasonOf(await h.deposit(session, 'k', { encryptedManifest }))[2]).toBe('manifest');
  });

  it('dans KEPT, une ligne sans poids compte au plafond : elle ne fait jamais déborder une page', async () => {
    const h = await harness();
    const session = await h.opened();
    for (const n of [1, 2, 3]) await h.keep(session, `kept-${n}`, { encryptedManifest: 'x'.repeat(MIB) });
    h.prisma.kernelItem.rows.forEach((row) => { delete row.manifestBytes; });
    const page = (await h.call('GET', '/kernel/items?category=KEPT&limit=100', { session })).body;
    expect(page.data).toHaveLength(1);
    expect(page.pagination.nextCursor).toBe(page.data[0].id);
  });
});

describe('relire un élément gardé', () => {
  it('par son identifiant, dans la forme de la liste', async () => {
    const h = await harness();
    const session = await h.opened();
    const id = await h.keep(session, 'kept-1');
    const one = await h.call('GET', `/kernel/items/${id}`, { session });
    const page = await h.call('GET', '/kernel/items?category=KEPT', { session });
    expect(one.status).toBe(200);
    expect(one.body.data).toEqual(page.body.data[0]);
    expect(one.body.data.wrappedDek).toBe(sealedKey('dek-kept-1'));
    expect((await h.call('GET', '/kernel')).body.data.folders).toEqual([{ folder: 'KEPT', ready: true, itemCount: 1 }]);
  });

  it('un dépôt non validé, inconnu, mal nommé, ou d’un autre compte se refuse pareil', async () => {
    const h = await harness();
    const session = await h.opened();
    const pending = (await h.deposit(session, 'kept-1')).body.data.id as string;
    const committed = await h.keep(session, 'kept-2');
    const stranger = (await h.setup({}, OTHER)).body.data.sessionToken as string;
    const answers = [
      await h.call('GET', `/kernel/items/${pending}`, { session }),
      await h.call('GET', '/kernel/items/cccccccccccccccccccccccc', { session }),
      await h.call('GET', '/kernel/items/pas-un-id', { session }),
      await h.call('GET', `/kernel/items/${committed}`, { session: stranger, user: OTHER }),
    ];
    answers.forEach((answer) => expect([answer.status, answer.body]).toEqual([400, answers[0]!.body]));
    expect((await h.call('GET', `/kernel/items/${committed}`)).body.code).toBe('KERNEL_SESSION_REQUIRED');
  });

  it('un élément d’une catégorie à code propre fermée ne sort pas par son identifiant', async () => {
    const h = await harness();
    const session = await h.opened();
    const id = await h.keep(session, 'img-1', { category: 'IMAGE' });
    h.prisma.kernelCategoryKey.rows.find((row) => row.category === 'IMAGE')!.mode = 'OWN_CODE';
    expect((await h.call('GET', `/kernel/items/${id}`, { session })).body.code).toBe('KERNEL_SESSION_REQUIRED');
  });

  it('une liste de gros manifestes se coupe, n’en charge jamais plus que son budget, et n’en saute aucun', async () => {
    const h = await harness();
    const session = await h.opened();
    for (const n of [1, 2, 3, 4, 5]) await h.keep(session, `gros-${n}`, { encryptedManifest: 'x'.repeat(MIB) });
    await h.keep(session, 'enorme', { encryptedManifest: 'x'.repeat(KERNEL_LIMITS.maxSealedManifestBytes) });
    const read = jest.spyOn(h.prisma.kernelItem, 'findMany');

    const seen: string[][] = [];
    let cursor: string | null = null;
    do {
      const page = (await h.call('GET', `/kernel/items?category=KEPT&limit=100${cursor ? `&cursor=${cursor}` : ''}`, { session })).body;
      seen.push(page.data.map((row: { clientItemId: string }) => row.clientItemId));
      expect(page.pagination.hasMore).toBe(page.pagination.nextCursor !== null);
      cursor = page.pagination.nextCursor;
    } while (cursor);

    expect(seen).toEqual([['enorme'], ['gros-5', 'gros-4'], ['gros-3', 'gros-2'], ['gros-1']]);
    for (const result of read.mock.results) {
      const rows = (await result.value) as Array<{ encryptedManifest?: string }>;
      expect(rows.reduce((sum, row) => sum + (row.encryptedManifest?.length ?? 0), 0)).toBeLessThanOrEqual(PAGE_BUDGET);
    }
  });
});

describe('changer de code, détruire', () => {
  it('un ancien client qui change le code du coffre laisse la clé du dossier intacte', async () => {
    const h = await harness();
    const session = await h.opened();
    const changed = await h.call('POST', '/kernel/code/finish', { session, payload: { target: 'VAULT', registrationRecord: await h.record('VAULT'), wrappedKey: sealedKey('mk-2') } });
    expect(changed.status).toBe(200);
    expect(h.prisma.kernelCategoryKey.rows.find((row) => row.category === 'KEPT')!.wrappedKey).toBe(KEY_A);
  });
});
