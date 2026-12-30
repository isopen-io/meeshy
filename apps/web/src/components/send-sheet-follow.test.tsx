import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import type { ApiResult } from '@/lib/api/http';
import type { SendMessageBody } from '@/lib/api/messages';
import type { Conversation } from '@/lib/api/types';
import { loadSendSheetCatalog } from '@/lib/i18n-send-sheet-catalog';
import { sendProgressStore } from '@/lib/send/send-progress';
import { createSendQueue, memorySendQueueStorage, type SendQueue } from '@/lib/send/send-queue';
import type { SendSheetPorts } from '@/lib/send/send-sheet-run';
import { closeSendSheet, sendSheetStore, type SendSheetRequest } from '@/lib/send/send-sheet-store';
import { sharedPieceId } from '@/lib/send/shared-piece-id';
import { clearFeedbackPill, feedbackPillStore } from '@/lib/view/feedback-pill';
import { buttonNamed, createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { SEND_TRAY_DELAY_MS } from './send-progress-tray';
import { SendSheet } from './send-sheet';
import type { SendSheetDirectory } from './send-sheet-directory';
import { SEND_SHEET_EXIT_MS } from './send-sheet-frame';
import { SendToastHost } from './send-toast-host';

/**
 * LA FEUILLE FERMÉE PENDANT L'ENVOI (#26814) — l'avancement reste à l'écran, rouvre
 * la feuille, et chaque fichier s'y annule seul.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadSendSheetCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => {
  mounter.unmountAll();
  clearFeedbackPill();
  closeSendSheet();
  act(() => sendProgressStore.getState().clear('share-1'));
});

const wait = (ms: number): Promise<void> =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

const lyon = { id: 'c-lyon', type: 'group', status: 'active', isActive: true, participants: [], title: 'Équipe Lyon', createdAt: new Date(0), updatedAt: new Date(0) } as unknown as Conversation;
const directory: SendSheetDirectory = { conversations: [lyon], friends: [], searchResults: undefined, loading: false };
const photo = (name: string, bytes = 100): File => new File([new Uint8Array(bytes)], name, { type: 'image/jpeg' });

function harness() {
  const messages: SendMessageBody[] = [];
  let arrive: () => void = () => {};
  const refused = async (): Promise<ApiResult<never>> => ({ ok: false, status: 400, error: 'hors sujet' });
  const ports: SendSheetPorts = {
    online: () => true,
    openDirect: refused,
    openGroup: refused,
    forward: async () => ({ ok: false, error: 'hors sujet' }),
    sendMessage: async ({ conversationId, body }) => {
      messages.push(body);
      return { ok: true, data: { id: `m-${messages.length}`, conversationId, createdAt: '2026-12-29T10:00:00.000Z' } };
    },
    uploadFiles: (files, signals) =>
      new Promise((resolve) => {
        arrive = () => resolve({ ok: true, data: { attachmentIds: files.flatMap(({ name }, index) => (signals?.[index]?.aborted === true ? [] : [`att-${name}`])) } });
      }),
    fetchFile: async () => null,
    uploadMedia: refused,
    publishMedia: refused,
    publishFromAttachment: refused,
    repost: refused,
    createTextPost: refused,
    newClientMessageId: () => `cid-${messages.length}`,
  };
  const queue = createSendQueue({ storage: memorySendQueueStorage(), portsFor: async () => ports, activeViewer: () => 'me' });
  return { queue, ports, messages, arrive: () => act(async () => arrive()) };
}

type Harness = ReturnType<typeof harness>;

const sheetOf = (h: Harness, request: SendSheetRequest, onClose: () => void = () => {}) => (
  <SendSheet request={request} viewerId="me" language="fr" contentLanguage="fr" ports={h.ports} queue={h.queue} useDirectory={() => directory} platform={{}} onClose={onClose} />
);

/** La feuille lance l'envoi de ces fichiers à l'équipe Lyon. */
async function launched(h: Harness, files: readonly File[], onClose?: () => void): Promise<HTMLDivElement> {
  const host = await mounter.mount(sheetOf(h, { payload: { kind: 'files', files }, intent: 'share' }, onClose));
  await mounter.click(host.querySelector<HTMLElement>('[data-send-target="conversation:c-lyon"]'));
  await mounter.click(host.querySelector<HTMLElement>('[data-send-sheet-send]'));
  await mounter.settle();
  return host;
}

const cancels = (host: ParentNode): readonly (string | null)[] => [...host.querySelectorAll('[data-send-piece-remove]')].map((node) => node.getAttribute('aria-label'));

/** La file seule, sans feuille : l'envoi a été lancé ailleurs. */
const submit = (queue: SendQueue, ports: SendSheetPorts, files: readonly File[]) =>
  queue.submit(
    {
      viewerId: 'me',
      language: 'fr',
      labels: { 'conversation:c-lyon': 'Équipe Lyon' },
      payload: { kind: 'files', files },
      entries: [{ key: 'conversation:c-lyon', target: { kind: 'conversation', conversationId: 'c-lyon', label: 'Équipe Lyon' }, steps: [{ kind: 'send-files', indexes: files.map((_, index) => index) }] }],
    },
    ports,
  );

describe('pendant l’envoi, la feuille annule un fichier seul', () => {
  test('la croix annule ce fichier ; les autres partent', async () => {
    const h = harness();
    const host = await launched(h, [photo('a.jpg'), photo('b.jpg'), photo('c.jpg')]);
    expect(cancels(host)).toEqual(['Annuler l’envoi : Pièce 1 sur 3', 'Annuler l’envoi : Pièce 2 sur 3', 'Annuler l’envoi : Pièce 3 sur 3']);
    await mounter.click(host.querySelector<HTMLElement>('[data-send-piece-remove="1"]'));
    expect(host.querySelectorAll('[data-send-piece]')).toHaveLength(2);
    await h.arrive();
    await mounter.settle();
    expect(h.messages.map((body) => body.attachmentIds)).toEqual([['att-a.jpg', 'att-c.jpg']]);
  });

  test('les fichiers arrivés, la croix s’en va : elle ne pourrait plus rien', async () => {
    const h = harness();
    const host = await launched(h, [photo('a.jpg'), photo('b.jpg')]);
    await h.arrive();
    expect(cancels(host)).toEqual([]);
    expect(host.querySelectorAll('[data-send-piece]')).toHaveLength(2);
  });

  test('le dernier fichier annulé, la feuille se ferme : rien n’est parti, et rien ne dit « Envoyé »', async () => {
    const h = harness();
    let closed = 0;
    const host = await launched(h, [photo('a.jpg')], () => (closed += 1));
    await mounter.click(host.querySelector<HTMLElement>('[data-send-piece-remove="0"]'));
    await h.arrive();
    await wait(SEND_SHEET_EXIT_MS + 40);
    expect(closed).toBe(1);
    expect(h.messages).toEqual([]);
    expect(host.textContent).not.toContain('Envoyé');
  });
});

describe('la feuille fermée, l’avancement reste visible', () => {
  const tray = (host: ParentNode): HTMLElement | null => host.querySelector<HTMLElement>('[data-send-tray]');

  test('le bandeau dit à qui et la part envoyée, puis s’efface quand la pilule dit « Envoyé »', async () => {
    const h = harness();
    const [a, b] = [photo('a.jpg', 300), photo('b.jpg', 100)];
    const host = await mounter.mount(<SendToastHost queue={h.queue} />);
    await act(async () => void submit(h.queue, h.ports, [a, b]));
    expect(tray(host)).toBeNull();
    await wait(SEND_TRAY_DELAY_MS + 40);
    expect(tray(host)?.textContent).toContain('Envoi à Équipe Lyon');
    /* Sur une carte claire, l'encre des médias (blanche) ferait disparaître l'anneau. */
    expect(tray(host)?.querySelector('[data-kit-progress-ring]')?.outerHTML).not.toContain('--ios-on-media');
    act(() => sendProgressStore.getState().reportPiece('share-1', sharedPieceId(a), 150, 300));
    expect(tray(host)?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('38');
    act(() => sendProgressStore.getState().reportPiece('share-1', sharedPieceId(a), 300, 300));
    expect(tray(host)?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('75');
    await h.arrive();
    await mounter.settle();
    expect(tray(host)).toBeNull();
    expect(feedbackPillStore.getState().current?.message).toBe('Envoyé à Équipe Lyon');
  });

  test('un envoi qui finit aussitôt ne fait pas clignoter le bandeau', async () => {
    const h = harness();
    const host = await mounter.mount(<SendToastHost queue={h.queue} />);
    await act(async () => void submit(h.queue, h.ports, [photo('a.jpg')]));
    await h.arrive();
    await wait(SEND_TRAY_DELAY_MS + 40);
    expect(tray(host)).toBeNull();
  });

  test('tant que la feuille montre cet envoi, le bandeau se tait ; elle se ferme, il prend le relais', async () => {
    const h = harness();
    const sheet = await launched(h, [photo('a.jpg')]);
    const host = await mounter.mount(<SendToastHost queue={h.queue} />);
    await wait(SEND_TRAY_DELAY_MS + 40);
    expect(tray(host)).toBeNull();
    await mounter.rerender(sheet, <></>);
    await wait(SEND_TRAY_DELAY_MS + 40);
    expect(tray(host)?.textContent).toContain('Équipe Lyon');
  });

  test('« Voir » rouvre la feuille sur cet envoi : ses fichiers restants, sa destination, et la croix de chacun', async () => {
    const h = harness();
    const host = await mounter.mount(<SendToastHost queue={h.queue} />);
    let send: ReturnType<typeof submit> | undefined;
    await act(async () => void (send = submit(h.queue, h.ports, [photo('a.jpg'), photo('b.jpg'), photo('c.jpg')])));
    act(() => void send?.run.withdraw(0));
    await wait(SEND_TRAY_DELAY_MS + 40);
    const open = buttonNamed(host, 'Voir');
    expect(open?.getAttribute('aria-label')).toBe('Voir — Envoi à Équipe Lyon');
    await mounter.click(open);
    const request = sendSheetStore.getState().request;
    if (request === null) throw new Error('la feuille ne s’est pas rouverte');
    const sheet = await mounter.mount(sheetOf(h, request));
    expect(sheet.querySelectorAll('[data-send-piece]')).toHaveLength(2);
    expect(sheet.querySelector('[data-send-status-key="conversation:c-lyon"]')?.textContent).toContain('Équipe Lyon');
    expect(sheet.querySelector('[data-send-sheet-send]')).toBeNull();
    await mounter.click(sheet.querySelector<HTMLElement>('[data-send-piece-remove="0"]'));
    await h.arrive();
    await mounter.settle();
    expect(h.messages.map((body) => body.attachmentIds)).toEqual([['att-c.jpg']]);
  });
});
