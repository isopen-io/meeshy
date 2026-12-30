import { describe, expect, test } from 'bun:test';
import { createStore } from 'zustand/vanilla';

import type { HttpRequest } from '@/lib/api/http';
import type { SessionState } from '@/lib/api/session';

import { resolveWebPushConfig } from './config';
import { createWebPush, type WebPushEnvironment } from './web-push';

/**
 * **LE NAVIGATEUR S'ABONNE AU PUSH PAR FCM** (#7306). Firebase, la permission
 * et le service worker sont bouchonnés : ce témoin fait décider le module —
 * quand il demande, quand il enregistre, ce qui part, ce qui s'éteint.
 * Aucun appel réel ne part ; le jeton s'enregistre par le même port qu'iOS et
 * que la coque (`POST users.registerDeviceToken`), en `web`/`fcm`.
 */

const FULL_ENV = {
  VITE_FIREBASE_API_KEY: 'api-key-123',
  VITE_FIREBASE_PROJECT_ID: 'meeshy-prod',
  VITE_FIREBASE_MESSAGING_SENDER_ID: '1234567890',
  VITE_FIREBASE_APP_ID: '1:1234567890:web:abcdef',
  VITE_FIREBASE_VAPID_KEY: 'vapid-key-123',
} as const;

const VALID_CONFIG = resolveWebPushConfig({ ...FULL_ENV });
const TOKEN = 'web-token-1-xxxxxxxx';
const REGISTRATION = { id: 'sw-registration' };

const authenticated = (id: string): SessionState => ({
  status: 'authenticated',
  user: { id, username: id },
  token: `jwt-${id}`,
  sessionToken: 's',
  expiresAt: Date.now() + 3_600_000,
});

const anonymous: SessionState = { status: 'anonymous' };

type HarnessOptions = {
  readonly session?: SessionState;
  readonly current?: NotificationPermission;
  readonly afterRequest?: NotificationPermission;
  readonly supported?: boolean;
  readonly token?: string | null;
  readonly getTokenError?: boolean;
  readonly refused?: boolean;
  readonly whileTokenArrives?: (sessions: { readonly setState: (state: { session: SessionState }) => void }) => void;
  readonly config?: ReturnType<typeof resolveWebPushConfig>;
};

function harness(options: HarnessOptions = {}) {
  const store = createStore<{ session: SessionState }>(() => ({ session: options.session ?? authenticated('u1') }));
  const requests: HttpRequest[] = [];
  const messagingCalls = { isSupported: 0, getToken: [] as Array<{ readonly vapidKey: string; readonly serviceWorkerRegistration: unknown }>, deleteToken: 0 };
  const permissionCalls = { request: 0 };
  const serviceWorkerCalls = { ready: 0 };
  let current: NotificationPermission = options.current ?? 'default';

  const env: WebPushEnvironment = {
    config: options.config === undefined ? VALID_CONFIG : options.config,
    messaging: {
      isSupported: async () => {
        messagingCalls.isSupported += 1;
        return options.supported ?? true;
      },
      getToken: async (getTokenOptions) => {
        messagingCalls.getToken.push(getTokenOptions);
        if (options.getTokenError === true) throw new Error('getToken failed');
        options.whileTokenArrives?.(store);
        return options.token === undefined ? TOKEN : options.token;
      },
      deleteToken: async () => {
        messagingCalls.deleteToken += 1;
      },
    },
    permission: {
      current: () => current,
      request: async () => {
        permissionCalls.request += 1;
        current = options.afterRequest ?? 'granted';
        return current;
      },
    },
    serviceWorkerRegistration: async () => {
      serviceWorkerCalls.ready += 1;
      return REGISTRATION;
    },
    sessionStore: store,
    transport: {
      request: async <T,>(request: HttpRequest) => {
        requests.push(request);
        return { ok: options.refused !== true, status: options.refused === true ? 500 : 200, data: {} as T } as never;
      },
    },
    appVersion: '2.41.0',
    deviceName: 'Chrome navigateur',
  };

  return {
    store,
    requests,
    messagingCalls,
    permissionCalls,
    serviceWorkerCalls,
    ...createWebPush(env),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const registrationRequest = (credentialToken: string, token: string = TOKEN): HttpRequest => ({
  method: 'POST',
  path: '/api/v1/users/register-device-token',
  body: { token, platform: 'web', type: 'fcm', deviceName: 'Chrome navigateur', appVersion: '2.41.0' },
  credential: { kind: 'registered', token: credentialToken },
});

describe('start — la fonctionnalité s’éteint proprement', () => {
  test('non supporté : aucun jeton, aucune demande, aucun envoi', async () => {
    const h = harness({ supported: false, current: 'granted' });
    await h.start();
    await flush();
    expect(h.messagingCalls.getToken).toEqual([]);
    expect(h.messagingCalls.deleteToken).toBe(0);
    expect(h.permissionCalls.request).toBe(0);
    expect(h.serviceWorkerCalls.ready).toBe(0);
    expect(h.requests).toEqual([]);
  });

  test('config incomplète : désactivé sans exception, aucun appel', async () => {
    const h = harness({ config: null, current: 'granted' });
    await expect(h.start()).resolves.toBeUndefined();
    await flush();
    expect(h.messagingCalls.isSupported).toBe(0);
    expect(h.messagingCalls.getToken).toEqual([]);
    expect(h.permissionCalls.request).toBe(0);
    expect(h.requests).toEqual([]);
  });

  test('sans session, rien n’est demandé ni enregistré', async () => {
    const h = harness({ session: anonymous, current: 'granted' });
    await h.start();
    await flush();
    expect(h.messagingCalls.getToken).toEqual([]);
    expect(h.requests).toEqual([]);
  });
});

describe('start — la permission ne se demande jamais au démarrage', () => {
  test('default sans geste : aucune demande, aucun jeton, aucun envoi', async () => {
    const h = harness({ current: 'default' });
    await h.start();
    await flush();
    expect(h.permissionCalls.request).toBe(0);
    expect(h.messagingCalls.getToken).toEqual([]);
    expect(h.requests).toEqual([]);
  });

  test('denied : ni re-demande ni contournement, aucun envoi', async () => {
    const h = harness({ current: 'denied' });
    await h.start();
    await flush();
    expect(h.permissionCalls.request).toBe(0);
    expect(h.messagingCalls.getToken).toEqual([]);
    expect(h.requests).toEqual([]);
  });

  test('déjà accordée : le jeton part par le port d’iOS, en web/fcm', async () => {
    const h = harness({ current: 'granted' });
    await h.start();
    await flush();
    expect(h.permissionCalls.request).toBe(0);
    expect(h.messagingCalls.getToken).toEqual([{ vapidKey: 'vapid-key-123', serviceWorkerRegistration: REGISTRATION }]);
    expect(h.requests).toEqual([registrationRequest('jwt-u1')]);
  });

  test('getToken en échec : absorbé, aucun envoi, aucune exception', async () => {
    const h = harness({ current: 'granted', getTokenError: true });
    await expect(h.start()).resolves.toBeUndefined();
    await flush();
    expect(h.requests).toEqual([]);
  });
});

describe('subscribe — le geste seul demande la permission', () => {
  test('geste + granted : le jeton part, en web/fcm, sous le compte courant', async () => {
    const h = harness({ current: 'default', afterRequest: 'granted' });
    await expect(h.subscribe()).resolves.toBe('subscribed');
    await flush();
    expect(h.permissionCalls.request).toBe(1);
    expect(h.messagingCalls.getToken).toEqual([{ vapidKey: 'vapid-key-123', serviceWorkerRegistration: REGISTRATION }]);
    expect(h.requests).toEqual([registrationRequest('jwt-u1')]);
  });

  test('geste + denied : aucun jeton, aucun envoi', async () => {
    const h = harness({ current: 'default', afterRequest: 'denied' });
    await expect(h.subscribe()).resolves.toBe('denied');
    await flush();
    expect(h.permissionCalls.request).toBe(1);
    expect(h.messagingCalls.getToken).toEqual([]);
    expect(h.requests).toEqual([]);
  });

  test('config incomplète : sans exception, aucune demande ni aucun envoi', async () => {
    const h = harness({ config: null, current: 'default', afterRequest: 'granted' });
    await expect(h.subscribe()).resolves.toBe('failed');
    await flush();
    expect(h.permissionCalls.request).toBe(0);
    expect(h.messagingCalls.getToken).toEqual([]);
    expect(h.requests).toEqual([]);
  });

  test('non supporté : sans demande ni envoi', async () => {
    const h = harness({ supported: false, current: 'default', afterRequest: 'granted' });
    await expect(h.subscribe()).resolves.toBe('failed');
    await flush();
    expect(h.permissionCalls.request).toBe(0);
    expect(h.messagingCalls.getToken).toEqual([]);
    expect(h.requests).toEqual([]);
  });
});

describe('start — la session gouverne le jeton', () => {
  test('logout : deleteToken, puis DELETE du jeton sous le compte qui part', async () => {
    const h = harness({ current: 'granted' });
    await h.start();
    await flush();
    h.store.setState({ session: anonymous });
    await flush();
    expect(h.messagingCalls.deleteToken).toBe(1);
    expect(h.requests).toEqual([
      registrationRequest('jwt-u1'),
      {
        method: 'DELETE',
        path: '/api/v1/users/register-device-token',
        body: { token: TOKEN },
        credential: { kind: 'registered', token: 'jwt-u1' },
      },
    ]);
  });

  test('changement de compte : le jeton quitte le premier avant que le second n’en obtienne un', async () => {
    const h = harness({ current: 'granted' });
    await h.start();
    h.store.setState({ session: authenticated('u2') });
    await flush();
    expect(h.messagingCalls.deleteToken).toBe(1);
    expect(h.requests.map((request) => [request.method, request.credential])).toEqual([
      ['POST', { kind: 'registered', token: 'jwt-u1' }],
      ['DELETE', { kind: 'registered', token: 'jwt-u1' }],
      ['POST', { kind: 'registered', token: 'jwt-u2' }],
    ]);
  });

  test('un jeton obtenu pour un compte déjà parti ne s’enregistre pas et se détruit', async () => {
    const h = harness({ current: 'granted', whileTokenArrives: (sessions) => sessions.setState({ session: anonymous }) });
    await h.start();
    await flush();
    expect(h.requests).toEqual([]);
    expect(h.messagingCalls.deleteToken).toBe(1);
  });

  test('la session renouvelée du même compte ne renvoie rien, et le départ parle sous le dernier jeton de session', async () => {
    const h = harness({ current: 'granted' });
    await h.start();
    h.store.setState({ session: { ...authenticated('u1'), token: 'jwt-u1-bis' } as SessionState });
    await flush();
    expect(h.requests).toHaveLength(1);
    h.store.setState({ session: anonymous });
    await flush();
    expect(h.requests[1]).toMatchObject({ method: 'DELETE', credential: { kind: 'registered', token: 'jwt-u1-bis' } });
  });

  test('un enregistrement refusé se dit « failed », et le geste suivant réessaie', async () => {
    const h = harness({ current: 'granted', refused: true });
    await expect(h.subscribe()).resolves.toBe('failed');
    await expect(h.subscribe()).resolves.toBe('failed');
    expect(h.requests).toHaveLength(2);
  });
});
