import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { attachmentDefaults } from '@/lib/api/fixtures-base';
import type { Attachment, Message } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { useReplyToPreview } from '@/lib/view/use-reply-preview';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ComposerReplyBand } from './composer-reply-band';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  document.querySelectorAll('[role="dialog"]').forEach((dialog) => dialog.remove());
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const piece = (partial: Partial<Attachment>): Attachment =>
  ({
    ...attachmentDefaults,
    id: 'a-1',
    messageId: 'm-quoted',
    fileName: 'piece.bin',
    originalName: 'piece.bin',
    mimeType: 'application/octet-stream',
    fileSize: 2048,
    fileUrl: 'https://cdn.meeshy.me/piece.bin',
    uploadedBy: 'u-amina',
    createdAt: '2026-09-27T09:00:00.000Z',
    ...partial,
  }) as Attachment;

const quoted = (attachments: readonly Attachment[], partial: Partial<Message> = {}): Message =>
  ({
    id: 'm-quoted',
    conversationId: 'c-a',
    senderId: 'u-amina',
    content: '',
    originalLanguage: 'fr',
    messageType: 'text',
    messageSource: 'user',
    isEdited: false,
    isViewOnce: false,
    viewOnceCount: 0,
    isBlurred: false,
    deliveredCount: 0,
    readCount: 0,
    reactionCount: 0,
    isEncrypted: false,
    translations: [],
    createdAt: new Date('2026-09-27T09:00:00.000Z'),
    sender: { displayName: 'Amina' },
    attachments: [...attachments],
    ...partial,
  }) as Message;

const PHOTO = piece({ id: 'a-photo', mimeType: 'image/jpeg', fileUrl: 'https://cdn.meeshy.me/plage.jpg', thumbnailUrl: 'https://cdn.meeshy.me/plage-thumb.jpg', width: 1200, height: 800 });
const VOCAL = piece({ id: 'a-vocal', mimeType: 'audio/mp4', fileUrl: 'https://cdn.meeshy.me/note.m4a', duration: 12_000 });

function Band({ message }: { readonly message: Message }) {
  const replyTo = useReplyToPreview({ message, readerLanguages: ['fr'] });
  return replyTo === undefined ? null : <ComposerReplyBand replyTo={replyTo} language="fr" onCancel={() => {}} />;
}

const mount = (message: Message) => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(<Band message={message} />));
  return container;
};

const waitFor = async (predicate: () => boolean) => {
  for (let attempt = 0; attempt < 50 && !predicate(); attempt += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
};

describe('la bande « Répondre à… » ouvre le média qu’elle cite', () => {
  test('la vignette d’une photo citée est un bouton nommé de 44 px', () => {
    const thumb = mount(quoted([PHOTO])).querySelector<HTMLElement>('[data-composer-reply-thumb]');
    expect(thumb?.tagName).toBe('BUTTON');
    expect(thumb?.getAttribute('aria-label')).toBe('Voir le média cité');
    expect(thumb?.style.width).toBe('44px');
    expect(thumb?.style.height).toBe('44px');
  });

  test('la toucher ouvre la visionneuse sur la pièce citée', async () => {
    const host = mount(quoted([PHOTO]));
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-composer-reply-thumb]')?.click();
    });
    await waitFor(() => document.querySelector('[role="dialog"] img[src*="plage"]') !== null);
    expect(document.querySelector('[role="dialog"] img[src*="plage"]')).not.toBeNull();
  });

  test('un vocal cité se joue depuis la bande, même sans vignette', () => {
    const play = mount(quoted([VOCAL])).querySelector<HTMLButtonElement>('[data-composer-reply] button[data-quote-open="audio"]');
    expect(play).not.toBeNull();
    expect(play?.getAttribute('aria-label')).toBe('Écouter le message cité');
  });

  test('un média protégé n’offre aucune zone', () => {
    const host = mount(quoted([PHOTO], { isViewOnce: true }));
    expect(host.querySelector('[data-composer-reply-thumb]')).toBeNull();
    expect(host.querySelector('[data-quote-open]')).toBeNull();
  });
});
