import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { currentCredential, sessionRenewal } from '../api/client';
import { apiConfig } from '../api/config';
import { sessionIdentityKey, sessionStore } from '../api/session';
import { watchRealtime } from '../api/watch-realtime';

import { createKernelAvailability } from './kernel-availability';
import type { KernelIncoming } from './kernel-incoming';
import { createKernelOpenings } from './kernel-openings';
import { createKernelService } from './kernel-service';
import { createKernelSession, type KernelSession } from './kernel-session';
import { createKernelTransport, type KernelTransport } from './kernel-transport';
import { createKernelVault, type KernelStateNews } from './kernel-vault';
import { createKernelOpaque } from './opaque-port';

const identity = (): string | null => sessionIdentityKey(sessionStore.getState().session);

const transport: KernelTransport = createKernelTransport({ base: apiConfig.base, credential: currentCredential, identity, renewal: sessionRenewal });

const newsOf = (payload: unknown): KernelStateNews | null => {
  if (typeof payload !== 'object' || payload === null || !('reason' in payload) || typeof payload.reason !== 'string') return null;
  return { reason: payload.reason, origin: 'origin' in payload && typeof payload.origin === 'string' ? payload.origin : undefined };
};

const availability = createKernelAvailability();
const openings = createKernelOpenings();
// Des données d'exemple n'ont pas de coffre.
if (apiConfig.source !== 'gateway') availability.learnAbsent();

const service = createKernelService({ transport, availability, openings });

/** La porte des réglages : montrée seulement si la passerelle sert le Kernel à CE compte ; ni sans session, ni sur des données d'exemple. */
export const kernelIsServed = (): Promise<boolean> => {
  const canAsk = apiConfig.source === 'gateway' && sessionStore.getState().session.status === 'authenticated' && globalThis.crypto?.subtle !== undefined;
  return canAsk ? service.status().then(() => true, () => false) : Promise.resolve(false);
};

export const kernelSession: KernelSession = createKernelSession({
  createVault: () => createKernelVault({ service, opaque: createKernelOpaque() }),
  identity,
  watchIdentity: (listener) => sessionStore.subscribe(listener),
  watchState: (listener) =>
    watchRealtime((socket) => {
      const heard = (payload: unknown): void => listener(newsOf(payload));
      socket.on(SERVER_EVENTS.KERNEL_STATE, heard);
      return () => socket.off(SERVER_EVENTS.KERNEL_STATE, heard);
    }),
  // Lus à l'entrée de l'écran : importer ce module ne demande pas de page.
  get document() {
    return globalThis.document;
  },
  get window() {
    return globalThis.window;
  },
});

/** « Garder ces octets » : la seule porte des autres écrans. Ils attendent ici que le coffre s'ouvre, puis se rangent. */
export const keepInKernel = (incoming: readonly KernelIncoming[]): void => kernelSession.adding.add(incoming);
