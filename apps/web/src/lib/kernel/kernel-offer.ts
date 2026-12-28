import * as meEndpoints from '@meeshy/shared/api/endpoints/me';

import { apiDeps } from '../api/deps';
import { sessionIdentityKey, sessionStore } from '../api/session';
import { translate } from '../i18n-catalog';
import { currentInterfaceLanguage } from '../interface-language';
import type { SavableMedia } from '../media/save-piece';

import { createKernelAvailability } from './kernel-availability';
import type { KernelLinkTarget } from './kernel-kept';
import type { KernelKeptSource } from './kernel-kept-source';

type MessageKeep = typeof import('../view/message-keep');

export type KernelOfferDeps = {
  /** Le compte INSCRIT, ou `null` : un invité n'a pas de Kernel. */
  readonly account: () => string | null;
  readonly canHold: () => boolean;
  /** `keepsLinks` : cette passerelle a le dossier des éléments gardés, donc des messages entiers et des liens. */
  readonly ask: () => Promise<{ readonly ok: boolean; readonly status?: number | undefined; readonly keepsLinks?: boolean }>;
  /** Les règles d'un message entier (#26055), chargées à part : le fil ne les pèse pas. */
  readonly loadMessages: () => Promise<MessageKeep>;
  readonly now?: () => number;
};

/**
 * « Ajouter au Kernel » ne se montre que devant une passerelle CONNUE pour le servir (#22601, #22603) : un menu n'attend
 * pas le réseau. L'écran pose la question en s'ouvrant (`prepare`) ; une route absente se retient, une panne se redemande.
 * Module léger : le coffre et son moteur ne se chargent qu'au geste.
 */
export function createKernelOffer({ account, canHold, ask, loadMessages, now }: KernelOfferDeps) {
  const availability = createKernelAvailability(now);
  let isServed = false;
  let servesLinks = false;
  let asking: Promise<void> | null = null;
  let messageKeep: MessageKeep | null = null;
  let hasFailed = false;
  const settle = async (): Promise<void> => {
    const answer = await ask().catch(() => ({ ok: false, status: undefined, keepsLinks: false }));
    if (answer.ok) {
      isServed = true;
      servesLinks = answer.keepsLinks === true;
    } else if (answer.status === 404) availability.learnAbsent();
  };
  const isOffered = (): boolean => isServed && account() !== null && canHold();
  const keepsLinks = (): boolean => servesLinks && isOffered();
  const prepare = (): Promise<void> => {
    if (isServed || account() === null || !canHold() || availability.isAbsent()) return Promise.resolve();
    asking ??= settle().finally(() => {
      asking = null;
    });
    return asking;
  };
  return {
    isOffered,
    keepsLinks,
    /** D'un message, sa seule pièce : cette passerelle ne garde qu'un média, ou les règles d'un message entier n'ont pas pu se charger. */
    keepsPieceOnly: (): boolean => isOffered() && (!servesLinks || hasFailed),
    prepare,
    /** Les règles d'un message entier ; `null` : la passerelle ne le garde pas, ou elles ne sont pas chargées. */
    messages: (): MessageKeep | null => (keepsLinks() ? messageKeep : null),
    /** `prepare`, pour un fil. */
    async prepareMessages(): Promise<void> {
      await prepare();
      if (keepsLinks()) messageKeep ??= await loadMessages().catch(() => null);
      hasFailed = keepsLinks() && messageKeep === null;
    },
  };
}

const registeredAccount = (): string | null => {
  const { session } = sessionStore.getState();
  return session.status === 'authenticated' ? sessionIdentityKey(session) : null;
};

/** Un média, un message entier (#26055), ou le lien d'une publication ou d'une communauté (#26059). `pieceOnly` : ce média vient d'un message, qui ne part pas avec lui ; la feuille le dit (#26551). */
export type KernelKeepRequest = { readonly media: SavableMedia; readonly pieceOnly?: true } | { readonly message: KernelKeptSource } | { readonly link: KernelLinkTarget; readonly title: string };

/** Ce qu'une autre app a partagé (#26192) : ses fichiers, et le texte ou le lien qui les accompagne. */
export type KernelSharedRequest = { readonly files: readonly File[]; readonly text?: string };

/** Ouvre la feuille « Ajouter au Kernel ». Le compte se relève AU GESTE : un compte changé pendant le chargement n'en reçoit rien. */
export const keepInKernel = async (asked: KernelKeepRequest | KernelSharedRequest): Promise<void> => {
  const owner = registeredAccount();
  const { openKernelKeep } = await import('@/components/kernel/kernel-keep-door');
  await openKernelKeep(asked, owner);
};

const offer = createKernelOffer({
  account: registeredAccount,
  canHold: () => apiDeps.source === 'gateway' && globalThis.crypto?.subtle !== undefined,
  ask: async () => {
    const answer = await apiDeps.transport.request<{ readonly supportedFolders?: unknown } | undefined>({ method: 'GET', path: meEndpoints.kernel });
    if (!answer.ok) return answer;
    const folders = answer.data?.supportedFolders;
    return { ok: true, keepsLinks: Array.isArray(folders) && folders.includes('KEPT') };
  },
  loadMessages: () => import('../view/message-keep'),
});

export const kernelOffer = {
  ...offer,
  /** Le geste d'un menu : la feuille s'ouvre, ou l'écran dit qu'on est hors ligne. */
  keep: (asked: KernelKeepRequest | KernelSharedRequest, announce: (message: string) => void): void =>
    void keepInKernel(asked).catch(() => announce(translate(currentInterfaceLanguage(), 'media.viewer.offline'))),
};
