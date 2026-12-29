import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { previewUrlCacheSizeForTests, resetPreviewUrlCacheForTests } from '@/lib/send/attachment-preview-url';
import { pendingAttachmentOf } from '@/lib/send/attachments';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CommentComposer } from './comment-composer';
import { Composer } from './composer';
import { PendingTilesOpening } from './pending-tiles-opening';

/**
 * #26812 — **UNE PIÈCE CHOISIE SE VOIT AU MOMENT DU CHOIX.** Le plateau arrive
 * dans son propre chunk : tant qu'il n'est pas là, sa place est déjà prise, une
 * tuile par pièce, avec l'image choisie et un cercle.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  resetPreviewUrlCacheForTests();
});

function mount(node: React.ReactElement): HTMLDivElement {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(node));
  return container;
}

const fileOf = (name: string, type: string) => new File([new Uint8Array([1])], name, { type });

const openings = (el: ParentNode) => [...el.querySelectorAll('[data-pending-tile-opening]')];
const tiles = (el: ParentNode) => el.querySelectorAll('[data-pending-tile], [data-pending-tile-opening]');

function pick(input: HTMLInputElement | null, files: readonly File[]): void {
  if (input === null) throw new Error('sélecteur absent');
  Object.defineProperty(input, 'files', { configurable: true, value: files });
  act(() => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

describe('la place du plateau, avant son chunk', () => {
  test('une tuile par pièce, nommée : l’image choisie se montre, et chacune porte un cercle', () => {
    const el = mount(<PendingTilesOpening pending={[pendingAttachmentOf(fileOf('plage.png', 'image/png')), pendingAttachmentOf(fileOf('notes.pdf', 'application/pdf'))]} />);
    const [image, document_] = openings(el);
    expect(openings(el)).toHaveLength(2);
    expect(image?.querySelector('img')?.getAttribute('src')).toMatch(/^blob:/);
    expect(document_?.querySelector('img')).toBeNull();
    expect(openings(el).map((tile) => tile.querySelector('[data-kit-progress-ring]')?.getAttribute('data-form'))).toEqual(['indeterminate', 'indeterminate']);
    expect(el.textContent).toContain('plage.png');
    expect(el.textContent).toContain('notes.pdf');
  });

  test('l’adresse de l’image est celle du plateau qui suit : une seule par pièce', () => {
    mount(<PendingTilesOpening pending={[pendingAttachmentOf(fileOf('plage.png', 'image/png'))]} />);
    expect(previewUrlCacheSizeForTests()).toBe(1);
  });

  test('sans pièce, rien ne prend la place', () => {
    expect(mount(<PendingTilesOpening pending={[]} />).childElementCount).toBe(0);
  });
});

describe('la tuile paraît dans le geste même', () => {
  test('composeur de message', () => {
    const el = mount(<Composer onSend={() => undefined} />);
    pick(el.querySelector('[data-composer-library]'), [fileOf('plage.png', 'image/png'), fileOf('dune.png', 'image/png')]);
    expect(tiles(el)).toHaveLength(2);
  });

  test('composeur de commentaire', () => {
    const el = mount(<CommentComposer language="fr" canWrite onSend={async () => ({ ok: true })} />);
    pick(el.querySelector('[data-comment-attach-input]'), [fileOf('plage.png', 'image/png')]);
    expect(tiles(el)).toHaveLength(1);
  });
});
