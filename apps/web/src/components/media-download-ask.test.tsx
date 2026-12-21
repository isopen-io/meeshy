import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { attachmentDefaults } from '@/lib/api/fixtures-base';
import type { Attachment } from '@/lib/api/types';
import { mediaDownloadStore } from '@/lib/media/media-download-preferences';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { resetMediaAcceptedForTests } from './media-download-ask';
import { MediaGrid } from './media-grid';

/**
 * (#25136) Mes médias et tout `blob:` ne s'affichent jamais « à télécharger » ;
 * l'acceptation d'un téléchargement survit au démontage de la rangée par le
 * virtualiseur.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  mediaDownloadStore().setPolicy('image', 'never');
});

afterAll(async () => {
  mediaDownloadStore().setPolicy('image', 'wifiAndGoodCellular');
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  resetMediaAcceptedForTests();
  act(() => root.unmount());
  container.remove();
});

const picture = (id: string, fileUrl: string): Attachment => ({
  ...attachmentDefaults,
  id,
  messageId: 'm-1',
  fileName: `${id}.jpg`,
  originalName: `${id}.jpg`,
  mimeType: 'image/jpeg',
  fileSize: 2_400_000,
  fileUrl,
  width: 1200,
  height: 800,
  uploadedBy: 'u-viewer',
  createdAt: '2026-12-20T10:00:00.000Z',
});

const SERVED = 'https://gate.meeshy.me/2026/12/u/p.webp';

function mount(items: readonly Attachment[], isMine = false): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<MediaGrid items={items} frame="box" languages={['fr']} fallbackLanguage="fr" onOpen={() => {}} {...(isMine ? { isMine } : {})} />);
  });
  return container;
}

const ask = (el: HTMLElement) => el.querySelector<HTMLButtonElement>('[data-media-download-ask]');
const shown = (el: HTMLElement) => el.querySelector('img[data-attachment-image]');

describe('« à télécharger » — jamais pour moi, jamais pour un blob (#25136)', () => {
  test('témoin de contrôle : le média d’un autre, hors politique, demande', () => {
    const el = mount([picture('ctl-1', SERVED)]);
    expect(ask(el)).not.toBeNull();
    expect(shown(el)).toBeNull();
  });

  test('mon média (isMine) s’affiche sans demander, même hors politique et servi par le serveur', () => {
    const el = mount([picture('mine-1', SERVED)], true);
    expect(ask(el)).toBeNull();
    expect(shown(el)).not.toBeNull();
  });

  test('une URL blob: ne demande jamais, même celle d’un autre message', () => {
    const el = mount([picture('blob-1', 'blob:http://localhost/aperçu')]);
    expect(ask(el)).toBeNull();
    expect(shown(el)).not.toBeNull();
  });

  test('dans une grille aussi : mes deux pièces s’affichent, sans demande', () => {
    const el = mount([picture('mine-2', SERVED), picture('mine-3', SERVED)], true);
    expect(ask(el)).toBeNull();
    expect(el.querySelectorAll('img[data-attachment-image]').length).toBe(2);
  });
});

describe('l’acceptation survit au démontage de la rangée (#25136)', () => {
  test('accepter, démonter (le virtualiseur), remonter : la pièce reste téléchargée', () => {
    const item = picture('accept-1', SERVED);
    const first = mount([item]);
    act(() => ask(first)!.click());
    expect(shown(first)).not.toBeNull();

    act(() => root.unmount());
    container.remove();
    const second = mount([item]);

    expect(ask(second)).toBeNull();
    expect(shown(second)).not.toBeNull();
  });

  test('l’acceptation est PAR PIÈCE : une autre pièce demande toujours', () => {
    const first = mount([picture('accept-2', SERVED)]);
    act(() => ask(first)!.click());
    act(() => root.unmount());
    container.remove();
    const other = mount([picture('accept-3', SERVED)]);
    expect(ask(other)).not.toBeNull();
  });
});
