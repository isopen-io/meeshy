import { describe, expect, test } from 'bun:test';
import * as opaque from '@serenity-kit/opaque';

import { failureOf } from '@/test-support/kernel-bench';

import { KernelOpaqueFailed, answerOpaque, createKernelOpaque, type KernelOpaqueWorker } from './opaque-port';
import type { KernelOpaqueReply } from './kernel-opaque';
import { opaqueEngine } from './opaque-engine';

const identifiers = { server: 'meeshy-kernel' };
const userIdentifier = 'credential';

async function register(code: string) {
  await opaque.ready;
  const serverSetup = opaque.server.createSetup();
  const started = await opaqueEngine.startRegistration(code);
  const { registrationResponse } = opaque.server.createRegistrationResponse({ serverSetup, userIdentifier, registrationRequest: started.request });
  return { serverSetup, started, ...(await opaqueEngine.finishRegistration(code, started.state, registrationResponse)) };
}

/** Une réponse valide à la demande de quelqu'un d'autre : la même fixture que les témoins iOS et Rust. */
const FOREIGN =
  'BgPse4V-n0GcvgFLYut8prkKVyilAZyUAMJ9vBlqFgOiSaPhXLX6CTAjfbN1lwLvNV2-LMNACWFvnObkXc1EwmszjhRSNz7VRP5QarinssukTI-ZVY3UcWg65ZEpbmRY_fnuMeB7SCxcGm96GCcuqtTaI0zDhUmHGjCfJb3ESsTLqCYvine8Fpd90NdoDnpRU6DsZnvLK_XTDT3djq_8JzO_xuP01x25mkVyah0F9MZl6O97EAtDlZhGsZhzityKshoH_0LBG-x_LZm7WjAxdEN-TJTr0g3qrc39ScB8_UEaDt6669iVEzm_TpN9G5CJCmbi-lrpi9zCwGJXdOfETdijdsnotPrWJyyAzVUdRmslgBwrJaVuKvexQBby_WXJXoBJvkDXkfd66MznaUrj5bEkYpuMX1oc508imZmhBSE';

describe('OPAQUE du web', () => {
  test('les messages ont la taille que la passerelle exige, et le même code rend la même export_key', async () => {
    const { serverSetup, started, record, exportKey } = await register('correct-horse-7');
    const login = await opaqueEngine.startLogin('correct-horse-7');
    const { loginResponse, serverLoginState } = opaque.server.startLogin({ serverSetup, userIdentifier, registrationRecord: record, startLoginRequest: login.request, identifiers });
    const done = await opaqueEngine.finishLogin('correct-horse-7', login.state, loginResponse);
    expect([started.request, record, login.request, done?.finishRequest ?? ''].map((message) => message.length)).toEqual([43, 256, 128, 86]);
    expect(done?.exportKey).toEqual(exportKey);
    expect(exportKey.length).toBe(64);
    expect(() => opaque.server.finishLogin({ serverLoginState, finishLoginRequest: done?.finishRequest ?? '', identifiers })).not.toThrow();
  });

  test('un code faux rend `null` ; une réponse à une autre demande aussi', async () => {
    const { serverSetup, record } = await register('correct-horse-7');
    const login = await opaqueEngine.startLogin('correct-horse-8');
    const { loginResponse } = opaque.server.startLogin({ serverSetup, userIdentifier, registrationRecord: record, startLoginRequest: login.request, identifiers });
    expect(await opaqueEngine.finishLogin('correct-horse-8', login.state, loginResponse)).toBeNull();
    const other = await opaqueEngine.startLogin('correct-horse-7');
    expect(await opaqueEngine.finishLogin('correct-horse-7', other.state, FOREIGN)).toBeNull();
  });

  test('une réponse malformée lève : jamais un essai compté', async () => {
    const login = await opaqueEngine.startLogin('correct-horse-7');
    expect(await failureOf(opaqueEngine.finishLogin('correct-horse-7', login.state, 'A'.repeat(428)))).toBeDefined();
    expect(await failureOf(opaqueEngine.finishLogin('correct-horse-7', login.state, 'A'.repeat(428)))).not.toBeNull();
  });

  test("l'identité du serveur et l'étirement font partie du contrat : un autre réglage refuse un code juste", async () => {
    const { serverSetup, record } = await register('correct-horse-7');
    const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ password: 'correct-horse-7' });
    const { loginResponse } = opaque.server.startLogin({ serverSetup, userIdentifier, registrationRecord: record, startLoginRequest, identifiers });
    const base = { clientLoginState, loginResponse, password: 'correct-horse-7' };
    const argon2id = { 'argon2id-custom': { iterations: 3, memory: 65_536, parallelism: 4 } };
    expect(opaque.client.finishLogin({ ...base, identifiers, keyStretching: argon2id })).toBeDefined();
    expect(opaque.client.finishLogin({ ...base, keyStretching: 'memory-constrained' })).toBeUndefined();
    expect(opaque.client.finishLogin({ ...base, identifiers, keyStretching: { 'argon2id-custom': { iterations: 2, memory: 65_536, parallelism: 4 } } })).toBeUndefined();
  });
});

describe('le Worker OPAQUE', () => {
  const fakeWorker = (respond: boolean) => {
    const listeners: ((event: { readonly data: KernelOpaqueReply }) => void)[] = [];
    const failures: (() => void)[] = [];
    let terminated = 0;
    const worker: KernelOpaqueWorker = {
      postMessage: (request) => {
        if (respond) void answerOpaque(opaqueEngine, request).then((data) => listeners.forEach((listener) => listener({ data })));
      },
      addEventListener: (type: string, listener: never) => void (type === 'message' ? listeners : failures).push(listener),
      terminate: () => {
        terminated += 1;
      },
    };
    return { worker, terminated: () => terminated, die: () => failures.forEach((fail) => fail()) };
  };

  test("rien ne se charge avant le premier code, et l'échange traverse le Worker", async () => {
    const { worker } = fakeWorker(true);
    let opened = 0;
    const client = createKernelOpaque(() => {
      opened += 1;
      return worker;
    });
    expect(opened).toBe(0);
    expect((await client.startLogin('abc')).request.length).toBe(128);
    await client.startLogin('abc');
    expect(opened).toBe(1);
  });

  test('un échec ne cite jamais le code', async () => {
    const client = createKernelOpaque(() => fakeWorker(true).worker);
    const failure = await client.finishLogin('mon-code-secret', 'x', 'y').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(KernelOpaqueFailed);
    expect(String(failure)).not.toContain('secret');
  });

  test('fermer termine le Worker et rejette ce qui attendait ; un Worker mort aussi', async () => {
    const first = fakeWorker(false);
    const client = createKernelOpaque(() => first.worker);
    const waiting = client.startLogin('abc').catch((error: unknown) => error);
    client.close();
    expect(await waiting).toBeInstanceOf(KernelOpaqueFailed);
    expect(first.terminated()).toBe(1);

    const second = fakeWorker(false);
    const other = createKernelOpaque(() => second.worker);
    const pending = other.startLogin('abc').catch((error: unknown) => error);
    second.die();
    expect(await pending).toBeInstanceOf(KernelOpaqueFailed);
  });
});
