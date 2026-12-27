/**
 * Un effacement en retard ne touche jamais un Kernel recréé (#26091, audit R1).
 * Chaque recréation ouvre une nouvelle ÉPOQUE : toute écriture et toute
 * suppression d'un effacement se bornent à l'époque lue à son départ.
 */
import * as opaque from '@serenity-kit/opaque';
import { KernelVaultService, KERNEL_CATEGORIES, type KernelAlertRequest, type KernelSideEffects } from '../KernelVaultService';
import { serenityKernelOpaqueServer, KERNEL_OPAQUE_SERVER_IDENTIFIER } from '../KernelOpaqueServer';
import { eraseKernelEpoch, interruptedErasures } from '../kernel-erase';
import { fakeKernelPrisma } from './kernel-fake-prisma';
import { sealedKey } from './kernel-sealed-fixtures';

jest.setTimeout(120_000);

const USER = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const HOUR = 3600_000;
const identifiers = { server: KERNEL_OPAQUE_SERVER_IDENTIFIER };

let serverSetup: string;
beforeAll(async () => {
  await opaque.ready;
  serverSetup = opaque.server.createSetup();
});

/** Arrête le PREMIER passage : `reached` dit qu'il est là, `release` le laisse repartir. */
function stop() {
  let release: () => void = () => {};
  let arrive: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const reached = new Promise<void>((resolve) => { arrive = resolve; });
  let first = true;
  const pass = async () => {
    if (!first) return;
    first = false;
    arrive();
    await gate;
  };
  return { reached, release: () => release(), pass };
}

function harness() {
  const prisma = fakeKernelPrisma();
  let clock = new Date('2026-12-04T10:00:00Z');
  const alerts: KernelAlertRequest[] = [];
  const effects: KernelSideEffects = {
    async sendAlert(request) { alerts.push(request); },
    async recordSecurityEvent() {},
    emitState() {},
    async removeBlobs() {},
  };
  const service = new KernelVaultService({ prisma, opaque: serenityKernelOpaqueServer(serverSetup), effects, now: () => clock });
  const advance = (ms: number) => { clock = new Date(clock.getTime() + ms); };

  async function register(code: string) {
    const start = opaque.client.startRegistration({ password: code });
    const { registrationResponse } = await service.startSetup(USER, start.registrationRequest);
    const { registrationRecord } = opaque.client.finishRegistration({
      password: code, registrationResponse, clientRegistrationState: start.clientRegistrationState, identifiers, keyStretching: 'memory-constrained',
    });
    return {
      registrationRecord,
      wrappedMasterKey: sealedKey('wrapped-mk'),
      categories: KERNEL_CATEGORIES.map((category) => ({ category, wrappedKey: sealedKey(`wrapped-${category}`) })),
    };
  }
  const create = async (code: string) => service.finishSetup(USER, await register(code));

  /** Prépare un changement de code ; la fonction rendue l'enregistre. */
  async function changeCode(sessionToken: string, code: string) {
    const start = opaque.client.startRegistration({ password: code });
    const { registrationResponse } = await service.startCodeChange(USER, sessionToken, 'VAULT', start.registrationRequest);
    const { registrationRecord } = opaque.client.finishRegistration({
      password: code, registrationResponse, clientRegistrationState: start.clientRegistrationState, identifiers, keyStretching: 'memory-constrained',
    });
    return () => service.finishCodeChange(USER, sessionToken, { target: 'VAULT', registrationRecord, wrappedKey: sealedKey(code) });
  }

  async function login(code: string) {
    const start = opaque.client.startLogin({ password: code });
    const { loginId, loginResponse } = await service.startUnlock(USER, 'VAULT', start.startLoginRequest, null);
    const done = opaque.client.finishLogin({ password: code, loginResponse, clientLoginState: start.clientLoginState, identifiers, keyStretching: 'memory-constrained' });
    if (!done) {
      await service.abortUnlock(USER, loginId, null);
      return null;
    }
    return service.finishUnlock(USER, loginId, done.finishLoginRequest, null, null);
  }
  const attempt = async (code: string) => (await login(code))?.ok ?? false;
  /** Ouvre le Kernel sur un autre appareil et rend sa session. */
  async function open(code: string): Promise<string> {
    const result = await login(code);
    if (!result?.ok) throw new Error('code refusé');
    return result.grant.sessionToken;
  }

  const addItem = (epoch: number) => {
    const vaultId = prisma.kernelVault.rows[0].id;
    return prisma.kernelItem.create({
      data: { vaultId, clientItemId: `c${epoch}`, category: 'IMAGE', storageKey: `kernel/${vaultId}/${epoch}`, cipherSize: 1, partCount: 1, encryptedManifest: 'm', wrappedDek: 'd', state: 'COMMITTED', epoch },
    });
  };
  const erase = () => service.destroy(USER, 'USER_REQUEST', null);
  /** La prochaine lecture du coffre rend l'état d'AVANT ce que `meanwhile` fait. */
  const staleRead = (meanwhile: () => Promise<unknown>) => {
    const read = prisma.kernelVault.findUnique;
    prisma.kernelVault.findUnique = async (args: unknown) => {
      const stale = await read(args);
      prisma.kernelVault.findUnique = read;
      await meanwhile();
      return stale;
    };
  };
  const vault = () => prisma.kernelVault.rows[0];
  /** Les `times` prochaines écritures conditionnelles perdent un conflit MongoDB. */
  const conflict = (times: number) => {
    const run = prisma.$transaction;
    let left = times;
    prisma.$transaction = async (write) => {
      if (left <= 0) return run(write);
      left -= 1;
      throw Object.assign(new Error('write conflict'), { code: 'P2034' });
    };
  };
  return { prisma, service, effects, alerts, advance, register, create, attempt, addItem, erase, staleRead, vault, conflict, changeCode, open };
}

describe('un effacement en retard ne touche pas le Kernel recréé', () => {
  it('un conflit sur sa dernière écriture se rejoue', async () => {
    const h = harness();
    await h.create('483920');
    const run = h.prisma.$transaction;
    let writes = 0;
    h.prisma.$transaction = async (write) => {
      writes += 1;
      if (writes === 2) throw Object.assign(new Error('write conflict'), { code: 'P2034' });
      return run(write);
    };
    await h.erase();
    expect(h.vault().state).toBe('DESTROYED');
  });

  it('demandé deux fois ensemble, il ne prévient le propriétaire qu’une fois', async () => {
    const h = harness();
    await h.create('483920');
    await h.addItem(1);
    const files = stop();
    h.effects.removeBlobs = files.pass;
    const first = h.erase();
    await files.reached;
    await h.erase();
    files.release();
    await first;
    expect(h.alerts.filter((alert) => alert.email === 'destroyed')).toHaveLength(1);
  });

  it('arrêté sur ses fichiers, il laisse ceux du nouveau', async () => {
    const h = harness();
    await h.create('483920');
    await h.addItem(1);
    const blobs = stop();
    h.effects.removeBlobs = blobs.pass;
    const slow = h.erase();
    await blobs.reached;
    await h.erase();
    await h.create('777333');
    await h.addItem(2);
    blobs.release();
    await slow;
    expect(h.prisma.kernelItem.rows.map((row) => row.epoch)).toEqual([2]);
    expect(h.vault()).toMatchObject({ state: 'ACTIVE', epoch: 2 });
  });

  it('arrêté sur ses clés, il laisse les clés, la session et les échecs du nouveau', async () => {
    const h = harness();
    await h.create('483920');
    const keys = stop();
    const remove = h.prisma.kernelCategoryKey.deleteMany;
    h.prisma.kernelCategoryKey.deleteMany = async (args: unknown) => { await keys.pass(); return remove(args); };
    const slow = h.erase();
    await keys.reached;
    await h.erase();
    h.advance(60_000);
    const { sessionToken } = await h.create('777333');
    expect(await h.attempt('faux')).toBe(false);
    keys.release();
    await slow;
    expect(h.prisma.kernelCategoryKey.rows.map((row) => row.epoch)).toEqual(KERNEL_CATEGORIES.map(() => 2));
    await expect(h.service.requireSession(USER, sessionToken)).resolves.toBeTruthy();
    expect(h.prisma.kernelAttemptLedger.rows[0].consecutiveFailures).toBe(1);
  });

  it('arrêté sur ses clés, il laisse le lien de courriel du nouveau', async () => {
    const h = harness();
    await h.create('483920');
    const keys = stop();
    const remove = h.prisma.kernelCategoryKey.deleteMany;
    h.prisma.kernelCategoryKey.deleteMany = async (args: unknown) => { await keys.pass(); return remove(args); };
    const slow = h.erase();
    await keys.reached;
    await h.erase();
    h.advance(60_000);
    await h.create('777333');
    for (let i = 0; i < 3; i++) await h.attempt('faux');
    h.advance(HOUR);
    for (let i = 0; i < 2; i++) await h.attempt('faux');
    const token = h.alerts.find((alert) => alert.destroyToken)!.destroyToken!;
    keys.release();
    await slow;
    await h.service.destroyWithEmailToken(USER, token, null);
    expect(h.vault()).toMatchObject({ state: 'DESTROYED', epoch: 2 });
  });

  it('arrêté sur ses fichiers, il ne déclare pas fini l’effacement du nouveau', async () => {
    const h = harness();
    await h.create('483920');
    await h.addItem(1);
    const old = stop();
    h.effects.removeBlobs = old.pass;
    const slow = h.erase();
    await old.reached;
    await h.erase();
    await h.create('777333');
    await h.addItem(2);
    const next = stop();
    h.effects.removeBlobs = next.pass;
    const current = h.erase();
    await next.reached;
    old.release();
    await slow;
    expect(h.vault()).toMatchObject({ state: 'DESTROYING', epoch: 2 });
    next.release();
    await current;
    expect(h.vault().state).toBe('DESTROYED');
  });

  it('parti d’une lecture ancienne, il n’efface rien', async () => {
    const h = harness();
    await h.create('483920');
    h.staleRead(async () => { await h.erase(); await h.create('777333'); });
    await h.erase();
    expect(h.vault()).toMatchObject({ state: 'ACTIVE', epoch: 2 });
    expect(await h.attempt('777333')).toBe(true);
  });

  it('demandé pour une époque passée, il n’efface rien', async () => {
    const h = harness();
    await h.create('483920');
    const epoch = await h.service.currentEpoch(USER);
    await h.erase();
    await h.create('777333');
    await h.service.destroy(USER, 'USER_REQUEST', null, { epoch });
    expect(h.vault()).toMatchObject({ state: 'ACTIVE', epoch: 2 });
  });

  it('demandé quand aucun Kernel n’existait, il n’efface pas celui créé depuis', async () => {
    const h = harness();
    const epoch = await h.service.currentEpoch(USER);
    await h.create('483920');
    await h.service.destroy(USER, 'USER_REQUEST', null, { epoch });
    expect(h.vault().state).toBe('ACTIVE');
  });

  it('venu du dixième échec de l’ancien, il épargne le nouveau', async () => {
    const h = harness();
    await h.create('483920');
    await h.prisma.kernelAttemptLedger.updateMany({ where: {}, data: { consecutiveFailures: 9 } });
    const journal = stop();
    h.effects.recordSecurityEvent = async (event) => { if (event.eventType === 'KERNEL_UNLOCK_FAILED') await journal.pass(); };
    const tenth = h.attempt('faux');
    await journal.reached;
    await h.erase();
    await h.create('777333');
    journal.release();
    await tenth;
    expect(h.vault()).toMatchObject({ state: 'ACTIVE', epoch: 2 });
  });
});

describe('le lien du courriel ne vaut que pour le Kernel qui l’a émis', () => {
  async function withLink() {
    const h = harness();
    await h.create('483920');
    for (let i = 0; i < 3; i++) await h.attempt('faux');
    h.advance(HOUR);
    for (let i = 0; i < 2; i++) await h.attempt('faux');
    return { h, token: h.alerts.find((alert) => alert.destroyToken)!.destroyToken!, row: { ...h.prisma.kernelDestroyToken.rows[0] } };
  }

  it('resté en base, il n’efface pas le Kernel recréé', async () => {
    const { h, token, row } = await withLink();
    await h.erase();
    await h.create('777333');
    await h.prisma.kernelDestroyToken.create({ data: row });
    await expect(h.service.destroyWithEmailToken(USER, token, null)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(h.vault()).toMatchObject({ state: 'ACTIVE', epoch: 2 });
  });

  it('un effacement qui échoue ne le consomme pas', async () => {
    const { h, token } = await withLink();
    h.conflict(6);
    await expect(h.service.destroyWithEmailToken(USER, token, null)).rejects.toThrow();
    expect(h.vault().state).toBe('ACTIVE');
    await h.service.destroyWithEmailToken(USER, token, null);
    expect(h.vault().state).toBe('DESTROYED');
  });

  it('émis avant ce lot, sans époque, il sert encore', async () => {
    const { h, row } = await withLink();
    const { hashKernelToken } = await import('../KernelVaultService');
    await h.prisma.kernelDestroyToken.create({ data: { ...row, id: 'ancien', tokenHash: hashKernelToken('ancien-jeton') } });
    await h.service.destroyWithEmailToken(USER, 'ancien-jeton', null);
    expect(h.vault().state).toBe('DESTROYED');
  });
});

describe('créer ou changer le code reste dans son époque', () => {
  it('une création restée en suspens ne se pose pas sur le Kernel recréé', async () => {
    const h = harness();
    const late = await h.register('483920');
    h.staleRead(async () => { await h.erase(); await h.register('777333'); });
    await expect(h.service.finishSetup(USER, late)).rejects.toMatchObject({ code: 'VAULT_EXISTS' });
    expect(h.vault()).toMatchObject({ state: 'ACTIVE', epoch: 2, opaqueRecord: null });
  });

  it('une création qui nomme une époque dépassée est refusée ; sans époque, un ancien client crée toujours', async () => {
    const h = harness();
    const late = await h.register('483920');
    await h.erase();
    await h.register('777333');
    await expect(h.service.finishSetup(USER, { ...late, epoch: 1 })).rejects.toMatchObject({ code: 'INVALID_INPUT', details: { reason: 'epoch' } });
    expect(h.vault()).toMatchObject({ epoch: 2, opaqueRecord: null });
    await expect(h.service.finishSetup(USER, { ...(await h.register('777333')), epoch: 2 })).resolves.toBeTruthy();
    const old = harness();
    await expect(old.create('483920')).resolves.toBeTruthy();
  });

  it('un conflit d’écriture au changement de code se rejoue, sans fermer la session', async () => {
    const h = harness();
    const { sessionToken } = await h.create('483920');
    const finish = await h.changeCode(sessionToken, '111222');
    h.conflict(1);
    await finish();
    expect(await h.attempt('111222')).toBe(true);
  });

  it.each(['en conflit', 'sans conflit'])('deux appareils changent le code ensemble, %s : seul le premier compte', async (how) => {
    const h = harness();
    const first = await h.create('483920');
    const second = await h.open('483920');
    const winner = await h.changeCode(first.sessionToken, '111222');
    const loser = await h.changeCode(second, '333444');
    const run = h.prisma.$transaction;
    h.prisma.$transaction = async (write) => {
      h.prisma.$transaction = run;
      await winner();
      if (how === 'en conflit') throw Object.assign(new Error('write conflict'), { code: 'P2034' });
      return run(write);
    };
    await expect(loser()).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(await h.attempt('111222')).toBe(true);
  });

  it('une session refermée juste avant l’écriture ne change pas le code', async () => {
    const h = harness();
    const { sessionToken } = await h.create('483920');
    const finish = await h.changeCode(sessionToken, '111222');
    const run = h.prisma.$transaction;
    h.prisma.$transaction = async (write) => {
      h.prisma.$transaction = run;
      await h.service.lock(USER, sessionToken);
      return run(write);
    };
    await expect(finish()).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(await h.attempt('483920')).toBe(true);
  });

  it('la relecture de la session écrit une valeur neuve, sinon MongoDB n’y verrait aucun conflit', async () => {
    const h = harness();
    const { sessionToken } = await h.create('483920');
    const finish = await h.changeCode(sessionToken, '111222');
    const write = h.prisma.kernelSession.updateMany;
    const changes: boolean[] = [];
    h.prisma.kernelSession.updateMany = async (args: any) => {
      const before = h.prisma.kernelSession.rows[0].expiresAt.getTime();
      changes.push(args.data.expiresAt.getTime() !== before);
      return write(args);
    };
    await finish();
    expect(changes.at(-1)).toBe(true);
  });

  it('une session refermée pendant sa lecture ne change pas le code d’une catégorie', async () => {
    const h = harness();
    const { sessionToken } = await h.create('483920');
    const read = h.prisma.kernelVault.findUnique;
    h.prisma.kernelVault.findUnique = async (args: unknown) => {
      h.prisma.kernelVault.findUnique = read;
      await h.service.lock(USER, sessionToken);
      return read(args);
    };
    await expect(h.service.finishCodeChange(USER, sessionToken, { target: 'IMAGE', mode: 'INHERITED', wrappedKey: sealedKey('neuve') }))
      .rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
  });

  it('un appareil lu juste avant la fin du premier changement n’écrase pas le nouveau code', async () => {
    const h = harness();
    const first = await h.create('483920');
    const second = await h.open('483920');
    const winner = await h.changeCode(first.sessionToken, '111222');
    const loser = await h.changeCode(second, '333444');
    const read = h.prisma.kernelSession.findUnique;
    h.prisma.kernelSession.findUnique = async (args: unknown) => {
      const seen = await read(args);
      h.prisma.kernelSession.findUnique = read;
      await winner();
      return seen;
    };
    await expect(loser()).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(await h.attempt('111222')).toBe(true);
  });

  it('un changement de code resté en suspens ne remplace pas le code du nouveau', async () => {
    const h = harness();
    const { sessionToken } = await h.create('483920');
    const start = opaque.client.startRegistration({ password: '111222' });
    const { registrationResponse } = await h.service.startCodeChange(USER, sessionToken, 'VAULT', start.registrationRequest);
    const { registrationRecord } = opaque.client.finishRegistration({
      password: '111222', registrationResponse, clientRegistrationState: start.clientRegistrationState, identifiers, keyStretching: 'memory-constrained',
    });
    h.staleRead(async () => { await h.erase(); await h.create('777333'); });
    const session = h.prisma.kernelSession.update;
    h.prisma.kernelSession.update = async () => ({});
    await expect(h.service.finishCodeChange(USER, sessionToken, { target: 'VAULT', registrationRecord, wrappedKey: sealedKey('autre') })).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    h.prisma.kernelSession.update = session;
    expect(await h.attempt('777333')).toBe(true);
  });
});

describe('un effacement va au bout', () => {
  it('interrompu après sa première écriture, la reprise retire les clés, les sessions et les liens', async () => {
    const h = harness();
    await h.create('483920');
    await h.addItem(1);
    await h.prisma.kernelDestroyToken.create({ data: { tokenHash: 'x', vaultId: h.vault().id, userId: USER, expiresAt: new Date('2026-12-05T10:00:00Z') } });
    const now = new Date('2026-12-04T10:00:00Z');
    await h.prisma.kernelVault.updateMany({ where: {}, data: { state: 'DESTROYING', opaqueRecord: null, wrappedMasterKey: null, destroyedAt: now } });
    for (const erasure of await interruptedErasures(h.prisma, now)) await eraseKernelEpoch(h.prisma, erasure, async () => {}, () => now);
    expect(h.vault().state).toBe('DESTROYED');
    for (const table of [h.prisma.kernelCategoryKey, h.prisma.kernelSession, h.prisma.kernelDestroyToken, h.prisma.kernelItem]) expect(table.rows).toEqual([]);
    await h.create('777333');
    expect(await h.attempt('777333')).toBe(true);
  });

  it('un conflit d’écriture ne le fait pas passer pour fait', async () => {
    const h = harness();
    await h.create('483920');
    h.conflict(1);
    await h.erase();
    expect(h.vault().state).toBe('DESTROYED');
  });
});
