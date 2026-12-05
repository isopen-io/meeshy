import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import type { Attachment } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { filmstripScrollOffset } from '@/lib/view/media-stage';

import { MediaFilmstrip } from './media-filmstrip';

const photo = (id: string): Attachment =>
  ({ id, messageId: `m-${id}`, fileName: `${id}.jpg`, originalName: `${id}.jpg`, mimeType: 'image/jpeg', fileSize: 1, fileUrl: `/u/${id}.jpg`, uploadedBy: 'u', createdAt: '2026-09-20T10:00:00.000Z' }) as unknown as Attachment;

const items = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(photo);
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let container: HTMLDivElement;
let root: Root;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function mount(direction: 'ltr' | 'rtl', currentIndex: number, onSelect: (index: number) => void = () => {}): HTMLElement {
  container = document.createElement('div');
  container.style.direction = direction;
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<MediaFilmstrip items={items} currentIndex={currentIndex} onSelect={onSelect} language="fr" />));
  return container.querySelector<HTMLElement>('[data-filmstrip]')!;
}

describe('La pellicule — sens de lecture (#21530)', () => {
  test('de gauche à droite, la vignette courante est amenée par un décalage positif', () => {
    expect(mount('ltr', 3).scrollLeft).toBe(filmstripScrollOffset(3));
  });

  test('de droite à gauche, le décalage écrit est négatif', () => {
    expect(mount('rtl', 3).scrollLeft).toBe(-filmstripScrollOffset(3));
  });

  test('de droite à gauche, faire défiler choisit la même vignette que de gauche à droite', () => {
    const picked: number[] = [];
    const strip = mount('rtl', 0, (index) => picked.push(index));
    strip.scrollLeft = -filmstripScrollOffset(4);
    act(() => void strip.dispatchEvent(new Event('scroll')));
    expect(picked).toEqual([4]);
  });
});
