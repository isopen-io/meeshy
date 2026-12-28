import type { KernelKeptMessageBody } from '@meeshy/shared/types/kernel-kept';

import { utf8 } from '@/lib/kernel/bytes';
import { kernelMessage, type KernelIncoming } from '@/lib/kernel/kernel-incoming';
import type { KernelKeptRefusal } from '@/lib/kernel/kernel-kept-gate';

import { keptMessage } from './kernel-kept-bench';

export const MESSAGE_TEXT = 'Rendez-vous au marché de Léa à 8 h';
export const PIECE_TEXT = 'octets-de-la-photo-18AB72419';

/** Un message figé, avec une pièce ; `refuse` fait répondre au portillon ce que la conversation vivante dirait. */
export function frozenMessage(body: Partial<KernelKeptMessageBody> = {}): { readonly incoming: KernelIncoming; readonly refuse: (reason: KernelKeptRefusal | null) => void } {
  let reason: KernelKeptRefusal | null = null;
  const bytes = utf8(PIECE_TEXT);
  const content = new Uint8Array(4096);
  content.set(bytes);
  const pieces = [{ role: 'original', name: 'photo.jpg', mimeType: 'image/jpeg', offset: 0, size: bytes.length }];
  const parcel = {
    body: keptMessage({ text: { content: MESSAGE_TEXT, language: 'fr', translations: [] }, pieces, ...body }),
    keptAtMs: Date.parse('2026-12-23T10:00:00.000Z'),
    recheck: () => reason,
  };
  return {
    incoming: kernelMessage(parcel, new Blob([content])),
    refuse: (next) => {
      reason = next;
    },
  };
}
