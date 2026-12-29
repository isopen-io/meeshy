import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import type { Conversation } from '@/lib/api/types';
import { loadSendSheetCatalog } from '@/lib/i18n-send-sheet-catalog';
import { arrivingFile } from '@/lib/send/arriving-file';
import { createSendQueue, memorySendQueueStorage } from '@/lib/send/send-queue';
import type { SendPayload } from '@/lib/send/send-sheet-plan';
import type { SendSheetPorts } from '@/lib/send/send-sheet-run';
import type { SendSheetRequest } from '@/lib/send/send-sheet-store';
import { takeStudioSeed } from '@/lib/stories/studio-seed';
import { buttonNamed, createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { SendSheet } from './send-sheet';

/**
 * LA FEUILLE S'OUVRE SUR DES FICHIERS QUI ARRIVENT (#26812) — une tuile et un cercle par fichier
 * annoncé, chacun remplacé dès qu'il est lu ; celui qui n'arrive pas se dit, sans arrêter les autres.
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
afterEach(() => mounter.unmountAll());

const lyon = { id: 'c-lyon', type: 'group', title: 'Équipe Lyon', isActive: true, participants: [] } as unknown as Conversation;

const recordingPorts = () => {
  const uploads: string[][] = [];
  const bodies: Array<Record<string, unknown>> = [];
  const ports = {
    online: () => true,
    uploadFiles: async (files: readonly File[]) => {
      uploads.push(files.map((file) => file.name));
      return { ok: true, data: { attachmentIds: files.map((file) => `att-${file.name}`) } };
    },
    sendMessage: async ({ conversationId, body }: { conversationId: string; body: Record<string, unknown> }) => {
      bodies.push(body);
      return { ok: true, data: { id: 'm1', conversationId, createdAt: '2026-12-29T10:00:00.000Z' } };
    },
    newClientMessageId: () => 'cid-1',
  } as unknown as SendSheetPorts;
  return { ports, uploads, bodies };
};

const mount = async (request: SendSheetRequest, ports: SendSheetPorts = recordingPorts().ports) => {
  const queue = createSendQueue({ activeViewer: () => 'u-moi', storage: memorySendQueueStorage(), portsFor: async () => ports });
  const directory = { conversations: [lyon], friends: [], searchResults: undefined, loading: false };
  return mounter.mount(
    <SendSheet request={request} viewerId="u-moi" language="fr" contentLanguage="fr" ports={ports} queue={queue} useDirectory={() => directory} platform={{}} onClose={() => {}} />,
  );
};

const photo = (name: string): File => new File([name], name, { type: 'image/jpeg' });
const announced = (name: string) => arrivingFile({ name, type: 'image/jpeg', size: 5 });
const land = async (arrival: { readonly settle: (file: File | null) => void }, file: File | null): Promise<void> => {
  await act(async () => arrival.settle(file));
  await mounter.settle();
};
const tiles = (host: ParentNode): readonly Element[] => [...host.querySelectorAll('[data-send-piece]')];
const isWaiting = (tile: Element): boolean => tile.querySelector('[data-kit-progress-ring]') !== null;
const sendButton = (host: ParentNode): HTMLButtonElement => host.querySelector<HTMLButtonElement>('[data-send-sheet-send]')!;
const choose = (host: ParentNode) => mounter.click(host.querySelector<HTMLElement>('[data-send-target="conversation:c-lyon"]'));

describe('SendSheet — des fichiers qui arrivent', () => {
  test('dix fichiers annoncés : dix tuiles et dix cercles tout de suite, puis chaque vignette à son arrivée', async () => {
    const arrivals = Array.from({ length: 10 }, (_, index) => announced(`${index}.jpg`));
    const host = await mount({ intent: 'share', payload: { kind: 'files', files: arrivals.map(({ entry }) => entry) } });
    expect(tiles(host)).toHaveLength(10);
    expect(tiles(host).map(isWaiting)).toEqual(Array.from({ length: 10 }, () => true));
    await land(arrivals[3]!, photo('3.jpg'));
    expect(tiles(host).map(isWaiting).flatMap((waits, index) => (waits ? [] : [index]))).toEqual([3]);
    expect(tiles(host)[3]?.querySelector('img')).not.toBeNull();
  });

  test('l’envoi attend les fichiers et DIT pourquoi ; lus, ils partent dans l’ordre annoncé', async () => {
    const { ports, uploads } = recordingPorts();
    const [a, b] = [announced('a.jpg'), announced('b.jpg')];
    const host = await mount({ intent: 'share', payload: { kind: 'files', files: [a.entry, b.entry] } }, ports);
    await choose(host);
    await land(b, photo('b.jpg'));
    const button = sendButton(host);
    expect(button.disabled).toBe(true);
    expect(host.querySelector(`#${CSS.escape(button.getAttribute('aria-describedby') ?? 'absent')}`)?.textContent).toBe('Fichiers en cours de lecture : 1. L’envoi attend qu’ils soient prêts.');
    const caption = host.querySelector('textarea')!;
    await act(async () => void caption.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(uploads).toEqual([]);

    await land(a, photo('a.jpg'));
    expect(sendButton(host).disabled).toBe(false);
    expect(sendButton(host).hasAttribute('aria-describedby')).toBe(false);
    expect(host.textContent).not.toContain('en cours de lecture');
    await mounter.click(sendButton(host));
    await mounter.settle();
    expect(uploads).toEqual([['a.jpg', 'b.jpg']]);
  });

  test('un fichier perdu quitte la bande et se nomme ; les autres partent', async () => {
    const { ports, uploads } = recordingPorts();
    const [a, b] = [announced('a.jpg'), announced('film.mov')];
    const host = await mount({ intent: 'share', payload: { kind: 'files', files: [a.entry, b.entry] } }, ports);
    await choose(host);
    await land(b, null);
    await land(a, photo('a.jpg'));
    expect(host.querySelector('[data-send-lost]')?.textContent).toBe('Non reçu : film.mov');
    expect(tiles(host)).toHaveLength(1);
    await mounter.click(sendButton(host));
    await mounter.settle();
    expect(uploads).toEqual([['a.jpg']]);
  });

  test('au-delà de trois perdus, trois noms et le compte du reste', async () => {
    const host = await mount({ intent: 'share', payload: { kind: 'files', files: [photo('a.jpg')] }, lost: ['1.mov', '2.mov', '3.mov', '4.mov', '5.mov'] });
    expect(host.querySelector('[data-send-lost]')?.textContent).toBe('Non reçu : 1.mov, 2.mov, 3.mov, +2');
  });

  test('retirer une tuile pas encore lue : elle ne revient pas, et son échec ne se dit pas', async () => {
    const [a, b] = [announced('a.jpg'), announced('b.jpg')];
    const host = await mount({ intent: 'share', payload: { kind: 'files', files: [a.entry, b.entry] } });
    await mounter.click(host.querySelector<HTMLElement>('[data-send-piece-remove="1"]'));
    await land(b, null);
    await land(a, photo('a.jpg'));
    expect(tiles(host)).toHaveLength(1);
    expect(host.querySelector('[data-send-lost]')).toBeNull();
  });

  test('tout est perdu : la feuille le dit au lieu de se fermer, et le texte joint peut encore partir', async () => {
    const { ports, bodies } = recordingPorts();
    const a = announced('a.jpg');
    const host = await mount({ intent: 'share', payload: { kind: 'files', files: [a.entry] }, caption: 'Vue depuis Fourvière' }, ports);
    await choose(host);
    await land(a, null);
    expect(host.querySelector('[data-send-lost]')?.textContent).toBe('Non reçu : a.jpg');
    await mounter.click(sendButton(host));
    await mounter.settle();
    expect(bodies.map((body) => body['content'])).toEqual(['Vue depuis Fourvière']);
  });

  test('tout est perdu et rien n’est écrit : il n’y a rien à envoyer', async () => {
    const host = await mount({ intent: 'share', payload: { kind: 'files', files: [] }, lost: ['a.jpg'] });
    await choose(host);
    expect(sendButton(host).disabled).toBe(true);
    expect(host.querySelector('[data-send-lost]')?.textContent).toBe('Non reçu : a.jpg');
  });

  test('« Modifier dans le studio » et « Ajouter au Kernel » attendent les fichiers, puis les reçoivent', async () => {
    const kept: SendPayload[] = [];
    const a = announced('a.jpg');
    const file = photo('a.jpg');
    const host = await mount({ intent: 'share', payload: { kind: 'files', files: [a.entry] }, keep: { label: 'Ajouter au Kernel', run: (leaving) => void kept.push(leaving) } });
    expect(buttonNamed(host, 'Modifier dans le studio')?.hasAttribute('disabled')).toBe(true);
    expect(buttonNamed(host, 'Ajouter au Kernel')?.hasAttribute('disabled')).toBe(true);
    await land(a, file);
    await mounter.click(buttonNamed(host, 'Modifier dans le studio'));
    expect(takeStudioSeed()).toEqual({ files: [file], text: '' });
    await mounter.click(buttonNamed(host, 'Ajouter au Kernel'));
    expect(kept).toEqual([{ kind: 'files', files: [file] }]);
  });
});
