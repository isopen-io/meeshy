import { KERNEL_KEPT_MIME_TYPE, KERNEL_KEPT_NAME, paddedKeptContentSize, type KernelKeptMessageBody, type KernelKeptPiece } from '@meeshy/shared/types/kernel-kept';

import { utf8 } from '@/lib/kernel/bytes';
import { newClientItemId, sealPart, sealText } from '@/lib/kernel/kernel-crypto';
import { kernelLink } from '@/lib/kernel/kernel-incoming';

import type { KernelBench } from './kernel-bench';

export const keptMessage = (body: Partial<KernelKeptMessageBody> = {}): KernelKeptMessageBody => ({
  keptAt: '2026-12-23T10:00:00.000Z',
  sentAt: '2026-12-20T08:30:00.000Z',
  messageType: 'text',
  author: { displayName: 'Awa', userId: '64f0c0ffee0000000000e001', username: 'awa' },
  pieces: [],
  ref: { conversationId: 'c-awa', messageId: 'm-1', wasE2EE: false },
  ...body,
});

export type KeptBytes = Omit<KernelKeptPiece, 'offset' | 'size' | 'role'> & { readonly role?: string; readonly bytes: string };

/** Un message gardé tel que les apps l'écrivent : son corps dans le manifeste, ses pièces bout à bout dans le contenu. */
export async function keepMessage({ gateway, vault }: Pick<KernelBench, 'gateway' | 'vault'>, body: Partial<KernelKeptMessageBody> = {}, files: readonly KeptBytes[] = [], version = 1): Promise<string> {
  const incoming = kernelLink({ kind: 'community', id: newClientItemId() }, '');
  const dek = incoming.itemKey();
  if (dek === null) throw new Error('sans clé');
  const outcome = await vault.library.add(incoming);
  const item = [...gateway.items.values()].at(-1);
  if (!outcome.kept || item === undefined) throw new Error('la passerelle n’a rien gardé');
  const pieces = files.reduce<readonly KernelKeptPiece[]>((list, { bytes, role = 'original', ...piece }) => {
    const last = list.at(-1);
    return [...list, { ...piece, role, offset: last === undefined ? 0 : last.offset + last.size, size: utf8(bytes).length }];
  }, []);
  const plain = utf8(files.map(({ bytes }) => bytes).join(''));
  const content = new Uint8Array(paddedKeptContentSize(plain.length) ?? 0);
  content.set(plain);
  const manifest = { name: KERNEL_KEPT_NAME, mimeType: KERNEL_KEPT_MIME_TYPE, plainSize: content.length, addedAt: 0, kept: { v: version, kind: 'message', body: { ...keptMessage(body), pieces } }, pad: '' };
  const encryptedManifest = await sealText(utf8(JSON.stringify(manifest)), dek, 'manifest:v1');
  gateway.items.set(item.id, { ...item, json: { ...item.json, encryptedManifest }, parts: new Map([[0, await sealPart(new Blob([content]), 0, dek)]]) });
  return item.id;
}
