import { useState } from 'react';

import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import type { KernelLinkTarget } from '@/lib/kernel/kernel-kept';

import { showFeedbackPill } from './feedback-pill';

export type KernelLinkDoor = { readonly label: string; readonly keep: (link: KernelLinkTarget, title: string) => void };

/** « Ajouter au Kernel » sur une publication, une story ou une communauté (#26059) ; `null` : cette passerelle n'en garde pas le lien (loi 4). */
export async function kernelLinkDoor(): Promise<KernelLinkDoor | null> {
  const language = currentInterfaceLanguage();
  const [{ kernelOffer, keepInKernel }, { loadMessagePiecesCatalog, translateMessagePieces }] = await Promise.all([import('@/lib/kernel/kernel-offer'), import('@/lib/i18n-message-pieces-catalog')]);
  await Promise.all([kernelOffer.prepare(), loadMessagePiecesCatalog(language)]);
  if (!kernelOffer.keepsLinks()) return null;
  const unable = (): void => showFeedbackPill({ id: 'kernel-keep:offline', kind: 'error', message: translate(language, 'media.viewer.offline') });
  return { label: translateMessagePieces(language, 'message.menu.keep'), keep: (link, title) => void keepInKernel({ link, title }).catch(unable) };
}

/** La porte d'un menu : rien ne se charge avant `prepare`, que l'hôte appelle en l'ouvrant. */
export function useKernelLinkDoor(): { readonly door: KernelLinkDoor | null; readonly prepare: () => void } {
  const [door, setDoor] = useState<KernelLinkDoor | null>(null);
  return { door, prepare: () => void kernelLinkDoor().then(setDoor, () => undefined) };
}
