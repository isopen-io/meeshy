import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';

import { act, useState } from 'react';

import { pendingAttachmentOf, type PendingAttachment } from '@/lib/send/attachments';
import { NO_PROTECTION } from '@/lib/send/compose-protection';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { until } from '@/test-support/kernel-bench';

import { useDraftPieces, type DraftPiecesPort } from './use-draft-pieces';

const mounter = createActMounter();
beforeAll(() => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});
afterEach(() => mounter.unmountAll());
afterAll(() => releaseHappyDomIfRegistered());

test('une pièce sortie du Kernel ne se range jamais dans le brouillon (#24421)', async () => {
  const saved: (readonly string[])[] = [];
  const port: DraftPiecesPort = {
    binding: 'u:c',
    load: async () => [],
    save: async (pieces) => {
      saved.push(pieces.map(({ file }) => file.name));
      return 'kept';
    },
  };
  const pending: readonly PendingAttachment[] = [pendingAttachmentOf(new File(['a'], 'plage.jpg')), pendingAttachmentOf(new File(['b'], 'passeport.pdf'), { memoryOnly: true })];
  const Host = () => {
    useDraftPieces({ port, pending, setPending: () => undefined, protection: NO_PROTECTION, onNotKept: () => undefined });
    return null;
  };
  await mounter.mount(<Host />);
  await until('un rangement', () => saved.length > 0);
  expect(saved.flat()).toEqual(['plage.jpg']);
});

test('un lecteur parti sans que le suivant ait de conversation : ses pièces quittent la mémoire et l’écran', async () => {
  const port: DraftPiecesPort = { binding: 'u:c', load: async () => [], save: async () => 'kept' };
  const kernel = pendingAttachmentOf(new File(['b'], 'passeport.pdf'), { memoryOnly: true });
  const shown: string[][] = [];
  let bind: (port: DraftPiecesPort | undefined) => void = () => undefined;
  const Host = () => {
    const [current, setCurrent] = useState<DraftPiecesPort | undefined>(undefined);
    const [pending, setPending] = useState<readonly PendingAttachment[]>([kernel]);
    bind = setCurrent;
    shown.push(pending.map(({ name }) => name));
    useDraftPieces({ port: current, pending, setPending, protection: NO_PROTECTION, onNotKept: () => undefined });
    return null;
  };
  await mounter.mount(<Host />);
  await act(async () => bind(port));
  expect(shown.at(-1)).toEqual(['passeport.pdf']);
  await act(async () => bind(undefined));
  expect(shown.at(-1)).toEqual([]);
});
