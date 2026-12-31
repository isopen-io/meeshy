/**
 * My Kernel — le service du coffre, avec le VRAI OPAQUE (`@serenity-kit/opaque`,
 * client et serveur) et un Prisma en mémoire. Ce qui est prouvé ici :
 * - le serveur ne reçoit jamais le code, et un mauvais code ne s'ouvre pas ;
 * - l'échelle 3 / 5 / 7 / 10 est appliquée (pauses, courriels, destruction) ;
 * - un code vu faux compte, une ouverture interrompue non (#26124), un essai à la fois par coffre ;
 * - seul le code du Kernel se compte, jamais celui d'un dossier (#26902) ;
 * - la destruction efface d'abord les clés, puis les blobs, et se signale.
 */
import * as opaque from '@serenity-kit/opaque';
import { KernelVaultService, KERNEL_CATEGORIES, KernelServiceError, type KernelAlertRequest, type KernelAttemptContext, type KernelSideEffects } from '../KernelVaultService';
import type { KernelOpener } from '../kernel-session';
import { serenityKernelOpaqueServer, KERNEL_OPAQUE_SERVER_IDENTIFIER } from '../KernelOpaqueServer';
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

function harness() {
  const prisma = fakeKernelPrisma();
  let clock = new Date('2026-12-04T10:00:00Z');
  const alerts: KernelAlertRequest[] = [];
  const events: string[] = [];
  const devices: Array<[string, string | null]> = [];
  const states: string[] = [];
  const origins: Array<string | undefined> = [];
  const removed: string[] = [];
  let onEvent: (eventType: string) => Promise<void> = async () => {};
  let onRemoval: () => Promise<void> = async () => {};
  const effects: KernelSideEffects = {
    async sendAlert(r) { alerts.push(r); },
    async recordSecurityEvent(e) { events.push(e.eventType); devices.push([e.eventType, e.context?.deviceLabel ?? null]); await onEvent(e.eventType); },
    emitState(_u, reason, _epoch, origin) { states.push(reason); origins.push(origin); },
    async removeBlobs(keys) { await onRemoval(); removed.push(...keys); },
  };
  const service = new KernelVaultService({ prisma, opaque: serenityKernelOpaqueServer(serverSetup), effects, now: () => clock });
  const advance = (ms: number) => { clock = new Date(clock.getTime() + ms); };

  async function create(code: string, context: KernelAttemptContext | null = null) {
    const start = opaque.client.startRegistration({ password: code });
    const { registrationResponse } = await service.startSetup(USER, start.registrationRequest);
    const finish = opaque.client.finishRegistration({
      password: code, registrationResponse, clientRegistrationState: start.clientRegistrationState, identifiers, keyStretching: 'memory-constrained',
    });
    const grant = await service.finishSetup(USER, {
      registrationRecord: finish.registrationRecord,
      wrappedMasterKey: sealedKey('wrapped-mk'),
      categories: KERNEL_CATEGORIES.map((category) => ({ category, wrappedKey: sealedKey(`wrapped-${category}`) })),
      context,
    });
    return { exportKey: finish.exportKey, grant };
  }

  /** Un essai complet : le client finit localement ; s'il échoue, il déclare l'abandon. */
  async function attempt(code: string, target: 'VAULT' | 'IMAGE' = 'VAULT', session: string | null = null, opener: KernelOpener | null = null, context: KernelAttemptContext | null = null) {
    const start = opaque.client.startLogin({ password: code });
    const { loginId, loginResponse } = await service.startUnlock(USER, target, start.startLoginRequest, session);
    const done = opaque.client.finishLogin({
      password: code, loginResponse, clientLoginState: start.clientLoginState, identifiers, keyStretching: 'memory-constrained',
    });
    if (!done) return { ok: false as const, failure: await service.abortUnlock(USER, loginId, context) };
    const result = await service.finishUnlock(USER, loginId, done.finishLoginRequest, context, session, opener);
    return 'grant' in result ? { ok: true as const, grant: result.grant, exportKey: done.exportKey } : { ok: false as const, failure: result.failure };
  }

  return { prisma, service, alerts, events, devices, states, origins, removed, advance, create, attempt, onEvent: (hook: typeof onEvent) => { onEvent = hook; }, onRemoval: (hook: typeof onRemoval) => { onRemoval = hook; } };
}

describe("le journal porte l'appareil de l'acte (#21623)", () => {
  const phone: KernelAttemptContext = { ip: null, userAgent: null, deviceFingerprint: null, location: null, deviceLabel: 'iPhone', timezone: null };

  it('à la création et à chaque changement de code', async () => {
    const h = harness();
    const { grant } = await h.create('483920', phone);
    const registrationRecord = opaque.client.finishRegistration({
      password: '112233', keyStretching: 'memory-constrained', identifiers, ...await (async () => {
        const start = opaque.client.startRegistration({ password: '112233' });
        const { registrationResponse } = await h.service.startCodeChange(USER, grant.sessionToken, 'IMAGE', start.registrationRequest);
        return { clientRegistrationState: start.clientRegistrationState, registrationResponse };
      })(),
    }).registrationRecord;
    await h.service.finishCodeChange(USER, grant.sessionToken, { target: 'IMAGE', mode: 'OWN_CODE', registrationRecord, wrappedKey: sealedKey('wrapped-IMAGE'), context: phone });
    expect(h.devices).toEqual([['KERNEL_CREATED', 'iPhone'], ['KERNEL_CATEGORY_CODE_CHANGED', 'iPhone']]);
  });

  it("jamais celui du propriétaire pour un essai qu'un autre a laissé en plan (#21622)", async () => {
    const h = harness();
    await h.create('483920');
    await h.service.startUnlock(USER, 'VAULT', opaque.client.startLogin({ password: '000000' }).startLoginRequest, null);
    h.advance(3 * 60_000);
    await h.attempt('483920', 'VAULT', null, null, phone);
    expect(h.devices.slice(1)).toEqual([['KERNEL_UNLOCK_INTERRUPTED', null], ['KERNEL_UNLOCKED', 'iPhone']]);
  });
});

describe('une panne en refermant les sessions', () => {
  it("ne retient ni l'alerte ni le journal de la pause (#21491)", async () => {
    const h = harness();
    await h.create('483920');
    h.prisma.kernelSession.deleteMany = async () => { throw new Error('coupure'); };
    for (let n = 0; n < 3; n++) await h.attempt('000000', 'VAULT', null, null, null);
    expect(h.alerts).toHaveLength(1);
    expect(h.devices.map(([type]) => type)).toContain('KERNEL_LOCKED');
  });
});

describe('la position GPS dans les alertes (#22777)', () => {
  const position = { latitude: 48.8566, longitude: 2.3522, accuracy: 12 };
  const context: KernelAttemptContext = { ip: null, userAgent: null, deviceFingerprint: null, location: 'Paris, France', deviceLabel: null, timezone: null, position };
  const alerted = async (h: ReturnType<typeof harness>) => {
    for (let n = 0; n < 3; n++) await h.attempt('000000', 'VAULT', null, null, context);
    return h.alerts.map((a) => a.position);
  };

  it('désactivée par défaut : une position jointe est ignorée', async () => {
    const h = harness();
    await h.create('483920');
    expect(await h.service.status(USER)).toMatchObject({ alertPosition: false });
    expect(await alerted(h)).toEqual([null]);
  });

  it("permise, elle part dans l'alerte ; retirée, plus jamais", async () => {
    const h = harness();
    const { grant } = await h.create('483920');
    await h.service.allowAlertPosition(USER, grant.sessionToken, true);
    expect(await h.service.status(USER)).toMatchObject({ alertPosition: true });
    expect(await alerted(h)).toEqual([position]);

    const other = harness();
    const token = (await other.create('483920')).grant.sessionToken;
    await other.service.allowAlertPosition(USER, token, true);
    await other.service.allowAlertPosition(USER, token, false);
    expect(await alerted(other)).toEqual([null]);
  });

  it("répéter l'accord ne le redate pas", async () => {
    const h = harness();
    const { grant } = await h.create('483920');
    await h.service.allowAlertPosition(USER, grant.sessionToken, true);
    const first = h.prisma.kernelVault.rows[0].alertPositionSince;
    h.advance(60_000);
    await h.service.allowAlertPosition(USER, grant.sessionToken, true);
    expect(h.prisma.kernelVault.rows[0].alertPositionSince).toEqual(first);
  });

  it('se règle coffre ouvert seulement', async () => {
    const h = harness();
    await h.create('483920');
    await expect(h.service.allowAlertPosition(USER, null, true)).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
  });

  it('ne survit pas à un effacement', async () => {
    const h = harness();
    const { grant } = await h.create('483920');
    await h.service.allowAlertPosition(USER, grant.sessionToken, true);
    await h.service.destroy(USER, 'USER_REQUEST', null);
    await h.create('112233');
    expect(await h.service.status(USER)).toMatchObject({ state: 'ACTIVE', alertPosition: false });
  });
});

describe('les sessions laissées par une app tuée (#22782)', () => {
  const PHONE = '65f000000000000000000001';
  const TABLET = '65f000000000000000000002';
  const opened = async (h: ReturnType<typeof harness>, accountSessionId: string | null, firstSinceLaunch: boolean) => {
    const result = await h.attempt('483920', 'VAULT', null, { accountSessionId, firstSinceLaunch });
    if (!result.ok) throw new Error('le code est juste');
    return result.grant.sessionToken;
  };
  const isOpen = (h: ReturnType<typeof harness>, token: string) => h.service.requireSession(USER, token).then(() => true, () => false);

  it('la première ouverture après un lancement referme celles de cet appareil, jamais celles d’un autre', async () => {
    const h = harness();
    await h.create('483920');
    const [killed, elsewhere] = [await opened(h, PHONE, true), await opened(h, TABLET, true)];
    const fresh = await opened(h, PHONE, true);
    expect([await isOpen(h, killed), await isOpen(h, elsewhere), await isOpen(h, fresh)]).toEqual([false, true, true]);
  });

  it('une seconde ouverture pendant que l’app vit ne coupe pas la première', async () => {
    const h = harness();
    await h.create('483920');
    const [first, second] = [await opened(h, PHONE, true), await opened(h, PHONE, false)];
    expect([await isOpen(h, first), await isOpen(h, second)]).toEqual([true, true]);
  });

  it('un appelant sans session de compte ne referme rien', async () => {
    const h = harness();
    await h.create('483920');
    const [first, second] = [await opened(h, null, true), await opened(h, null, true)];
    expect([await isOpen(h, first), await isOpen(h, second)]).toEqual([true, true]);
  });

  it('jamais révoquée, une session s’éteint quinze minutes après son dernier usage', async () => {
    const h = harness();
    await h.create('483920');
    const token = await opened(h, PHONE, true);
    h.advance(15 * 60_000 - 1);
    expect(await isOpen(h, token)).toBe(true);
    h.advance(15 * 60_000);
    expect(await isOpen(h, token)).toBe(false);
  });
});

describe('KernelVaultService — création et ouverture', () => {
  it('ouvre avec le bon code, rend la même export_key et les clés héritées', async () => {
    const h = harness();
    const { exportKey } = await h.create('483920');
    const vault = h.prisma.kernelVault.rows[0];
    expect(JSON.stringify(vault)).not.toContain('483920');
    const r = await h.attempt('483920');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.exportKey).toBe(exportKey);
    expect(r.grant.wrappedMasterKey).toBe(sealedKey('wrapped-mk'));
    expect(r.grant.categories.map((c) => c.wrappedKey)).toEqual(KERNEL_CATEGORIES.map((c) => sealedKey(`wrapped-${c}`)));
  });

  it('refuse un mauvais code, compte l’échec, et ne livre aucune clé', async () => {
    const h = harness();
    await h.create('483920');
    const r = await h.attempt('000001');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.failure.consecutiveFailures).toBe(1);
    expect(r.failure.attemptsBeforeNextConsequence).toBe(2);
  });

  it('un client qui ment au serveur (preuve forgée) est refusé et compté', async () => {
    const h = harness();
    await h.create('483920');
    const start = opaque.client.startLogin({ password: '111111' });
    const { loginId } = await h.service.startUnlock(USER, 'VAULT', start.startLoginRequest, null);
    const forged = Buffer.alloc(64, 7).toString('base64url');
    const result = await h.service.finishUnlock(USER, loginId, forged, null, null);
    expect('failure' in result && result.failure.consecutiveFailures).toBe(1);
  });

  it('un essai réussi remet le compteur à zéro', async () => {
    const h = harness();
    await h.create('483920');
    await h.attempt('1'); await h.attempt('2');
    const ok = await h.attempt('483920');
    expect(ok.ok).toBe(true);
    const status = await h.service.status(USER);
    expect(status.state === 'ACTIVE' && status.consecutiveFailures).toBe(0);
  });
});

describe('KernelVaultService — l’échelle 3 / 5 / 7 / 10', () => {
  it('3e échec : pause d’1 h et courriel E1 ; un essai pendant la pause est refusé (423)', async () => {
    const h = harness();
    await h.create('483920');
    for (let i = 0; i < 3; i++) await h.attempt(`bad${i}`);
    expect(h.alerts.map((a) => a.email)).toEqual(['first-alert']);
    expect(h.alerts[0].lockedUntil?.getTime()).toBe(new Date('2026-12-04T11:00:00Z').getTime());
    await expect(h.attempt('483920')).rejects.toMatchObject({ code: 'LOCKED' });
    h.advance(HOUR);
    expect((await h.attempt('483920')).ok).toBe(true);
  });

  it('la pause est posée avec l’échec : aucun essai ne passe avant elle, même si la suite échoue (#21491)', async () => {
    const h = harness();
    await h.create('483920');
    await h.attempt('bad0'); await h.attempt('bad1');
    const slipped: unknown[] = [];
    h.onEvent(async (eventType) => {
      if (eventType !== 'KERNEL_UNLOCK_FAILED') return;
      const start = opaque.client.startLogin({ password: '483920' });
      await h.service.startUnlock(USER, 'VAULT', start.startLoginRequest, null).then((r) => slipped.push(r), (error) => expect(error).toMatchObject({ code: 'LOCKED' }));
      throw new Error('journal indisponible');
    });
    await expect(h.attempt('bad2')).rejects.toThrow('journal indisponible');
    expect(slipped).toEqual([]);
    h.onEvent(async () => {});
    await expect(h.attempt('483920')).rejects.toMatchObject({ code: 'LOCKED' });
  });

  it('suit toute l’échelle jusqu’à la destruction au 10e échec, en 157 h au minimum', async () => {
    const h = harness();
    await h.create('483920');
    const started = Date.parse('2026-12-04T10:00:00Z');
    let elapsed = 0;
    for (let n = 1; n <= 10; n++) {
      const r = await h.attempt(`bad${n}`);
      expect(r.ok).toBe(false);
      const status = await h.service.status(USER);
      if (status.state === 'ACTIVE' && status.lockedUntil) {
        const wait = Date.parse(status.lockedUntil) - (started + elapsed);
        elapsed += wait;
        h.advance(wait);
      }
    }
    expect(elapsed).toBe(157 * HOUR);
    expect(h.alerts.map((a) => [a.consecutiveFailures, a.email])).toEqual([
      [3, 'first-alert'], [5, 'offer-destroy'], [7, 'offer-destroy'], [8, 'offer-destroy'], [9, 'final-warning'], [10, 'destroyed'],
    ]);
    expect(h.alerts.filter((a) => a.destroyToken).map((a) => a.consecutiveFailures)).toEqual([5, 7, 8, 9]);
    const status = await h.service.status(USER);
    expect(status.state).toBe('DESTROYED');
    expect(h.prisma.kernelCategoryKey.rows).toHaveLength(0);
    expect(h.prisma.kernelVault.rows[0].opaqueRecord).toBeNull();
    expect(h.prisma.kernelVault.rows[0].wrappedMasterKey).toBeNull();
    expect(h.states).toContain('destroyed');
    expect(h.events).toContain('KERNEL_DESTROYED');
  });

  it('le seuil se change en une constante : destruction au 9e si destroyAt = 9', async () => {
    const h = harness();
    const service = new KernelVaultService({
      prisma: h.prisma, opaque: serenityKernelOpaqueServer(serverSetup), destroyAt: 9,
      effects: { sendAlert: async (a) => { h.alerts.push(a); }, recordSecurityEvent: async () => {}, emitState: () => {}, removeBlobs: async () => {} },
      now: () => new Date('2030-01-01T00:00:00Z'),
    });
    await h.create('483920');
    // Pose 8 échecs directement, puis un 9e par le protocole.
    await h.prisma.kernelAttemptLedger.updateMany({ where: {}, data: { consecutiveFailures: 8 } });
    const start = opaque.client.startLogin({ password: 'nope' });
    const { loginId } = await service.startUnlock(USER, 'VAULT', start.startLoginRequest, null);
    const failure = await service.abortUnlock(USER, loginId, null);
    expect(failure.destroyed).toBe(true);
  });
});

describe('KernelVaultService — un essai à la fois, aucun essai gratuit', () => {
  it('un second essai pendant le premier est refusé (409)', async () => {
    const h = harness();
    await h.create('483920');
    const a = opaque.client.startLogin({ password: 'x' });
    await h.service.startUnlock(USER, 'VAULT', a.startLoginRequest, null);
    const b = opaque.client.startLogin({ password: 'y' });
    await expect(h.service.startUnlock(USER, 'VAULT', b.startLoginRequest, null)).rejects.toMatchObject({ code: 'ATTEMPT_IN_PROGRESS' });
  });

  it('une rafale d’essais simultanés n’en réserve qu’UN : les autres sont refusés, aucun essai n’échappe au compteur', async () => {
    const h = harness();
    await h.create('483920');

    const burst = await Promise.allSettled(
      Array.from({ length: 8 }, () => h.service.startUnlock(USER, 'VAULT', opaque.client.startLogin({ password: 'x' }).startLoginRequest, null)),
    );

    expect(burst.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(burst.filter((r) => r.status === 'rejected').map((r) => (r as PromiseRejectedResult).reason.code)).toEqual(
      Array(7).fill('ATTEMPT_IN_PROGRESS'),
    );
  });

  it('deux appareils qui finissent la création ensemble : un seul coffre gagne', async () => {
    const h = harness();
    const start = opaque.client.startRegistration({ password: '483920' });
    const { registrationResponse } = await h.service.startSetup(USER, start.registrationRequest);
    const finish = opaque.client.finishRegistration({
      password: '483920', registrationResponse, clientRegistrationState: start.clientRegistrationState, identifiers, keyStretching: 'memory-constrained',
    });
    const input = (mk: string) => ({
      registrationRecord: finish.registrationRecord,
      wrappedMasterKey: sealedKey(mk),
      categories: KERNEL_CATEGORIES.map((category) => ({ category, wrappedKey: sealedKey(`${mk}-${category}`) })),
    });

    const both = await Promise.allSettled([h.service.finishSetup(USER, input('mk-A')), h.service.finishSetup(USER, input('mk-B'))]);

    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const winner = ['mk-A', 'mk-B'].find((mk) => sealedKey(mk) === h.prisma.kernelVault.rows[0].wrappedMasterKey);
    expect(h.prisma.kernelCategoryKey.rows.map((k) => k.wrappedKey)).toEqual(KERNEL_CATEGORIES.map((category) => sealedKey(`${winner}-${category}`)));
  });

  it('un essai abandonné sans réponse n’est pas un code faux : il se compte à part après son délai (#26124)', async () => {
    const h = harness();
    await h.create('483920');
    const a = opaque.client.startLogin({ password: 'x' });
    await h.service.startUnlock(USER, 'VAULT', a.startLoginRequest, null);
    h.advance(3 * 60_000);
    const status = await h.service.status(USER);
    expect(status.state === 'ACTIVE' && status.consecutiveFailures).toBe(0);
    expect(h.prisma.kernelAttemptLedger.rows[0].interruptedOpenings).toBe(1);
  });

  it('un même essai ne se compte qu’une fois (abandon puis refus)', async () => {
    const h = harness();
    await h.create('483920');
    const start = opaque.client.startLogin({ password: 'x' });
    const { loginId } = await h.service.startUnlock(USER, 'VAULT', start.startLoginRequest, null);
    await h.service.abortUnlock(USER, loginId, null);
    await expect(h.service.abortUnlock(USER, loginId, null)).rejects.toBeInstanceOf(KernelServiceError);
    const status = await h.service.status(USER);
    expect(status.state === 'ACTIVE' && status.consecutiveFailures).toBe(1);
  });
});

describe('KernelVaultService — catégories à code propre', () => {
  it('une catégorie à code propre ne livre sa clé qu’à son ouverture, et n’avance pas le compteur du coffre', async () => {
    const h = harness();
    await h.create('483920');
    const opened = await h.attempt('483920');
    if (!opened.ok) throw new Error('vault should open');
    const session = opened.grant.sessionToken;

    // Active un code propre sur IMAGE.
    const reg = opaque.client.startRegistration({ password: 'photos-42' });
    const { registrationResponse } = await h.service.startCodeChange(USER, session, 'IMAGE', reg.registrationRequest);
    const fin = opaque.client.finishRegistration({ password: 'photos-42', registrationResponse, clientRegistrationState: reg.clientRegistrationState, identifiers, keyStretching: 'memory-constrained' });
    await h.service.finishCodeChange(USER, session, { target: 'IMAGE', mode: 'OWN_CODE', registrationRecord: fin.registrationRecord, wrappedKey: sealedKey('wrapped-IMAGE-own') });

    const reopened = await h.attempt('483920');
    if (!reopened.ok) throw new Error('vault should open');
    const image = reopened.grant.categories.find((c) => c.category === 'IMAGE');
    expect(image).toEqual({ category: 'IMAGE', mode: 'OWN_CODE', wrappedKey: null });

    // Lister IMAGE sans avoir ouvert la catégorie : refusé.
    await expect(h.service.listItems(USER, reopened.grant.sessionToken, 'IMAGE', null, 10)).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });

    // Un échec sur la catégorie ne compte pas : seul le code du Kernel avance l'échelle (#26902).
    await h.attempt('wrong', 'IMAGE', reopened.grant.sessionToken);
    const status = await h.service.status(USER);
    expect(status.state === 'ACTIVE' && status.consecutiveFailures).toBe(0);

    const cat = await h.attempt('photos-42', 'IMAGE', reopened.grant.sessionToken);
    expect(cat.ok && cat.grant.categories).toEqual([{ category: 'IMAGE', mode: 'OWN_CODE', wrappedKey: sealedKey('wrapped-IMAGE-own'), recoverable: false }]);
    await expect(h.service.listItems(USER, reopened.grant.sessionToken, 'IMAGE', null, 10)).resolves.toMatchObject({ items: [] });
  });
});

describe('KernelVaultService — éléments et destruction', () => {
  it('dépôt idempotent, commit après les parts, taille arrondie au palier, balayage à la destruction', async () => {
    const h = harness();
    await h.create('483920');
    const opened = await h.attempt('483920');
    if (!opened.ok) throw new Error('open');
    const s = opened.grant.sessionToken;
    const input = { clientItemId: 'c1', category: 'DOCUMENT', encryptedManifest: 'm', wrappedDek: sealedKey('d'), cipherSize: 7_500_000, partCount: 2 };
    const a = await h.service.createItem(USER, s, input);
    const b = await h.service.createItem(USER, s, input);
    expect(b.id).toBe(a.id);
    expect(a.cipherSize).toBe(8 * 1024 * 1024);
    await expect(h.service.commitItem(USER, s, a.id, async () => false)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await h.service.commitItem(USER, s, a.id, async () => true);
    const page = await h.service.listItems(USER, s, 'DOCUMENT', null, 10);
    expect(page.items.map((i: { id: string }) => i.id)).toEqual([a.id]);

    await h.service.destroy(USER, 'USER_REQUEST', null);
    expect(h.removed).toEqual([`kernel/${a.vaultId}/${a.id}/0`, `kernel/${a.vaultId}/${a.id}/1`]);
    expect(h.prisma.kernelItem.rows).toHaveLength(0);
    expect(h.prisma.kernelSession.rows).toHaveLength(0);
    await expect(h.service.listItems(USER, s, 'DOCUMENT', null, 10)).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
  });

  it('un nouvel essai après une validation dont la réponse s’est perdue retrouve l’élément VALIDÉ, sans en créer un second', async () => {
    const h = harness();
    await h.create('483920');
    const opened = await h.attempt('483920');
    if (!opened.ok) throw new Error('open');
    const s = opened.grant.sessionToken;
    const first = { clientItemId: 'c-stable', category: 'IMAGE', encryptedManifest: 'm1', wrappedDek: sealedKey('d1'), cipherSize: 1_000, partCount: 1 };
    const created = await h.service.createItem(USER, s, first);
    await h.service.commitItem(USER, s, created.id, async () => true);

    const retry = await h.service.createItem(USER, s, { ...first, encryptedManifest: 'm2', wrappedDek: sealedKey('d2') });
    expect(retry.id).toBe(created.id);
    expect(retry.state).toBe('COMMITTED');
    expect(retry.wrappedDek).toBe(sealedKey('d1'));
    expect(h.prisma.kernelItem.rows).toHaveLength(1);
  });

  async function withAPhoto() {
    const h = harness();
    await h.create('483920');
    const opened = await h.attempt('483920');
    if (!opened.ok) throw new Error('open');
    const s = opened.grant.sessionToken;
    const photo = { clientItemId: 'c-photo', category: 'IMAGE', encryptedManifest: 'm', wrappedDek: sealedKey('d'), cipherSize: 7_500_000, partCount: 2 };
    const { id } = await h.service.createItem(USER, s, photo);
    await h.service.commitItem(USER, s, id, async () => true);
    return { h, s, id };
  }

  it('un élément supprimé n’est plus servi dès que ses fichiers commencent à partir', async () => {
    const { h, s, id } = await withAPhoto();
    const served: number[] = [];
    h.onRemoval(async () => { served.push(h.prisma.kernelItem.rows.length); });
    await h.service.deleteItem(USER, s, id);
    expect(served).toEqual([0]);
    expect(h.removed).toHaveLength(2);
    await expect(h.service.deleteItem(USER, s, id)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('une suppression que la base refuse garde l’élément entier, fichiers compris', async () => {
    const { h, s, id } = await withAPhoto();
    const refuse = async () => { throw new Error('coupure'); };
    Object.assign(h.prisma.kernelItem, { delete: refuse, deleteMany: refuse });
    await expect(h.service.deleteItem(USER, s, id)).rejects.toThrow('coupure');
    expect(h.removed).toEqual([]);
    expect(h.prisma.kernelItem.rows).toHaveLength(1);
  });

  it('le lien du courriel ne détruit que pour le compte propriétaire, une seule fois', async () => {
    const h = harness();
    await h.create('483920');
    for (let i = 0; i < 3; i++) await h.attempt(`bad${i}`);
    h.advance(HOUR);
    for (let i = 0; i < 2; i++) await h.attempt(`bad${i}`);
    const token = h.alerts.find((a) => a.email === 'offer-destroy')!.destroyToken!;
    await expect(h.service.destroyWithEmailToken('bbbbbbbbbbbbbbbbbbbbbbbb', token, null)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await h.service.destroyWithEmailToken(USER, token, null);
    expect((await h.service.status(USER)).state).toBe('DESTROYED');
    await expect(h.service.destroyWithEmailToken(USER, token, null)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('un coffre détruit se recrée vide, dans une nouvelle époque', async () => {
    const h = harness();
    await h.create('483920');
    await h.service.destroy(USER, 'USER_REQUEST', null);
    await h.create('777333');
    const status = await h.service.status(USER);
    expect(status.state === 'ACTIVE' && status.epoch).toBe(2);
    expect((await h.attempt('483920')).ok).toBe(false);
    expect((await h.attempt('777333')).ok).toBe(true);
  });
});

describe('KernelVaultService — recréer n’efface jamais un coffre actif (#26091)', () => {
  it('un setup/start resté en suspens pendant qu’un autre appareil recrée le coffre ne le remet pas à zéro', async () => {
    const h = harness();
    await h.create('483920');
    await h.service.destroy(USER, 'USER_REQUEST', null);
    const read = h.prisma.kernelVault.findUnique;
    h.prisma.kernelVault.findUnique = async (args: unknown) => {
      const stale = await read(args);
      h.prisma.kernelVault.findUnique = read;
      await h.create('777333');
      return stale;
    };
    const late = opaque.client.startRegistration({ password: '111222' });
    await expect(h.service.startSetup(USER, late.registrationRequest)).rejects.toMatchObject({ code: 'VAULT_EXISTS' });
    expect((await h.attempt('777333')).ok).toBe(true);
  });
});

describe('KernelVaultService — l’origine de l’écho kernel:state (#22450)', () => {
  const ORIGIN = 'Zk3pQ9vXbT2mL8rW5sYa1c';

  it('la création rend dans kernel:state l’origine que le client a envoyée', async () => {
    const h = harness();
    const start = opaque.client.startRegistration({ password: '483920' });
    const { registrationResponse } = await h.service.startSetup(USER, start.registrationRequest);
    const finish = opaque.client.finishRegistration({
      password: '483920', registrationResponse, clientRegistrationState: start.clientRegistrationState, identifiers, keyStretching: 'memory-constrained',
    });
    await h.service.finishSetup(USER, {
      registrationRecord: finish.registrationRecord,
      wrappedMasterKey: sealedKey('wrapped-mk'),
      categories: KERNEL_CATEGORIES.map((category) => ({ category, wrappedKey: sealedKey(`wrapped-${category}`) })),
      origin: ORIGIN,
    });
    expect(h.states.at(-1)).toBe('created');
    expect(h.origins.at(-1)).toBe(ORIGIN);
  });

  it('le code propre d’un dossier rend l’origine ; sans origine, l’événement n’en porte aucune', async () => {
    const h = harness();
    await h.create('483920');
    expect(h.origins.at(-1)).toBeUndefined();
    const opened = await h.attempt('483920');
    if (!opened.ok) throw new Error('vault should open');
    const reg = opaque.client.startRegistration({ password: 'photos-42' });
    const { registrationResponse } = await h.service.startCodeChange(USER, opened.grant.sessionToken, 'IMAGE', reg.registrationRequest);
    const fin = opaque.client.finishRegistration({ password: 'photos-42', registrationResponse, clientRegistrationState: reg.clientRegistrationState, identifiers, keyStretching: 'memory-constrained' });
    await h.service.finishCodeChange(USER, opened.grant.sessionToken, { target: 'IMAGE', mode: 'OWN_CODE', registrationRecord: fin.registrationRecord, wrappedKey: sealedKey('w'), origin: ORIGIN });
    expect(h.states.at(-1)).toBe('category-code-changed');
    expect(h.origins.at(-1)).toBe(ORIGIN);
  });

  it('une origine mal formée n’est jamais rediffusée', async () => {
    const h = harness();
    const start = opaque.client.startRegistration({ password: '483920' });
    const { registrationResponse } = await h.service.startSetup(USER, start.registrationRequest);
    const finish = opaque.client.finishRegistration({
      password: '483920', registrationResponse, clientRegistrationState: start.clientRegistrationState, identifiers, keyStretching: 'memory-constrained',
    });
    await h.service.finishSetup(USER, {
      registrationRecord: finish.registrationRecord,
      wrappedMasterKey: sealedKey('wrapped-mk'),
      categories: KERNEL_CATEGORIES.map((category) => ({ category, wrappedKey: sealedKey(`wrapped-${category}`) })),
      origin: '<script>' + 'x'.repeat(200),
    });
    expect(h.origins.at(-1)).toBeUndefined();
  });
});
