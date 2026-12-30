import * as usersEndpoints from '@meeshy/shared/api/endpoints/users';

import type { Credential, HttpTransport } from '@/lib/api/http';
import { heldAccountOf, type SessionState } from '@/lib/api/session';
import type { WebPushSubscriber } from '@/lib/onboarding/notifications-offer';

import type { WebPushConfig } from './config';

/**
 * **LE NAVIGATEUR S'ABONNE AU PUSH** (#7306). `sw-push.js` reçoit et affiche déjà ; ce module obtient le jeton de CE
 * navigateur et le confie à la passerelle par la même route qu'iOS et que la coque (`platform: 'web'`).
 *
 * Trois règles :
 * - la permission ne se demande que sur un GESTE (`subscribe`), jamais au démarrage ;
 * - le jeton appartient au COMPTE : au départ ou au changement de compte il est retiré, puis détruit, avant que le
 *   compte suivant n'en obtienne un — sinon il recevrait les notifications du précédent ;
 * - un jeton que le fournisseur a renouvelé part de lui-même : chaque démarrage redemande le jeton courant.
 *
 * Le fournisseur (`messaging`) est injecté : son choix et sa clé attendent #7302.
 */
export type WebPushMessaging = {
  readonly isSupported: () => Promise<boolean>;
  readonly getToken: (options: { readonly vapidKey: string; readonly serviceWorkerRegistration: unknown }) => Promise<string | null>;
  readonly deleteToken: () => Promise<unknown>;
};

export type WebPushEnvironment = {
  readonly config: WebPushConfig | null;
  readonly messaging: WebPushMessaging;
  readonly permission: {
    readonly current: () => NotificationPermission;
    readonly request: () => Promise<NotificationPermission>;
  };
  readonly serviceWorkerRegistration: () => Promise<unknown>;
  readonly sessionStore: {
    getState(): { readonly session: SessionState };
    subscribe(listener: (state: { readonly session: SessionState }) => void): () => void;
  };
  readonly transport: Pick<HttpTransport, 'request'>;
  readonly appVersion: string;
  readonly deviceName: string;
};

export type WebPush = WebPushSubscriber & { readonly start: () => Promise<void> };

type Registration = { readonly userId: string; readonly token: string; readonly credential: Credential };

export function createWebPush(env: WebPushEnvironment): WebPush {
  const { config, messaging, permission, sessionStore, transport } = env;
  let registered: Registration | null = null;
  let following = false;
  let queue: Promise<unknown> = Promise.resolve();

  const account = () => heldAccountOf(sessionStore.getState().session);

  const available = async (): Promise<boolean> => config !== null && (await messaging.isSupported().catch(() => false));

  const release = async (): Promise<void> => {
    if (registered === null) return;
    const { token, credential } = registered;
    registered = null;
    await Promise.allSettled([
      transport.request({ method: 'DELETE', path: usersEndpoints.registerDeviceToken, body: { token }, credential }),
      messaging.deleteToken(),
    ]);
  };

  const register = async (): Promise<boolean> => {
    const holder = account();
    if (config === null || holder === null || permission.current() !== 'granted') return false;
    const token = await messaging.getToken({
      vapidKey: config.vapidKey,
      serviceWorkerRegistration: await env.serviceWorkerRegistration(),
    });
    if (token === null || token === '') return false;
    const present = account();
    if (present === null || present.user.id !== holder.user.id) {
      await messaging.deleteToken().catch(() => undefined);
      return false;
    }
    const credential: Credential = { kind: 'registered', token: present.token };
    const sent = await transport.request({
      method: 'POST',
      path: usersEndpoints.registerDeviceToken,
      body: { token, platform: 'web', type: 'fcm', deviceName: env.deviceName, appVersion: env.appVersion },
      credential,
    });
    if (!sent.ok) return false;
    registered = { userId: present.user.id, token, credential };
    return true;
  };

  const settle = async (): Promise<boolean> => {
    const userId = account()?.user.id ?? null;
    if (registered !== null && registered.userId === userId) return true;
    await release();
    return register();
  };

  const enqueue = (): Promise<boolean> => {
    const step = queue.then(settle).catch(() => false);
    queue = step;
    return step;
  };

  const follow = (): void => {
    if (following) return;
    following = true;
    sessionStore.subscribe(({ session }) => {
      const holder = heldAccountOf(session);
      if (registered !== null && holder !== null && holder.user.id === registered.userId) {
        registered = { ...registered, credential: { kind: 'registered', token: holder.token } };
        return;
      }
      void enqueue();
    });
  };

  return {
    start: async () => {
      if (!(await available())) return;
      follow();
      await enqueue();
    },
    subscribe: async () => {
      if (!(await available())) return 'failed';
      const answer = permission.current() === 'default' ? await permission.request().catch(() => 'default' as const) : permission.current();
      if (answer !== 'granted') return 'denied';
      follow();
      return (await enqueue()) ? 'subscribed' : 'failed';
    },
  };
}
