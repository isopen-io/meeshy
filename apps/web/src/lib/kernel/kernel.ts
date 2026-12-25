import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { currentCredential, sessionRenewal } from '../api/client';
import { apiConfig } from '../api/config';
import { sessionIdentityKey, sessionStore } from '../api/session';
import { watchRealtime } from '../api/watch-realtime';
import { browserSharedLocationFixSource } from '../shared-locations/shared-location-sharing-live';
import { safeLocalStorage } from '../storage';

import { createKernelAlertPosition } from './kernel-alert-position';
import { createKernelAvailability } from './kernel-availability';
import { loadKernelDepositBox } from './kernel-deposit-box';
import { createKernelDepositPins } from './kernel-deposit-pin';
import { createKernelDepositRing } from './kernel-deposit-ring';
import { createKernelDepositService } from './kernel-deposit-service';
import { createKernelDepositor, type KernelDepositor } from './kernel-depositor';
import { createKernelOpenings } from './kernel-openings';
import { createKernelService } from './kernel-service';
import { createKernelSession, type KernelSession } from './kernel-session';
import { createKernelTransport, type KernelTransport } from './kernel-transport';
import { createKernelVault, type KernelStateNews, type KernelVault } from './kernel-vault';
import { createKernelOpaque } from './opaque-port';

const identity = (): string | null => sessionIdentityKey(sessionStore.getState().session);

const transportOf = (owner?: string | null): KernelTransport =>
  createKernelTransport({ base: apiConfig.base, credential: currentCredential, identity, renewal: sessionRenewal, ...(owner === undefined ? {} : { owner }) });

const newsOf = (payload: unknown): KernelStateNews | null => {
  if (typeof payload !== 'object' || payload === null || !('reason' in payload) || typeof payload.reason !== 'string') return null;
  return { reason: payload.reason, origin: 'origin' in payload && typeof payload.origin === 'string' ? payload.origin : undefined };
};

const availability = createKernelAvailability();
const openings = createKernelOpenings();
const pins = createKernelDepositPins(safeLocalStorage);
// Des données d'exemple n'ont pas de coffre.
if (apiConfig.source !== 'gateway') availability.learnAbsent();

const asker = createKernelService({ transport: transportOf(), availability });

/** Un coffre par compte, et son transport avec lui : il ne parle jamais au nom d'un autre. */
const vaultOfThisAccount = (): KernelVault => {
  const account = identity();
  const transport = transportOf(account);
  return createKernelVault({
    service: createKernelService({ transport, availability, openings, account }),
    opaque: createKernelOpaque(),
    alertPosition: createKernelAlertPosition({ fixes: browserSharedLocationFixSource() }),
    ...(account === null ? {} : { deposits: (host) => createKernelDepositRing({ service: createKernelDepositService(transport), box: loadKernelDepositBox, pins, account }, host) }),
  });
};

/** L'ajout sans code d'un compte (#25160). Son transport ne parle que pour lui : le compte changé, plus rien ne part. */
export const kernelDepositorOf = (account: string): KernelDepositor => createKernelDepositor({ service: createKernelDepositService(transportOf(account)), box: loadKernelDepositBox, pins, account });

/** La porte des réglages : montrée seulement si la passerelle sert le Kernel à CE compte ; ni sans session, ni sur des données d'exemple. */
export const kernelIsServed = (): Promise<boolean> => {
  const canAsk = apiConfig.source === 'gateway' && sessionStore.getState().session.status === 'authenticated' && globalThis.crypto?.subtle !== undefined;
  return canAsk ? asker.status().then(() => true, () => false) : Promise.resolve(false);
};

export const kernelSession: KernelSession = createKernelSession({
  createVault: vaultOfThisAccount,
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
