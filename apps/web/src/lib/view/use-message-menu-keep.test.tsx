import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';

import { conversationQueryKey } from '@/lib/api/conversations';
import { attachmentDefaults, message, minutesAgo } from '@/lib/api/fixtures-base';
import { messagesQueryKey } from '@/lib/api/messages';
import type { Attachment, Message } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadMessagePiecesCatalog } from '@/lib/i18n-message-pieces-catalog';
import { kernelOffer, type KernelKeepRequest, type KernelSharedRequest } from '@/lib/kernel/kernel-offer';
import { readyPayloadOf } from '@/lib/send/arriving-file';
import { sendSheetStore, type SendSheetRequest } from '@/lib/send/send-sheet-store';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { menuConversation, menuViewer } from '@/test-support/menu-viewer';

import * as messageKeep from './message-keep';
import { useMessageMenu } from './use-message-menu';

const served = { ...kernelOffer };
/** Ce que la passerelle sert : rien, le Kernel d'un média, ou celui d'un message entier. */
const serve = (kernel: 'absent' | 'media' | 'whole'): void => void Object.assign(kernelOffer, { prepareMessages: async () => undefined, isOffered: () => kernel !== 'absent', keepsLinks: () => kernel === 'whole', keepsPieceOnly: () => kernel === 'media', messages: () => (kernel === 'whole' ? messageKeep : null) });

const mounter = createActMounter();
beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadMessagePiecesCatalog('fr')]);
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});
afterEach(() => {
  sendSheetStore.getState().close();
  mounter.unmountAll();
});
afterAll(async () => {
  Object.assign(kernelOffer, served);
  await releaseHappyDomIfRegistered();
});

const piece = (id: string, change: Partial<Attachment> = {}): Attachment =>
  ({ ...attachmentDefaults, id, messageId: 'm-1', fileName: `${id}.jpg`, originalName: `${id}.jpg`, mimeType: 'image/jpeg', fileSize: 1, fileUrl: `https://cdn.meeshy.me/${id}`, uploadedBy: 'u-other', createdAt: '2026-10-10T09:00:00.000Z', ...change }) as Attachment;

const received = (change: Partial<Message> = {}): Message =>
  message({ id: 'm-1', conversationId: 'c-a', senderId: 'u-other', content: 'Rendez-vous à 8 h', originalLanguage: 'fr', createdAt: minutesAgo(5), translations: [], attachments: [], isEncrypted: false, effectFlags: 0, ...change });

/** Le menu ouvert sur ce message, et ce que « Ajouter au Kernel » demande. */
async function menuOn(one: Message) {
  const queryClient = new QueryClient();
  queryClient.setQueryData(messagesQueryKey('c-a'), { pages: [{ messages: [one], hasOlder: false, nextCursor: null }], pageParams: [undefined] });
  queryClient.setQueryData(conversationQueryKey('c-a'), { id: 'c-a', type: 'group', title: 'Famille', isMember: true, encryptionMode: null });
  const asked: (KernelKeepRequest | KernelSharedRequest)[] = [];
  kernelOffer.keep = (request) => void asked.push(request);
  let latest: ReturnType<typeof useMessageMenu> | undefined;
  function Harness() {
    latest = useMessageMenu({
      conversationId: 'c-a',
      messages: [one],
      readerLanguages: ['fr'],
      readerLocale: 'fr-FR',
      viewer: menuViewer(),
      conversation: menuConversation(),
      reply: { setReplyTarget: () => {}, setReplyToMedia: () => {} },
      announce: () => {},
      queryClient,
      transport: { request: async () => ({ ok: true, data: null as never }) },
    });
    return <div data-row={one.id} tabIndex={0} {...latest.longPress} />;
  }
  const host = await mounter.mount(
    <QueryClientProvider client={queryClient}>
      <Harness />
    </QueryClientProvider>,
  );
  await act(async () => void host.querySelector('[data-row]')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
  return {
    asked,
    offered: () => (latest?.menuData?.items ?? []).map(({ id }) => id),
    inMore: () => latest?.keepOf('m-1') !== null,
    keep: () => act(async () => latest?.onMenuAction('m-1', 'keep')),
    keepPiece: (id: string) => act(async () => latest?.onPieceAction('m-1', id, 'pieceKeep')),
    /** « Transférer », puis ce que la feuille d'envoi reçoit. */
    send: async (id?: string): Promise<SendSheetRequest | null> => {
      await act(async () => (id === undefined ? latest?.onMenuAction('m-1', 'forward') : latest?.onPieceAction('m-1', id, 'pieceForward')));
      return sendSheetStore.getState().request;
    },
  };
}

describe('« Ajouter au Kernel » au menu d’un message (#26055)', () => {
  test('un texte se garde, avec sa conversation', async () => {
    serve('whole');
    const one = received();
    const menu = await menuOn(one);
    expect([menu.offered().includes('keep'), menu.inMore()]).toEqual([true, true]);
    await menu.keep();
    expect(menu.asked).toMatchObject([{ message: { message: one, conversationTitle: 'Famille', languages: ['fr'] } }]);
  });

  test('une photo part avec tout son message, jamais seule', async () => {
    serve('whole');
    const menu = await menuOn(received({ attachments: [piece('a-1')] }));
    expect(menu.offered()).toContain('keep');
    await menu.keep();
    expect(menu.asked.map((request) => Object.keys(request))).toEqual([['message']]);
  });

  test('plusieurs pièces : le message entier s’offre aussi', async () => {
    serve('whole');
    expect((await menuOn(received({ attachments: [piece('a-1'), piece('a-2')] }))).offered()).toContain('keep');
  });

  const closed: readonly (readonly [string, Partial<Message>])[] = [
    ['flouté', { isBlurred: true }],
    ['à vue unique', { isViewOnce: true }],
    ['éphémère', { expiresAt: new Date(Date.now() + 60_000) }],
    ['supprimé', { deletedAt: new Date() }],
    ['à pièce floutée', { attachments: [piece('a-1', { isBlurred: true })] }],
    ['dont un fait de protection manque', { effectFlags: undefined as never, attachments: [piece('a-1')] }],
  ];
  for (const [name, change] of closed) {
    test(`${name} : ni entrée, ni geste, ni pièce gardée à sa place`, async () => {
      serve('whole');
      const menu = await menuOn(received(change));
      expect([menu.offered().includes('keep'), menu.inMore()]).toEqual([false, false]);
      await menu.keep();
      expect(menu.asked).toEqual([]);
    });
  }
});

describe('une passerelle qui ne sait garder qu’un média (#26551)', () => {
  test('la pièce unique se garde, et la demande dit qu’elle part sans son message', async () => {
    serve('media');
    const photo = piece('a-1');
    const menu = await menuOn(received({ attachments: [photo] }));
    expect([menu.offered().includes('keep'), menu.inMore()]).toEqual([true, false]);
    await menu.keep();
    expect(menu.asked).toEqual([{ media: photo, pieceOnly: true }]);
  });

  test('un texte n’a rien à garder : pas d’entrée', async () => {
    serve('media');
    expect((await menuOn(received())).offered()).not.toContain('keep');
  });

  test('sans Kernel, rien', async () => {
    serve('absent');
    expect((await menuOn(received({ attachments: [piece('a-1')] }))).offered()).not.toContain('keep');
  });

  test('la pièce choisie dans un message qui en a plusieurs le dit aussi', async () => {
    serve('whole');
    const menu = await menuOn(received({ attachments: [piece('a-1'), piece('a-2')] }));
    await menu.keepPiece('a-2');
    expect(menu.asked).toMatchObject([{ media: { id: 'a-2' }, pieceOnly: true }]);
  });
});

describe('« Ajouter au Kernel » de la feuille « Envoyer » (#26192) : la même offre et le même geste que le menu', () => {
  test('un message entier, avec le texte que la bulle affiche', async () => {
    serve('whole');
    const one = received({ attachments: [piece('a-1')] });
    const menu = await menuOn(one);
    const request = await menu.send();
    expect(request?.source).toEqual({ message: one, text: 'Rendez-vous à 8 h' });
    expect(request?.keep?.label).toBe('Ajouter au Kernel');
    request?.keep?.run(readyPayloadOf(request.payload)!);
    expect(menu.asked).toMatchObject([{ message: { message: one } }]);
  });

  test('une pièce choisie se garde seule', async () => {
    serve('whole');
    const [first, second] = [piece('a-1'), piece('a-2')];
    const menu = await menuOn(received({ attachments: [first, second] }));
    const request = await menu.send('a-2');
    expect(request?.source).toEqual({ piece: second });
    request?.keep?.run(readyPayloadOf(request.payload)!);
    expect(menu.asked).toEqual([{ media: second, pieceOnly: true }]);
  });

  test('une passerelle qui ne garde qu’un média : la pièce unique, jamais un texte', async () => {
    serve('media');
    const photo = piece('a-1');
    const menu = await menuOn(received({ attachments: [photo] }));
    const request = await menu.send();
    request?.keep?.run(readyPayloadOf(request.payload)!);
    expect(menu.asked).toEqual([{ media: photo, pieceOnly: true }]);
    expect((await (await menuOn(received())).send())?.keep).toBe(undefined);
  });

  test('sans Kernel, ou sur un contenu protégé, la feuille n’en parle pas', async () => {
    serve('absent');
    const none = await menuOn(received({ attachments: [piece('a-1'), piece('a-2')] }));
    expect([(await none.send())?.keep, (await none.send('a-1'))?.keep]).toEqual([undefined, undefined]);
    serve('whole');
    expect((await (await menuOn(received({ isBlurred: true }))).send())?.keep).toBe(undefined);
  });
});
