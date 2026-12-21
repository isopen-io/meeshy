import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Avatar } from './avatar';

/**
 * LES PASTILLES D'UN AVATAR SONT DESSINÉES, JAMAIS ÉCRITES (#25388, gate de verbosité #17584) — le mood, l'icône de
 * cercle et le chiffre de la batterie se peignent par-dessus l'avatar sans ajouter un seul mot à l'écran : leur glyphe
 * voyage par `data-drawn-glyph` et se peint en pseudo-élément ; l'avatar les dit au lecteur d'écran avec le nom.
 */

beforeAll(async () => {
  ensureHappyDomRegistered();
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const BADGES = ['[data-mood]', '[data-avatar-circle]', '[data-avatar-battery]'] as const;

const mount = (): HTMLElement => {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(
    <Avatar
      initials="AD"
      color="#6366f1"
      size={120}
      name="Ada"
      mood="🎉"
      circle={{ level: 'CLOSE', icon: '🔥', spoken: 'Proche' }}
      battery={{ tone: 'low', level: 18, charging: false, spoken: '18 %' }}
    />,
  );
  return host;
};

describe('les pastilles n’ajoutent aucun mot', () => {
  test('mood, cercle et batterie sont posés, sans aucun nœud de texte', () => {
    const host = mount();
    for (const selector of BADGES) {
      const badge = host.querySelector(selector);
      expect(badge).not.toBeNull();
      expect(badge?.textContent?.trim()).toBe('');
    }
  });

  test('chaque glyphe voyage par data-drawn-glyph', () => {
    const drawn = [...mount().querySelectorAll('[data-drawn-glyph]')].map((node) => node.getAttribute('data-drawn-glyph'));
    for (const glyph of ['🎉', '🔥', '18']) expect(drawn).toContain(glyph);
  });

  test('la feuille de l’avatar peint le glyphe, muet pour le lecteur d’écran', () => {
    const css = readFileSync(new URL('../styles/avatar.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\[data-drawn-glyph\]::before\s*\{[^}]*content:\s*attr\(data-drawn-glyph\)\s*\/\s*''/);
  });
});
