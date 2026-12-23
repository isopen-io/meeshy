/**
 * My Kernel — l'origine de l'écho `kernel:state` (#22450), de la ROUTE à la
 * CHARGE socket. `KernelVaultService.test.ts` prouve que le service rediffuse
 * l'origine qu'on lui donne ; ce fichier prouve qu'elle lui ARRIVE depuis le
 * corps HTTP et qu'elle REPART dans l'événement. Sans ces deux maillons, chaque
 * appareil se reverrouillerait en silence après sa propre action.
 */
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import * as opaque from '@serenity-kit/opaque';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import kernelMeRoutes from '../../../routes/me/kernel';
import { KERNEL_CATEGORIES, type KernelSideEffects } from '../KernelVaultService';
import { serenityKernelOpaqueServer, KERNEL_OPAQUE_SERVER_IDENTIFIER } from '../KernelOpaqueServer';
import { processKernelEffects } from '../kernel-effects';
import type { MediaObjectStore } from '../../storage/objects/MediaObjectStore';
import { fakeKernelPrisma } from './kernel-fake-prisma';
import { sealedKey } from './kernel-sealed-fixtures';
import { broadcastToUser } from '../../../utils/socket-broadcast';

jest.mock('../../../utils/socket-broadcast', () => ({ broadcastToUser: jest.fn() }));
jest.setTimeout(120_000);

const USER = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const ORIGIN = 'Qm9uam91ci1vcmlnaW5lMQ';
const identifiers = { server: KERNEL_OPAQUE_SERVER_IDENTIFIER };
const unusedStore = {} as unknown as MediaObjectStore;

let serverSetup: string;
beforeAll(async () => {
  await opaque.ready;
  serverSetup = opaque.server.createSetup();
});

type Emitted = { reason: string; origin: string | undefined };

async function app(): Promise<{ app: FastifyInstance; emitted: Emitted[] }> {
  const emitted: Emitted[] = [];
  const effects: KernelSideEffects = {
    async sendAlert() {},
    async recordSecurityEvent() {},
    emitState(_user, reason, _epoch, origin) { emitted.push({ reason, origin }); },
    async removeBlobs() {},
  };
  const instance = Fastify();
  instance.decorate('prisma', fakeKernelPrisma() as never);
  instance.decorate('authenticate', async (request: FastifyRequest) => {
    Object.assign(request, { authContext: { isAuthenticated: true, registeredUser: { id: USER } } });
  });
  await instance.register(kernelMeRoutes, { opaque: serenityKernelOpaqueServer(serverSetup), effects, store: unusedStore });
  await instance.ready();
  return { app: instance, emitted };
}

async function createThroughTheRoutes(instance: FastifyInstance, origin: unknown) {
  const code = 'soleil42mer';
  const start = opaque.client.startRegistration({ password: code });
  const started = await instance.inject({
    method: 'POST', url: '/kernel/setup/start', payload: { registrationRequest: start.registrationRequest },
  });
  expect(started.statusCode).toBe(200);
  const finish = opaque.client.finishRegistration({
    password: code,
    registrationResponse: started.json().data.registrationResponse,
    clientRegistrationState: start.clientRegistrationState,
    identifiers,
    keyStretching: 'memory-constrained',
  });
  const finished = await instance.inject({
    method: 'POST',
    url: '/kernel/setup/finish',
    payload: {
      registrationRecord: finish.registrationRecord,
      wrappedMasterKey: sealedKey('wrapped-mk'),
      categories: KERNEL_CATEGORIES.map((category) => ({ category, wrappedKey: sealedKey(`wrapped-${category}`) })),
      ...(origin === undefined ? {} : { origin }),
    },
  });
  expect(finished.statusCode).toBe(200);
  return finished.json().data.sessionToken as string;
}

describe('kernel:state — l’origine passe du corps HTTP à l’événement', () => {
  it('POST /kernel/setup/finish remet au service l’origine du corps', async () => {
    const { app: instance, emitted } = await app();

    await createThroughTheRoutes(instance, ORIGIN);

    expect(emitted).toEqual([{ reason: 'created', origin: ORIGIN }]);
    await instance.close();
  });

  it('sans origine dans le corps, l’événement n’en porte aucune', async () => {
    const { app: instance, emitted } = await app();

    await createThroughTheRoutes(instance, undefined);

    expect(emitted).toEqual([{ reason: 'created', origin: undefined }]);
    await instance.close();
  });

  it('POST /kernel/code/finish remet au service l’origine du corps', async () => {
    const { app: instance, emitted } = await app();
    const session = await createThroughTheRoutes(instance, undefined);
    const own = opaque.client.startRegistration({ password: '482913' });
    const started = await instance.inject({
      method: 'POST', url: '/kernel/code/start', headers: { 'x-kernel-session': session },
      payload: { target: 'IMAGE', registrationRequest: own.registrationRequest },
    });
    expect(started.statusCode).toBe(200);
    const fin = opaque.client.finishRegistration({
      password: '482913',
      registrationResponse: started.json().data.registrationResponse,
      clientRegistrationState: own.clientRegistrationState,
      identifiers,
      keyStretching: 'memory-constrained',
    });

    const finished = await instance.inject({
      method: 'POST', url: '/kernel/code/finish', headers: { 'x-kernel-session': session },
      payload: { target: 'IMAGE', mode: 'OWN_CODE', registrationRecord: fin.registrationRecord, wrappedKey: sealedKey('w'), origin: ORIGIN },
    });

    expect(finished.statusCode).toBe(200);
    expect(emitted.at(-1)).toEqual({ reason: 'category-code-changed', origin: ORIGIN });
    await instance.close();
  });

  it('les effets du processus étalent l’origine dans la charge socket, et l’omettent sans elle', () => {
    const fastify = {} as unknown as FastifyInstance;
    const effects = processKernelEffects(fastify, unusedStore);
    const broadcast = jest.mocked(broadcastToUser);

    effects.emitState(USER, 'created', 3, ORIGIN);
    effects.emitState(USER, 'locked', 4, undefined);

    expect(broadcast).toHaveBeenNthCalledWith(1, fastify, USER, SERVER_EVENTS.KERNEL_STATE,
      expect.objectContaining({ reason: 'created', epoch: 3, origin: ORIGIN }));
    const second = broadcast.mock.calls[1][3] as Record<string, unknown>;
    expect(second).toMatchObject({ reason: 'locked', epoch: 4 });
    expect('origin' in second).toBe(false);
  });
});
