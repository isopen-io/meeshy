import { describe, expect, test } from 'bun:test';

import { idleUpload } from '@/lib/media/idle-upload';
import { createFakeKernelGateway } from '@/test-support/fake-kernel-gateway';
import { FakeXhr } from '@/test-support/fake-xhr';

import { createKernelAvailability, KERNEL_ABSENCE_MS } from './kernel-availability';
import { createKernelOpenings } from './kernel-openings';
import { isRouteAbsent, KernelRefused, mayHaveBeenApplied, refusalOf } from './kernel-refusal';
import { createKernelService } from './kernel-service';
import { createKernelTransport } from './kernel-transport';
import { decodeStatus, KernelUnreadable } from './kernel-wire';

const refusal = (promise: Promise<unknown>) => promise.then(() => null, (error: unknown) => (error instanceof KernelRefused ? error.refusal : error));

describe('les refus du Kernel', () => {
  const refused = [
    [401, { code: 'KERNEL_WRONG_CODE' }, 'account-expired'],
    [503, { code: 'KERNEL_UNAVAILABLE' }, 'unavailable'],
    [404, { code: 'KERNEL_NO_VAULT' }, 'no-vault'],
    [409, { code: 'KERNEL_VAULT_EXISTS' }, 'exists'],
    [410, {}, 'destroyed'],
    [423, {}, 'locked'],
    [403, { code: 'KERNEL_SESSION_REQUIRED' }, 'session-required'],
    [409, { code: 'KERNEL_QUOTA_EXCEEDED' }, 'full'],
    [400, { code: 'INVALID_PASSWORD' }, 'password'],
    [400, { code: 'PASSWORD_NOT_SET' }, 'password-not-set'],
    [429, { code: 'KERNEL_TOO_MANY_CODE_CHANGES' }, 'too-many-code-changes'],
    [400, {}, 'invalid'],
    [500, {}, 'server'],
    [429, {}, 'server'],
  ] as const;
  for (const [status, body, kind] of refused) {
    test(`${String(status)} ${JSON.stringify(body)} ⇒ ${kind}`, () => {
      expect(refusalOf(status, body, { erasing: false }).kind).toBe(kind);
    });
  }

  test('un 429 sans code, en effaçant, parle du mot de passe', () => {
    expect(refusalOf(429, {}, { erasing: true }).kind).toBe('too-many-attempts');
  });

  test('un code faux rend le compteur RÉEL de la passerelle', () => {
    const body = { code: 'KERNEL_WRONG_CODE', consecutiveFailures: 2, lockedUntil: null, destroyed: false, attemptsBeforeNextConsequence: 1, nextFailureDestroys: false };
    expect(refusalOf(400, body, { erasing: false })).toEqual({
      kind: 'wrong-code',
      failure: { consecutiveFailures: 2, lockedUntil: null, destroyed: false, attemptsBeforeNextConsequence: 1, nextFailureDestroys: false },
    });
  });

  test('seul un vrai refus prouve que rien n’a été créé', () => {
    expect(mayHaveBeenApplied(new KernelRefused({ kind: 'unreachable' }))).toBe(true);
    expect(mayHaveBeenApplied(new KernelRefused({ kind: 'server', status: 502 }))).toBe(true);
    expect(mayHaveBeenApplied(new KernelUnreadable())).toBe(true);
    expect(mayHaveBeenApplied(new KernelRefused({ kind: 'invalid' }))).toBe(false);
  });
});

describe('une passerelle sans Kernel (#22601)', () => {
  test("le 404 de ROUTE se retient et ne se redemande pas ; il expire après six heures", async () => {
    const gateway = await createFakeKernelGateway({ served: false });
    let now = 0;
    const service = createKernelService({ transport: gateway.transport, availability: createKernelAvailability(() => now) });
    expect(await refusal(service.status())).toEqual({ kind: 'unavailable' });
    expect(await refusal(service.status())).toEqual({ kind: 'unavailable' });
    expect(gateway.seen.length).toBe(1);
    now = KERNEL_ABSENCE_MS;
    await refusal(service.status());
    expect(gateway.seen.length).toBe(2);
  });

  test('le 404 d’un coffre absent, une panne ou le hors-ligne n’apprennent rien', async () => {
    expect(isRouteAbsent(404, { success: false, code: 'KERNEL_NO_VAULT' })).toBe(false);
    const gateway = await createFakeKernelGateway();
    const service = createKernelService({ transport: gateway.transport });
    gateway.answer('/api/v1/me/kernel', () => gateway.refuse(500, 'X'));
    expect(await refusal(service.status())).toEqual({ kind: 'server', status: 500 });
    gateway.restore();
    expect((await service.status()).state).toBe('NONE');
  });

  test('un essai de code dont la route est absente rend `null`, une panne non', async () => {
    const gateway = await createFakeKernelGateway({ knowsTrial: false });
    const service = createKernelService({ transport: gateway.transport });
    const proposal = { registrationRecord: 'r', wrappedMasterKey: 'w', categories: [], epoch: 1, codeKind: 'digits' } as const;
    expect(await service.setupTrial(proposal, 'x')).toBeNull();
    gateway.answer('/api/v1/me/kernel/setup/trial', () => gateway.refuse(503, 'KERNEL_UNAVAILABLE'));
    expect(await refusal(service.setupTrial(proposal, 'x'))).toEqual({ kind: 'unavailable' });
  });

  test('une passerelle qui a déjà répondu à un essai ne peut plus prétendre l’ignorer', async () => {
    const availability = createKernelAvailability();
    let isRouteThere = true;
    const absent = { statusCode: 404, error: 'Not Found', message: 'Route POST:/x not found' };
    const service = createKernelService({
      availability,
      transport: async () => (isRouteThere ? { status: 200, body: new TextEncoder().encode(JSON.stringify({ data: { wrappedKey: 'k', loginResponse: 'l', trialToken: 't', categories: [] } })) } : { status: 404, body: new TextEncoder().encode(JSON.stringify(absent)) }),
    });
    const proposal = { registrationRecord: 'r', wrappedMasterKey: 'k', categories: [], epoch: 1, codeKind: 'digits' as const };
    await service.setupTrial(proposal, 'x');
    isRouteThere = false;
    expect(await refusal(service.setupTrial(proposal, 'x'))).toEqual({ kind: 'server', status: 404 });
  });
});

describe('la première ouverture depuis le chargement (#22782)', () => {
  test('dite une fois, et rendue si elle échoue', async () => {
    const openings = createKernelOpenings();
    const firsts: boolean[] = [];
    await openings.opening('u:1', async (first) => { firsts.push(first); throw new Error('non'); }).catch(() => undefined);
    await openings.opening('u:1', async (first) => void firsts.push(first));
    await openings.opening('u:1', async (first) => void firsts.push(first));
    expect(firsts).toEqual([true, true, false]);
  });

  test('chaque compte a la sienne', async () => {
    const openings = createKernelOpenings();
    const firsts: boolean[] = [];
    for (const account of ['u:1', 'u:2', 'u:2', 'u:1']) await openings.opening(account, async (first) => void firsts.push(first));
    expect(firsts).toEqual([true, true, false, false]);
  });

  test('une première échouée après la réussite d’une autre ne se rend pas : elle refermerait sa session', async () => {
    const openings = createKernelOpenings();
    const firsts: boolean[] = [];
    let fail = (_: Error): void => undefined;
    const slow = openings.opening('u:1', (first) => { firsts.push(first); return new Promise((_, reject) => { fail = reject; }); }).catch(() => undefined);
    await openings.opening('u:1', async (first) => void firsts.push(first));
    fail(new Error('non'));
    await slow;
    await openings.opening('u:1', async (first) => void firsts.push(first));
    expect(firsts).toEqual([true, false, false]);
  });
});

describe('l’état servi', () => {
  test('la forme du code absente garde la bascule ; un dossier inconnu ne rend pas l’état illisible', () => {
    const status = decodeStatus({ state: 'ACTIVE', ready: true, categories: [{ category: 'IMAGE', mode: 'OWN_CODE', itemCount: 3 }, { category: 'HOLOGRAM' }] });
    expect(status.codeKind).toBeNull();
    expect(status.categories).toEqual([{ category: 'IMAGE', mode: 'OWN_CODE', itemCount: 3, recoverable: null }]);
    expect(decodeStatus({ state: 'ACTIVE', codeKind: 'digits' }).codeKind).toBe('digits');
  });

  test('un état inconnu est illisible, jamais deviné', () => {
    expect(() => decodeStatus({ state: 'FROZEN' })).toThrow('unreadable');
  });
});

describe('le transport du Kernel', () => {
  const token = { kind: 'registered', token: 'jwt' } as const;
  const call = (init: RequestInit | undefined) => new Headers(init?.headers);

  test('rien ne se met en cache, et la session du coffre voyage à côté de celle du compte', async () => {
    const calls: RequestInit[] = [];
    const send = createKernelTransport({ base: '', credential: () => token, identity: () => 'u:1', fetchImpl: (async (_url: unknown, init?: RequestInit) => { calls.push(init ?? {}); return new Response('{}'); }) as typeof fetch });
    await send({ method: 'POST', path: '/x', json: { a: 1 }, session: 's1' });
    expect(calls[0]?.cache).toBe('no-store');
    expect(call(calls[0]).get('authorization')).toBe('Bearer jwt');
    expect(call(calls[0]).get('x-kernel-session')).toBe('s1');
    expect(call(calls[0]).get('x-kernel-deposits')).toBe('1');
    expect(call(calls[0]).get('x-kernel-deposit')).toBeNull();
  });

  test('une réponse arrivée sous un autre compte ne se rend jamais', async () => {
    let who = 'u:1';
    const send = createKernelTransport({ base: '', credential: () => token, identity: () => who, fetchImpl: (async () => { who = 'u:2'; return new Response('{}'); }) as unknown as typeof fetch });
    expect(await refusal(send({ method: 'GET', path: '/x' }))).toEqual({ kind: 'account-expired' });
  });

  test('un 401 vaut un renouvellement et un seul rejeu', async () => {
    let calls = 0;
    const send = createKernelTransport({
      base: '',
      credential: () => token,
      identity: () => 'u:1',
      renewal: { isDue: () => false, ensureFresh: async () => undefined, renewAfterRefusal: async () => 'renewed' },
      fetchImpl: (async () => new Response('{}', { status: ++calls === 1 ? 401 : 200 })) as unknown as typeof fetch,
    });
    expect((await send({ method: 'GET', path: '/x' })).status).toBe(200);
    expect(calls).toBe(2);
  });

  test('une part monte par la voie qui dit ses octets, avec les mêmes en-têtes ; le reste, par `fetch` (#26492)', async () => {
    const seen: (readonly [string, string])[] = [];
    const send = createKernelTransport({
      base: 'https://gate',
      credential: () => token,
      identity: () => 'u:1',
      fetchImpl: (async (url: unknown) => (seen.push(['fetch', String(url)]), new Response('{}'))) as unknown as typeof fetch,
      upload: async (url, { method, headers, body }) => {
        seen.push(['upload', url]);
        expect([method, headers?.Authorization, headers?.['X-Kernel-Session'], headers?.['Content-Type'], body]).toEqual(['PUT', 'Bearer jwt', 's1', 'application/octet-stream', bytes]);
        return new Response('{"data":{}}');
      },
    });
    const bytes = new Uint8Array([1, 2, 3]);
    await send({ method: 'POST', path: '/items', json: {} });
    expect((await send({ method: 'PUT', path: '/items/i/parts/0', bytes, session: 's1' })).status).toBe(200);
    await send({ method: 'GET', path: '/items/i/parts/0' });
    expect(seen).toEqual([['fetch', 'https://gate/items'], ['upload', 'https://gate/items/i/parts/0'], ['fetch', 'https://gate/items/i/parts/0']]);
  });

  test('une part figée se dit comme un réseau absent (#26492)', async () => {
    const send = createKernelTransport({ base: '', credential: () => token, identity: () => 'u:1', upload: (url, init) => idleUpload(20, url, init, () => new FakeXhr()) });
    expect(await refusal(send({ method: 'PUT', path: '/p', bytes: new Uint8Array(1) }))).toEqual({ kind: 'unreachable' });
  });

  test('sans réseau, le refus le dit sans citer la demande', async () => {
    const send = createKernelTransport({ base: '', credential: () => token, identity: () => 'u:1', fetchImpl: (async () => { throw new TypeError('secret'); }) as unknown as typeof fetch });
    expect(await refusal(send({ method: 'GET', path: '/x' }))).toEqual({ kind: 'unreachable' });
  });
});
