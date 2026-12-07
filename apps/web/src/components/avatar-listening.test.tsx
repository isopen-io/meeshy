import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';

import { Avatar } from './avatar';

/**
 * L'ÉCOUTE EN ORBITE AUTOUR DE L'AVATAR (#16729, #22495 G2) — le texte servi tourne
 * autour du cercle, décoratif, et le lecteur d'écran l'entend avec le nom.
 */

beforeAll(async () => {
  await loadInterfaceCatalog('fr');
});

const band = { glyph: '🎵', text: 'Clair de lune · Spotify', spoken: 'En ce moment : Clair de lune · Spotify' };

const render = (props: Readonly<Record<string, unknown>>) => renderToStaticMarkup(<Avatar initials="LP" color="#6366f1" size={90} name="Léa" {...props} />);

describe('l’orbite de l’écoute', () => {
  test('le texte servi tourne autour de l’avatar, une seule fois, sur un cercle qui part du haut', () => {
    const html = render({ listening: band });
    expect(html).toContain('data-listening-orbit');
    expect(html).toContain('class="listening-orbit-spin"');
    expect(html.split('🎵 Clair de lune · Spotify').length - 1).toBe(1);
    expect(html).toContain('d="M 74.5 15 a 59.5 59.5 0 1 1 0 119 a 59.5 59.5 0 1 1 0 -119"');
  });

  test('un texte trop long pour le tour se termine par « … »', () => {
    const html = render({ listening: { ...band, text: 'Une chanson au titre vraiment très très long, bien plus long que le tour · Une origine bavarde' }, size: 44 });
    expect(html).toMatch(/<textPath[^>]*>🎵 Une chanson[^<]*…<\/textPath>/);
  });

  test('le lecteur d’écran l’entend avec le nom, une seule fois', () => {
    const html = render({ listening: band });
    expect(html).toContain('aria-label="Léa, En ce moment : Clair de lune · Spotify"');
    expect(html).toMatch(/data-listening-orbit="" aria-hidden="true"/);
  });

  test('sans écoute : ni orbite, ni phrase', () => {
    const html = render({});
    expect(html).not.toContain('data-listening-orbit');
    expect(html).toContain('aria-label="Léa"');
  });

  test('sous 40 px, l’orbite ne se pose pas, mais l’écoute se dit encore', () => {
    const html = render({ listening: band, size: 32 });
    expect(html).not.toContain('data-listening-orbit');
    expect(html).toContain('En ce moment : Clair de lune · Spotify');
  });
});
