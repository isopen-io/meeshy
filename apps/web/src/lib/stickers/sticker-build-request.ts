import { useSyncExternalStore } from 'react';

import type { MessageSticker } from '@meeshy/shared/types/message-sticker';

import type { StickerBuildSubject } from './sticker-build-subject';

/**
 * **LE STICKER CONSTRUIT, ENTRE LE MENU, LA FEUILLE ET LE COMPOSEUR** (#22985)
 * — le menu d'un message ouvre la feuille (`openStickerBuild`), la feuille
 * envoie par le composeur du fil (`registerBuiltStickerSender`), qui garde sa
 * langue et sa protection. Sans composeur à l'écoute (écriture fermée), la
 * feuille n'offre pas « Envoyer ».
 */

export type BuiltStickerPick = { readonly file: File; readonly sticker: MessageSticker };
type Sender = (picked: BuiltStickerPick) => void;

let request: StickerBuildSubject | null = null;
let sender: Sender | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function openStickerBuild(subject: StickerBuildSubject): void {
  request = subject;
  notify();
}

export function closeStickerBuild(): void {
  request = null;
  notify();
}

export const useStickerBuildRequest = (): StickerBuildSubject | null => useSyncExternalStore(subscribe, () => request, () => null);

export function registerBuiltStickerSender(next: Sender): () => void {
  sender = next;
  notify();
  return () => {
    if (sender !== next) return;
    sender = null;
    notify();
  };
}

export const useBuiltStickerSender = (): Sender | null => useSyncExternalStore(subscribe, () => sender, () => null);
