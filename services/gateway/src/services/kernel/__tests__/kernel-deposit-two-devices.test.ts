/**
 * Deux appareils du même compte (#25158) : A crée le coffre avec son code, B
 * ajoute sans code, A relit. VRAI OPAQUE, VRAIE libsignal (HPKE), vraies routes.
 * Le marqueur en clair ne doit sortir nulle part : ni base, ni stockage, ni
 * Redis, ni journal, ni notification.
 *
 * @jest-environment node
 */
import { execFileSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';
import * as opaque from '@serenity-kit/opaque';
import {
  KERNEL_DEPOSIT_INFO,
  kernelConvertedWrapAad,
  kernelDepositSealAad,
  kernelDepositSecretKeyAad,
  type KernelDepositGrant,
  type KernelDepositPair,
} from '@meeshy/shared/types/kernel-deposit';
import { KERNEL_CATEGORIES, KERNEL_FOLDERS, type KernelFolder } from '@meeshy/shared/types/kernel-kept';
import { KERNEL_OPAQUE_SERVER_IDENTIFIER, serenityKernelOpaqueServer } from '../KernelOpaqueServer';
import { WAITING_DEPOSITS_TEXT } from '../kernel-deposit-notice';
import { ME, OTHER, caller, kernelApp, keyIdOf, memoryStore } from './kernel-deposit-world';
import { fakeKernelPrisma } from './kernel-fake-prisma';

jest.setTimeout(120_000);

const CODE = 'code-de-A-483920';
const MARKER = 'MARQUEUR-EN-CLAIR-7Q2';
const identifiers = { server: KERNEL_OPAQUE_SERVER_IDENTIFIER };
const stretching = { identifiers, keyStretching: 'memory-constrained' } as const;

const HPKE = path.join(__dirname, 'kernel-hpke-device.mjs');
const hpke = (operation: 'generate' | 'seal' | 'open', input: Record<string, string> = {}): Record<string, string> =>
  JSON.parse(execFileSync(process.execPath, [HPKE], { input: JSON.stringify({ operation, info: KERNEL_DEPOSIT_INFO, ...input }), encoding: 'utf8' }));

const seal = (key: Buffer, plain: Buffer | string, aad: string): string => {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(aad));
  return Buffer.concat([nonce, cipher.update(plain), cipher.final(), cipher.getAuthTag()]).toString('base64url');
};
const open = (key: Buffer, sealed: string, aad: string): Buffer => {
  const bytes = Buffer.from(sealed, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]);
};
const wrapKeyOf = (exportKey: string) => Buffer.from(hkdfSync('sha256', Buffer.from(exportKey, 'base64url'), '', 'essai', 32));

type Grant = {
  sessionToken: string; epoch: number; deposit: KernelDepositGrant; wrappedMasterKey?: string;
  categories?: Array<{ category: KernelFolder; wrappedKey: string | null }>; folders?: Array<{ folder: KernelFolder; wrappedKey: string }>;
};
type Pin = KernelDepositPair & { readonly vaultId: string; readonly epoch: number };

let serverSetup: string;
beforeAll(async () => {
  await opaque.ready;
  serverSetup = opaque.server.createSetup();
});

async function server() {
  const prisma = fakeKernelPrisma();
  const store = memoryStore();
  const trace: string[] = [];
  const record = (label: string, value: unknown) => trace.push(`${label} ${JSON.stringify(value)}`);
  for (const [name, model] of Object.entries(prisma)) {
    if (typeof model !== 'object') continue;
    for (const [method, run] of Object.entries(model)) {
      if (typeof run === 'function') Object.assign(model, { [method]: (args: unknown) => { record(`${name}.${method}`, args); return (run as (a: unknown) => unknown)(args); } });
    }
  }
  const counts = new Map<string, number>();
  const redis = {
    async set(...args: unknown[]) { record('redis.set', args); return 'OK'; },
    async del(...args: unknown[]) { record('redis.del', args); return 1; },
    pipeline() {
      let answer: Array<[null, number]> = [];
      const chain = new Proxy({} as Record<string, unknown>, {
        get: (_target, method: string) => (...args: unknown[]) => {
          record(`redis.${method}`, args);
          if (method === 'exec') return Promise.resolve(answer);
          const key = String(args[0]);
          if (method.startsWith('incr')) counts.set(key, (counts.get(key) ?? 0) + 1);
          answer = [...answer, [null, method.startsWith('incr') ? counts.get(key)! : 1000]];
          return chain;
        },
      });
      return chain;
    },
  };
  const notifications: Array<Record<string, unknown>> = [];
  const notificationService = { async createSystemNotification(params: Record<string, unknown>) { notifications.push(params); return { id: 'n' }; } };
  Object.assign(prisma, { user: { findUnique: async () => ({ systemLanguage: 'es' }) } });
  const { app, states } = await kernelApp({ prisma, store, redis, notificationService, opaque: serenityKernelOpaqueServer(serverSetup) });
  return { prisma, store, trace, notifications, states, call: caller(app) };
}

/** Un appareil : ses clés ouvertes en mémoire, et l'épingle qu'il garde une fois verrouillé. */
function device({ call }: Awaited<ReturnType<typeof server>>, user = ME) {
  let session: string | null = null;
  let master: Buffer | null = null;
  const folderKeys = new Map<KernelFolder, Buffer>();
  const pins = new Map<KernelFolder, Pin>();
  const send = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown, deposits = true) => call(method, url, { user, session, deposits, body });

  const folderAad = (folder: KernelFolder) => `ck:${folder}:v1`;
  const accept = (grant: Grant) => {
    session = grant.sessionToken;
    expect(grant.deposit).toMatchObject({ epoch: grant.epoch, vaultId: expect.stringMatching(/^[a-f0-9]{24}$/) });
    for (const pair of grant.deposit.keys) pins.set(pair.folder, { ...pair, vaultId: grant.deposit.vaultId, epoch: grant.deposit.epoch });
    return grant;
  };

  /** La paire proposée ; celle que le serveur rend fait foi. */
  const provision = async (folder: KernelFolder, { vaultId, epoch }: { vaultId: string; epoch: number }) => {
    const { secret, publicKey } = hpke('generate');
    const keyId = keyIdOf(publicKey);
    const sealedPrivateKey = seal(folderKeys.get(folder)!, Buffer.from(secret, 'base64url'), kernelDepositSecretKeyAad({ vaultId, epoch, folder, keyId }));
    const reply = await send('POST', '/kernel/deposit-keys', { folder, publicKey, sealedPrivateKey });
    if (reply.status !== 200) throw new Error(`provision: ${reply.status} ${reply.code}`);
    const { data } = reply;
    pins.set(folder, { folder, keyId: data.keyId, publicKey: data.publicKey, sealedPrivateKey: data.sealedPrivateKey, vaultId, epoch });
    return data as KernelDepositPair & { created: boolean };
  };

  const create = async (code: string) => {
    const start = opaque.client.startRegistration({ password: code });
    const { registrationResponse } = (await send('POST', '/kernel/setup/start', { registrationRequest: start.registrationRequest })).data;
    const done = opaque.client.finishRegistration({ password: code, registrationResponse, clientRegistrationState: start.clientRegistrationState, ...stretching });
    master = randomBytes(32);
    for (const folder of KERNEL_FOLDERS) folderKeys.set(folder, randomBytes(32));
    const wrapped = (folder: KernelFolder) => seal(master!, folderKeys.get(folder)!, folderAad(folder));
    const { data } = await send('POST', '/kernel/setup/finish', {
      registrationRecord: done.registrationRecord,
      wrappedMasterKey: seal(wrapKeyOf(done.exportKey), master, 'mk:v1'),
      categories: KERNEL_CATEGORIES.map((category) => ({ category, wrappedKey: wrapped(category) })),
      folders: [{ folder: 'KEPT', wrappedKey: wrapped('KEPT') }],
    });
    return accept(data);
  };

  /** `null` : le code est faux. */
  const login = async (code: string, target: 'VAULT' | KernelFolder, deposits: boolean) => {
    const start = opaque.client.startLogin({ password: code });
    const { loginId, loginResponse } = (await send('POST', '/kernel/unlock/start', { target, startLoginRequest: start.startLoginRequest })).data;
    const done = opaque.client.finishLogin({ password: code, loginResponse, clientLoginState: start.clientLoginState, ...stretching });
    if (!done) { await send('POST', '/kernel/unlock/abort', { loginId }); return null; }
    const { data } = await send('POST', '/kernel/unlock/finish', { loginId, finishLoginRequest: done.finishLoginRequest }, deposits);
    return { grant: accept(data), wrapKey: wrapKeyOf(done.exportKey) };
  };

  const unlock = async (code: string, deposits = true) => {
    const opened = await login(code, 'VAULT', deposits);
    if (!opened) return null;
    const { grant, wrapKey } = opened;
    master = open(wrapKey, grant.wrappedMasterKey!, 'mk:v1');
    for (const { category, wrappedKey } of grant.categories!) if (wrappedKey) folderKeys.set(category, open(master, wrappedKey, folderAad(category)));
    for (const { folder, wrappedKey } of grant.folders!) folderKeys.set(folder, open(master, wrappedKey, folderAad(folder)));
    return grant;
  };

  /** Le code propre d'un dossier : sa clé ne s'ouvre plus qu'avec lui. */
  const giveOwnCode = async (folder: KernelFolder, code: string) => {
    const start = opaque.client.startRegistration({ password: code });
    const { registrationResponse } = (await send('POST', '/kernel/code/start', { target: folder, registrationRequest: start.registrationRequest })).data;
    const done = opaque.client.finishRegistration({ password: code, registrationResponse, clientRegistrationState: start.clientRegistrationState, ...stretching });
    await send('POST', '/kernel/code/finish', { target: folder, mode: 'OWN_CODE', registrationRecord: done.registrationRecord, wrappedKey: seal(wrapKeyOf(done.exportKey), folderKeys.get(folder)!, folderAad(folder)) });
  };

  const lock = async () => {
    await send('POST', '/kernel/lock');
    session = null;
    master = null;
    folderKeys.clear();
  };

  const dekOf = (row: Record<string, string>): Buffer => {
    const folder = row.category as KernelFolder;
    const folderKey = folderKeys.get(folder)!;
    if (row.wrappedDek) return open(folderKey, row.wrappedDek, kernelConvertedWrapAad(row.clientItemId));
    const { vaultId, epoch, keyId, sealedPrivateKey } = pins.get(folder)!;
    const secret = open(folderKey, sealedPrivateKey, kernelDepositSecretKeyAad({ vaultId, epoch, folder, keyId }));
    const aad = kernelDepositSealAad({ vaultId, epoch, folder, keyId, clientItemId: row.clientItemId });
    return Buffer.from(hpke('open', { secret: secret.toString('base64url'), sealed: row.depositSeal, aad }).plain, 'base64url');
  };

  return {
    create, provision, unlock, lock, login, giveOwnCode, send,
    isOpen: () => session !== null || folderKeys.size > 0,
    pinned: (folder: KernelFolder) => pins.get(folder)!,
    /** Sans session et sans une seule clé ouverte : l'épingle suffit. */
    depositWithoutCode: async (folder: KernelFolder, content: string) => {
      const pin = pins.get(folder)!;
      const clientItemId = randomUUID();
      const dek = randomBytes(32);
      const aad = kernelDepositSealAad({ vaultId: pin.vaultId, epoch: pin.epoch, folder, keyId: pin.keyId, clientItemId });
      const { sealed: depositSeal } = hpke('seal', { publicKey: pin.publicKey, plain: dek.toString('base64url'), aad });
      const part = Buffer.from(seal(dek, content, 'part'), 'base64url');
      const { data } = await call('POST', '/kernel/deposits', { user, body: {
        clientItemId, folder, epoch: pin.epoch, keyId: pin.keyId, depositSeal, encryptedManifest: seal(dek, JSON.stringify({ name: content }), 'manifest'), cipherSize: part.length, partCount: 1,
      } });
      await call('PUT', `/kernel/deposits/${data.id}/parts/0`, { user, token: data.depositToken, body: part });
      expect((await call('POST', `/kernel/deposits/${data.id}/commit`, { user, token: data.depositToken })).data.state).toBe('DEPOSITED');
      return data.id as string;
    },
    list: async (folder: KernelFolder) => (await send('GET', `/kernel/items?category=${folder}`)).data as Array<Record<string, string>>,
    dekOf,
    readContent: async (row: Record<string, string>) => {
      const dek = dekOf(row);
      const { raw } = await send('GET', `/kernel/items/${row.id}/parts/0`);
      return { content: open(dek, raw.toString('base64url'), 'part').toString(), name: JSON.parse(open(dek, row.encryptedManifest, 'manifest').toString()).name };
    },
    convertAll: async (folder: KernelFolder, rows: Array<Record<string, string>>) => send('POST', '/kernel/deposits/convert', {
      items: rows.map((row) => ({ id: row.id, wrappedDek: seal(folderKeys.get(folder)!, dekOf(row), kernelConvertedWrapAad(row.clientItemId)) })), unreadable: [],
    }),
  };
}

describe('deux appareils, un code, un coffre', () => {
  it('B ajoute sans code, A relit ; le serveur n’en voit rien', async () => {
    const written: string[] = [];
    const streams = [process.stdout, process.stderr].map((stream) => jest.spyOn(stream, 'write').mockImplementation((chunk) => { written.push(String(chunk)); return true; }));
    const consoles = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => jest.spyOn(console, level).mockImplementation((...args) => { written.push(args.map(String).join(' ')); }));
    try {
      const s = await server();
      const a = device(s);
      const grant = await a.create(CODE);
      expect(grant.deposit).toMatchObject({ requiresCode: false, settingSeal: null, settingVersion: 0, keys: [] });
      expect((await a.provision('IMAGE', grant.deposit)).created).toBe(true);

      const b = device(s);
      await b.unlock(CODE);
      const raced = await b.provision('IMAGE', grant.deposit);
      expect(raced).toMatchObject({ created: false, keyId: a.pinned('IMAGE').keyId });
      await b.lock();
      expect(b.isOpen()).toBe(false);
      await b.depositWithoutCode('IMAGE', MARKER);
      expect((await b.send('GET', '/kernel/items?category=IMAGE')).code).toBe('KERNEL_SESSION_REQUIRED');

      const [row] = await a.list('IMAGE');
      expect(row).toMatchObject({ origin: 'deposit', unreadable: false });
      expect(await a.readContent(row)).toEqual({ content: MARKER, name: MARKER });
      expect((await a.convertAll('IMAGE', [row])).data).toEqual({ converted: [row.id], already: [] });
      const [converted] = await a.list('IMAGE');
      expect(converted).not.toHaveProperty('depositSeal');
      expect((await a.readContent(converted)).content).toBe(MARKER);

      await b.unlock(CODE, false);
      await new Promise((resolve) => setImmediate(resolve));
      expect(s.notifications).toEqual([expect.objectContaining({ content: WAITING_DEPOSITS_TEXT.es, systemType: 'feature' })]);

      const dek = a.dekOf(converted);
      const seenByServer = [...s.trace, JSON.stringify(s.prisma.kernelItem.rows), ...[...s.store.files.values()].map((file) => file.toString('latin1')), JSON.stringify(s.notifications), JSON.stringify(s.states), ...written].join('\n');
      expect(s.trace.some((line) => line.startsWith('redis.incr'))).toBe(true);
      expect(s.trace.some((line) => line.startsWith('kernelItem.updateMany'))).toBe(true);
      for (const secret of [MARKER, Buffer.from(MARKER).toString('base64url'), CODE, dek.toString('base64url'), dek.toString('hex')]) expect(seenByServer).not.toContain(secret);
      const logs = written.join('\n');
      expect(logs).not.toContain(row.depositSeal);
      expect(logs).not.toContain(row.encryptedManifest);
    } finally {
      for (const spy of [...streams, ...consoles]) spy.mockRestore();
    }
  });

  it('sans le code, rien ne s’ouvre : ni l’appareil au mauvais code, ni un autre compte', async () => {
    const s = await server();
    const a = device(s);
    const grant = await a.create(CODE);
    await a.provision('IMAGE', grant.deposit);
    await a.depositWithoutCode('IMAGE', MARKER);
    const b = device(s);
    expect(await b.unlock('000000')).toBeNull();
    expect(b.isOpen()).toBe(false);
    const { data } = await b.send('GET', '/kernel');
    expect(JSON.stringify(data)).not.toContain(a.pinned('IMAGE').publicKey);
    const stranger = device(s, OTHER);
    await stranger.create(CODE);
    expect(await stranger.list('IMAGE')).toEqual([]);
  });

  it('la paire d’un dossier à code propre ne sort qu’à l’ouverture de CE dossier', async () => {
    const s = await server();
    const a = device(s);
    const grant = await a.create(CODE);
    for (const folder of ['IMAGE', 'VIDEO', 'KEPT'] as const) await a.provision(folder, grant.deposit);
    await a.giveOwnCode('IMAGE', '1111');
    await a.lock();
    const vault = await a.unlock(CODE);
    expect(vault!.deposit.keys.map(({ folder }) => folder)).toEqual(['VIDEO', 'KEPT']);
    const { grant: folder } = (await a.login('1111', 'IMAGE', true))!;
    expect(folder.deposit).toEqual({ ...vault!.deposit, keys: [expect.objectContaining({ folder: 'IMAGE', keyId: a.pinned('IMAGE').keyId })] });
  });
});

describe('un coffre détruit puis recréé n’hérite d’aucun réglage ni d’aucun dépôt', () => {
  const setting = { depositRequiresCodeAt: new Date(), depositSettingSeal: 'c2NlYXU', depositSettingVersion: 7 };
  const cleared = { depositRequiresCodeAt: null, depositSettingSeal: null, depositSettingVersion: null };

  it('la destruction efface le réglage, les paires et les dépôts', async () => {
    const s = await server();
    const a = device(s);
    const grant = await a.create(CODE);
    await a.provision('IMAGE', grant.deposit);
    await a.depositWithoutCode('IMAGE', MARKER);
    Object.assign(s.prisma.kernelVault.rows[0], setting);
    for (let n = 0; n < 10; n += 1) {
      Object.assign(s.prisma.kernelAttemptLedger.rows[0], { lockedUntil: null });
      await device(s).unlock('000000');
    }
    expect(s.prisma.kernelVault.rows[0]).toMatchObject({ state: 'DESTROYED', ...cleared });
    expect(s.prisma.kernelItem.rows).toEqual([]);
    expect(s.prisma.kernelCategoryKey.rows).toEqual([]);
    expect(s.store.files.size).toBe(0);
  });

  it('la recréation l’efface aussi, et l’épingle d’avant n’entre plus', async () => {
    const s = await server();
    const a = device(s);
    const before = await a.create(CODE);
    await a.provision('IMAGE', before.deposit);
    const old = a.pinned('IMAGE');
    Object.assign(s.prisma.kernelVault.rows[0], { state: 'DESTROYED', opaqueRecord: null, wrappedMasterKey: null, ...setting });
    const b = device(s);
    const after = await b.create(CODE);
    expect(s.prisma.kernelVault.rows[0]).toMatchObject({ state: 'ACTIVE', ...cleared });
    expect(after.deposit).toMatchObject({ epoch: before.epoch + 1, requiresCode: false, settingVersion: 0, keys: [] });
    expect((await b.send('GET', '/kernel')).data.deposit).toMatchObject({ requiresCode: false, settingVersion: 0, folders: [] });
    await b.provision('IMAGE', after.deposit);
    const stale = await b.send('POST', '/kernel/deposits', {
      clientItemId: 'vieux', folder: 'IMAGE', epoch: old.epoch, keyId: old.keyId, depositSeal: 'A'.repeat(108), encryptedManifest: 'AAAA', cipherSize: 28, partCount: 1,
    });
    expect(stale).toMatchObject({ status: 409, code: 'KERNEL_DEPOSIT_KEY_MISMATCH' });
    expect(s.prisma.kernelItem.rows).toEqual([]);
  });
});
