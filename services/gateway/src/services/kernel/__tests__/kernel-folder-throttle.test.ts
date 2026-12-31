/** Le frein des codes de dossier (#26902) : il borne les essais d'un dossier et ne touche jamais au Kernel. */
import * as opaque from '@serenity-kit/opaque';
import { KERNEL_FOLDER_TRIES_PER_HOUR } from '../kernel-folder-throttle';
import { KERNEL_OPAQUE_SERVER_IDENTIFIER } from '../KernelOpaqueServer';
import { caller, kernelApp } from './kernel-deposit-world';
import { FOLDER_CODE, KERNEL_CODE, USER, folderWorld } from './kernel-folder-world';

jest.setTimeout(120_000);

const routed = async (redis: unknown = null) => {
  const w = await folderWorld();
  await w.pose(w.session, 'IMAGE');
  const { app } = await kernelApp({ prisma: w.prisma, redis, store: {} as never, opaque: w.server, now: w.now });
  const call = caller(app);
  const start = (target: string, code: string, session: string | null = w.session) => {
    const login = opaque.client.startLogin({ password: code });
    return call('POST', '/kernel/unlock/start', { user: USER, session, body: { target, startLoginRequest: login.startLoginRequest } }).then((answer) => ({ ...answer, login }));
  };
  const abort = (loginId: string) => call('POST', '/kernel/unlock/abort', { user: USER, session: w.session, body: { loginId } });
  const wrong = async (target = 'IMAGE') => {
    const started = await start(target, 'faux');
    if (started.status === 200) await abort(started.data.loginId);
    return started;
  };
  const open = async (target: string, code: string) => {
    const { login, data } = await start(target, code);
    const done = opaque.client.finishLogin({ password: code, loginResponse: data.loginResponse, clientLoginState: login.clientLoginState, identifiers: { server: KERNEL_OPAQUE_SERVER_IDENTIFIER }, keyStretching: 'memory-constrained' });
    return done ? call('POST', '/kernel/unlock/finish', { user: USER, session: w.session, body: { loginId: data.loginId, finishLoginRequest: done.finishLoginRequest } }) : null;
  };
  const exhaust = async () => { for (let n = 0; n < KERNEL_FOLDER_TRIES_PER_HOUR; n += 1) expect((await wrong()).status).toBe(200); };
  return { w, start, wrong, open, exhaust };
};

it('au-delà du nombre d’essais, un dossier attend ; le Kernel s’ouvre toujours et son compteur n’a pas bougé', async () => {
  const h = await routed();
  await h.exhaust();
  const refused = await h.start('IMAGE', FOLDER_CODE);
  expect([refused.status, refused.code, refused.json.reason]).toEqual([409, 'KERNEL_ATTEMPT_IN_PROGRESS', 'folder-tries']);
  expect(Date.parse(refused.json.retryAt)).toBeGreaterThan(Date.now());
  expect(h.w.ledger()).toMatchObject({ consecutiveFailures: 0, pendingLoginId: null });
  expect(h.w.ledger().lockedUntil ?? null).toBeNull();
  expect((await h.open('VAULT', KERNEL_CODE))?.status).toBe(200);
});

it('le bon code rend sa place : ouvrir ses dossiers toute la journée ne fait jamais attendre', async () => {
  const h = await routed();
  for (let n = 0; n < KERNEL_FOLDER_TRIES_PER_HOUR + 3; n += 1) expect((await h.open('IMAGE', FOLDER_CODE))?.status).toBe(200);
});

it('un essai qui n’a pas commencé ne prend aucune place', async () => {
  const h = await routed();
  for (let n = 0; n < KERNEL_FOLDER_TRIES_PER_HOUR + 3; n += 1) expect((await h.start('IMAGE', FOLDER_CODE, null)).code).toBe('KERNEL_SESSION_REQUIRED');
  expect((await h.open('IMAGE', FOLDER_CODE))?.status).toBe(200);
});

it('un compteur illisible fait redemander un dossier, jamais le Kernel', async () => {
  const mute = { incr() { return this; }, pttl() { return this; }, exec: async () => { throw new Error('redis muet'); } };
  const h = await routed({ pipeline: () => mute });
  expect([(await h.start('IMAGE', FOLDER_CODE)).code]).toEqual(['KERNEL_UNAVAILABLE']);
  expect((await h.start('VAULT', KERNEL_CODE)).status).toBe(200);
});
