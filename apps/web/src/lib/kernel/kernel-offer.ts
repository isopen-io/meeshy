import * as meEndpoints from '@meeshy/shared/api/endpoints/me';

import { apiDeps } from '../api/deps';
import { sessionIdentityKey, sessionStore } from '../api/session';
import type { SavableMedia } from '../media/save-piece';

import { createKernelAvailability } from './kernel-availability';

export type KernelOfferDeps = {
  /** Le compte INSCRIT, ou `null` : un invité n'a pas de Kernel. */
  readonly account: () => string | null;
  readonly canHold: () => boolean;
  readonly ask: () => Promise<{ readonly ok: boolean; readonly status?: number | undefined }>;
  readonly now?: () => number;
};

/**
 * « Ajouter au Kernel » ne se montre que devant une passerelle CONNUE pour le servir (#22601, #22603) : un menu n'attend
 * pas le réseau. L'écran pose la question en s'ouvrant (`prepare`) ; une route absente se retient, une panne se redemande.
 * Module léger : le coffre et son moteur ne se chargent qu'au geste.
 */
export function createKernelOffer({ account, canHold, ask, now }: KernelOfferDeps) {
  const availability = createKernelAvailability(now);
  let isServed = false;
  let asking: Promise<void> | null = null;
  const settle = async (): Promise<void> => {
    const answer = await ask().catch(() => ({ ok: false, status: undefined }));
    if (answer.ok) isServed = true;
    else if (answer.status === 404) availability.learnAbsent();
  };
  return {
    isOffered: (): boolean => isServed && account() !== null && canHold(),
    prepare(): Promise<void> {
      if (isServed || account() === null || !canHold() || availability.isAbsent()) return Promise.resolve();
      asking ??= settle().finally(() => {
        asking = null;
      });
      return asking;
    },
  };
}

const registeredAccount = (): string | null => {
  const { session } = sessionStore.getState();
  return session.status === 'authenticated' ? sessionIdentityKey(session) : null;
};

export const kernelOffer = createKernelOffer({
  account: registeredAccount,
  canHold: () => apiDeps.source === 'gateway' && globalThis.crypto?.subtle !== undefined,
  ask: () => apiDeps.transport.request({ method: 'GET', path: meEndpoints.kernel }),
});

/** D'où vient ce qu'on garde, scellé dans son manifeste : le mot des apps (`KernelKeepSource`). */
export type KernelKeepSource = 'conversation' | 'publication';

/** Un média, ou ceux d'une publication ; `shown` : celui qu'on a touché, la feuille demande alors lequel garder. */
export type KernelKeepLot = { readonly medias: readonly SavableMedia[]; readonly shown?: number };

/** Ouvre la feuille « Ajouter au Kernel ». Le compte se relève AU GESTE : un compte changé pendant le chargement n'en reçoit rien. */
export const keepMediaInKernel = async (lot: KernelKeepLot, source: KernelKeepSource): Promise<void> => {
  const owner = registeredAccount();
  const { openKernelKeep } = await import('@/components/kernel/kernel-keep-door');
  await openKernelKeep({ lot, source, owner });
};
