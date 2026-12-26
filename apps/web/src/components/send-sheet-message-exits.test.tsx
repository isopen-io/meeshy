import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { attachmentDefaults, message, minutesAgo } from '@/lib/api/fixtures-base';
import type { Attachment, Message } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadSendSheetCatalog } from '@/lib/i18n-send-sheet-catalog';
import { createSendQueue, memorySendQueueStorage } from '@/lib/send/send-queue';
import type { SendPayload } from '@/lib/send/send-sheet-plan';
import type { SendSheetPorts } from '@/lib/send/send-sheet-run';
import type { SendSheetRequest } from '@/lib/send/send-sheet-store';
import { forwardRequestOf } from '@/lib/view/forward';
import { attachmentSendRequest } from '@/lib/view/viewer-page-offers';
import { buttonNamed, createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { SendSheet, type SendSheetPlatform } from './send-sheet';

/**
 * CE QUI PART D'UN MESSAGE HORS DE LA FEUILLE (#25205, #25346, #26192) — « Partager » remet le texte
 * affiché ou le fichier, « Ajouter au Kernel » suit, comme dans la feuille de l'iPhone.
 */
beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await Promise.all([loadInterfaceCatalog('fr'), loadSendSheetCatalog('fr')]);
});

const mounter = createActMounter();
const realFetch = globalThis.fetch;
afterEach(() => {
  mounter.unmountAll();
  globalThis.fetch = realFetch;
});
afterAll(() => releaseHappyDomIfRegistered());

const photo = (id: string, change: Partial<Attachment> = {}): Attachment =>
  ({ ...attachmentDefaults, id, messageId: 'm-1', fileName: `${id}.jpg`, originalName: `${id}.jpg`, mimeType: 'image/jpeg', fileSize: 3, fileUrl: `https://cdn.meeshy.me/${id}`, uploadedBy: 'u-other', createdAt: '2026-10-10T09:00:00.000Z', ...change }) as Attachment;

const received = (change: Partial<Message> = {}): Message =>
  message({ id: 'm-1', conversationId: 'c-a', senderId: 'u-other', content: 'See you at 8', originalLanguage: 'en', createdAt: minutesAgo(5), translations: [], attachments: [], isEncrypted: false, effectFlags: 0, ...change });

const wholeMessage = (one: Message, change: Partial<SendSheetRequest> = {}): SendSheetRequest => ({
  ...forwardRequestOf({ conversationId: 'c-a', messages: [one], now: Date.now() }),
  source: { message: one, text: 'Rendez-vous à 8 h' },
  ...change,
});

const onePiece = (one: Message, piece: Attachment, change: Partial<SendSheetRequest> = {}): SendSheetRequest => ({
  ...attachmentSendRequest({ attachment: piece, message: one, now: Date.now() }),
  source: { piece },
  ...change,
});

const ports: SendSheetPorts = {
  online: () => true,
  openDirect: async () => ({ ok: true, data: { id: 'c-direct' } }),
  openGroup: async () => ({ ok: true, data: { id: 'c-group' } }),
  forward: async () => ({ ok: true, count: 1 }),
  sendMessage: async () => ({ ok: true, data: { id: 'm-2', conversationId: 'c-lyon', createdAt: '2026-12-26T10:00:00.000Z' } }),
  uploadFiles: async () => ({ ok: true, data: { attachmentIds: [] } }),
  fetchFile: async () => null,
  uploadMedia: async () => ({ ok: false, status: 0, error: '' }),
  publishMedia: async () => ({ ok: true, data: { id: 'p' } }),
  publishFromAttachment: async () => ({ ok: true, data: { id: 'p' } }),
  repost: async () => ({ ok: true, data: { id: 'p' } }),
  createTextPost: async () => ({ ok: true, data: { id: 'p' } }),
  newClientMessageId: () => 'cid',
};

type Shared = { readonly files: readonly string[]; readonly text?: string };

/** Le système : ce qu'il sait partager, et ce qu'on lui a remis. */
function system({ files = true, refuse = [] }: { readonly files?: boolean; readonly refuse?: readonly string[] } = {}) {
  const texts: unknown[] = [];
  const handed: Shared[] = [];
  const refusals = [...refuse];
  const platform: SendSheetPlatform = {
    share: async (data) => void texts.push(data),
    copy: async () => {},
    files: files
      ? {
          canShareFiles: () => true,
          shareFiles: async ({ files: given, text }) => {
            const refused = refusals.shift();
            if (refused !== undefined) throw Object.assign(new Error(refused), { name: refused });
            handed.push({ files: given.map((file) => `${file.name} ${file.type}`), ...(text === undefined ? {} : { text }) });
          },
        }
      : {},
  };
  return { platform, texts, handed };
}

const serveFiles = (): { readonly asked: string[] } => {
  const asked: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    asked.push(String(input));
    return new Response(new Blob(['abc'], { type: 'image/jpeg' }), { status: 200, headers: { 'content-type': 'image/jpeg' } });
  }) as typeof fetch;
  return { asked };
};

const open = (request: SendSheetRequest, platform: SendSheetPlatform, onClose: () => void = () => {}) =>
  mounter.mount(
    <SendSheet
      request={request}
      viewerId="u-moi"
      language="fr"
      contentLanguage="fr"
      ports={ports}
      queue={createSendQueue({ activeViewer: () => 'u-moi', storage: memorySendQueueStorage(), portsFor: async () => ports })}
      useDirectory={() => ({ conversations: [], friends: [{ id: 'u-noah', username: 'noah', displayName: 'Noah', avatar: null }], searchResults: undefined, loading: false })}
      onClose={onClose}
      platform={platform}
    />,
  );

const offered = (host: ParentNode): readonly (string | null)[] => [...host.querySelectorAll('[data-send-action]')].map((node) => node.getAttribute('data-send-action'));
const said = (host: ParentNode): string => host.querySelector('[role="status"]')?.textContent ?? '';

describe('« Partager » un message hors de Meeshy (#25346)', () => {
  test('un texte part tel que la bulle l’affiche, seul', async () => {
    const { platform, texts } = system();
    const host = await open(wholeMessage(received()), platform);
    await mounter.click(buttonNamed(host, 'Partager'));
    await mounter.settle();
    expect(texts).toEqual([{ text: 'Rendez-vous à 8 h' }]);
  });

  test('une photo part en fichier, avec sa légende affichée', async () => {
    const { asked } = serveFiles();
    const { platform, handed, texts } = system();
    const host = await open(wholeMessage(received({ attachments: [photo('a-1')] })), platform);
    await mounter.click(buttonNamed(host, 'Partager'));
    await mounter.settleUntil(() => handed.length > 0, 'le système a reçu le fichier');
    expect(asked.length).toBe(1);
    expect(handed).toEqual([{ files: ['a-1.jpg image/jpeg'], text: 'Rendez-vous à 8 h' }]);
    expect(texts).toEqual([]);
  });

  test('une pièce choisie part sans le texte du message', async () => {
    serveFiles();
    const { platform, handed } = system();
    const piece = photo('a-2');
    const host = await open(onePiece(received({ attachments: [photo('a-1'), piece] }), piece), platform);
    await mounter.click(buttonNamed(host, 'Partager'));
    await mounter.settleUntil(() => handed.length > 0, 'le système a reçu le fichier');
    expect(handed).toEqual([{ files: ['a-2.jpg image/jpeg'] }]);
  });

  test('le système demande un nouveau toucher : la feuille le dit, et le second part sans retélécharger', async () => {
    const { asked } = serveFiles();
    const { platform, handed } = system({ refuse: ['NotAllowedError'] });
    const host = await open(wholeMessage(received({ attachments: [photo('a-1')] })), platform);
    await mounter.click(buttonNamed(host, 'Partager'));
    await mounter.settleUntil(() => said(host) !== '', 'la feuille l’a dit');
    expect(said(host)).toBe('Le fichier est prêt : touchez de nouveau « Partager »');
    await mounter.click(buttonNamed(host, 'Partager'));
    await mounter.settleUntil(() => handed.length > 0, 'le système a reçu le fichier');
    expect(asked.length).toBe(1);
  });

  test('la feuille du système refermée ne dit rien ; un fichier introuvable se dit', async () => {
    serveFiles();
    const cancelled = await open(wholeMessage(received({ attachments: [photo('a-1')] })), system({ refuse: ['AbortError'] }).platform);
    await mounter.click(buttonNamed(cancelled, 'Partager'));
    await mounter.settle();
    expect(said(cancelled)).toBe('');

    globalThis.fetch = (async () => new Response(null, { status: 404 })) as unknown as typeof fetch;
    const lost = await open(wholeMessage(received({ attachments: [photo('a-1')] })), system().platform);
    await mounter.click(buttonNamed(lost, 'Partager'));
    await mounter.settleUntil(() => said(lost) !== '', 'la feuille l’a dit');
    expect(said(lost)).toBe('Impossible de récupérer le fichier');
  });

  test('un navigateur qui ne partage pas de fichier n’offre pas « Partager » sur une photo', async () => {
    const host = await open(wholeMessage(received({ attachments: [photo('a-1')] })), system({ files: false }).platform);
    expect(offered(host)).not.toContain('share-out');
  });

  const closed: readonly (readonly [string, Partial<Message>])[] = [
    ['flouté', { isBlurred: true, attachments: [photo('a-1')] }],
    ['éphémère', { expiresAt: new Date(Date.now() + 60_000), ephemeralDuration: 60, attachments: [photo('a-1')] }],
  ];
  for (const [name, change] of closed) {
    test(`un contenu ${name} ne sort pas de Meeshy, et ne se garde pas`, async () => {
      const keep = { label: 'Ajouter au Kernel', run: () => {} };
      const host = await open(wholeMessage(received(change), { keep }), system().platform);
      expect(offered(host)).toEqual([]);
    });
  }
});

describe('« Ajouter au Kernel » dans la feuille « Envoyer » (#26192)', () => {
  test('juste après « Partager », avant l’enregistrement et la copie — l’ordre de l’iPhone', async () => {
    const keep = { label: 'Ajouter au Kernel', run: () => {} };
    const host = await open(wholeMessage(received({ attachments: [photo('a-1')] }), { keep }), system().platform);
    expect(offered(host)).toEqual(['share-out', 'keep', 'save', 'copy-text']);
    expect(buttonNamed(host, 'Ajouter au Kernel')).not.toBe(null);
  });

  test('le geste ferme la feuille, puis garde', async () => {
    const steps: string[] = [];
    const keep = { label: 'Ajouter au Kernel', run: () => void steps.push('garde') };
    const host = await open(wholeMessage(received(), { keep }), system().platform, () => void steps.push('ferme'));
    await mounter.click(buttonNamed(host, 'Ajouter au Kernel'));
    expect(steps).toEqual(['ferme', 'garde']);
  });

  test('un partage reçu demande d’abord si le Kernel est servi : le bouton paraît quand on le sait, et garde ce qui reste choisi', async () => {
    const files = [new File(['a'], 'a.jpg', { type: 'image/jpeg' }), new File(['b'], 'b.jpg', { type: 'image/jpeg' })];
    const kept: unknown[] = [];
    let answer: (keep: { readonly label: string; readonly run: (leaving: SendPayload) => void } | undefined) => void = () => undefined;
    const askKeep = () => new Promise<Parameters<typeof answer>[0]>((resolve) => (answer = resolve));
    const host = await open({ intent: 'share', payload: { kind: 'files', files }, askKeep }, system().platform);
    expect(offered(host)).not.toContain('keep');
    await act(async () => answer({ label: 'Ajouter au Kernel', run: (leaving) => void kept.push(leaving) }));
    await mounter.click(host.querySelector('[data-send-piece-remove="0"]'));
    await mounter.click(buttonNamed(host, 'Ajouter au Kernel'));
    expect(kept).toEqual([{ kind: 'files', files: [files[1]] }]);
  });

  test('absent quand l’entrée ne l’offre pas, et une fois l’envoi parti', async () => {
    const without = await open(wholeMessage(received()), system().platform);
    expect(offered(without)).not.toContain('keep');

    const keep = { label: 'Ajouter au Kernel', run: () => {} };
    const sent = await open(wholeMessage(received(), { keep }), system().platform);
    await mounter.click(sent.querySelector('[data-send-target="contact:u-noah"]'));
    await mounter.click(sent.querySelector('[data-send-sheet-send]'));
    await mounter.settle();
    expect(buttonNamed(sent, 'Ajouter au Kernel')).toBe(null);
  });
});
