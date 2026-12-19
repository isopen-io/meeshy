import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ThreadError, ThreadRefused, ThreadSkeleton } from './thread-states';

beforeAll(() => {
  ensureHappyDomRegistered();
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

describe('ThreadRefused — D-6, aucun titre ni membre (#5650)', () => {
  const html = renderToStaticMarkup(<ThreadRefused />);

  test('porte la phrase attendue et un lien de retour', () => {
    expect(html).toContain('Cette conversation n’est pas accessible');
    expect(html).toContain('Elle n’existe pas, ou vous n’en êtes pas membre.');
    expect(html).toContain('Retour aux conversations');
  });

  test('ne révèle AUCUN titre ni compte de membres', () => {
    expect(html).not.toContain('participants');
  });
});

describe('ThreadError', () => {
  test('« Impossible de charger le fil » et un bouton Réessayer', () => {
    const html = renderToStaticMarkup(<ThreadError onRetry={() => {}} />);
    expect(html).toContain('Impossible de charger le fil');
    expect(html).toContain('Réessayer');
  });
});

describe('ThreadSkeleton', () => {
  const html = renderToStaticMarkup(<ThreadSkeleton />);

  test('aria-busy et huit lignes', () => {
    expect(html).toContain('aria-busy="true"');
    // Chaque ligne porte un avatar rond (48 avatars/lignes ⇒ 8 occurrences).
    const rowCount = (html.match(/height:88px/g) ?? []).length;
    expect(rowCount).toBe(8);
  });

  test('un lien de retour reste présent pendant le chargement', () => {
    expect(html).toContain('Retour');
  });

  test('les bulles fantômes sont les squelettes à reflet du kit, alternées comme iOS', () => {
    const host = document.createElement('div');
    host.innerHTML = html;
    const rows = [...host.querySelectorAll<HTMLElement>('[aria-busy="true"] > div')];
    expect(rows.length).toBe(8);
    const outgoing = rows.map((row) => row.classList.contains('justify-end'));
    expect(outgoing).toEqual([false, true, false, true, false, true, false, true]);
    const avatars = rows.map((row) => row.querySelector('[data-kit-skeleton][data-shape="circle"]') !== null);
    expect(avatars).toEqual(outgoing.map((side) => !side));
    expect(rows.every((row) => row.querySelector('[data-kit-skeleton][data-shape="line"]') !== null)).toBe(true);
  });
});
