import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { GlyphSvg } from '@/components/glyph';
import { LINKS_GLYPHS } from '@/components/glyphs-links';
import { loadProfileNextCatalog } from '@/lib/i18n-profile-next-catalog';
import type { AddressGlyph } from '@meeshy/shared/utils/profile-addresses';

import { ProfileAddressesSection } from './user-profile-addresses';

/**
 * **« SES ADRESSES » SUR LA VITRINE D'UN AUTRE** (#19177, lot #18879) — la face
 * Liens n'existe plus : ce que la fiche SERT se range sur la Vitrine. La
 * section peint les adresses servies, dans l'ordre servi, sans rien inventer
 * quand le serveur ne sert rien.
 */

beforeAll(async () => {
  await loadProfileNextCatalog('fr');
});

type Served = {
  readonly id: string;
  readonly title: string;
  readonly url: string;
  readonly glyph: AddressGlyph;
  readonly trackedPath?: string;
};

const address = (overrides: Partial<Served> = {}): Served => ({
  id: 'a1',
  title: 'Portfolio',
  url: 'https://leomarchetti.photo',
  glyph: 'site',
  ...overrides,
});

describe('ProfileAddressesSection', () => {
  test('rien de servi ⇒ rien de peint, ni champ absent ni liste vide', () => {
    expect(renderToStaticMarkup(<ProfileAddressesSection language="fr" addresses={undefined} />)).toBe('');
    expect(renderToStaticMarkup(<ProfileAddressesSection language="fr" addresses={[]} />)).toBe('');
    expect(renderToStaticMarkup(<ProfileAddressesSection language="fr" addresses={[]} />)).toBe('');
  });

  test('les adresses servies sont peintes dans l’ordre servi, avec titre et hôte', () => {
    const html = renderToStaticMarkup(
      <ProfileAddressesSection
        language="fr"
        addresses={[
          address({ id: 'a2', title: 'Musique', url: 'https://soundcloud.com/aissa', glyph: 'music' }),
          address(),
        ]}
       
      />,
    );
    expect(html).toContain('data-profile-addresses');
    expect(html).toContain('Ses adresses');
    expect(html.indexOf('Musique')).toBeLessThan(html.indexOf('Portfolio'));
    expect(html).toContain('soundcloud.com/aissa');
    expect(html).toContain('leomarchetti.photo');
  });

  test('une adresse s’ouvre hors de l’application, annoncée par titre et hôte', () => {
    const html = renderToStaticMarkup(<ProfileAddressesSection language="fr" addresses={[address()]} />);
    expect(html).toMatch(/<a[^>]*href="https:\/\/leomarchetti\.photo"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
    expect(html).toContain('aria-label="Portfolio, leomarchetti.photo"');
  });

  test('le lien suivi prime sur l’URL directe, l’hôte affiché reste celui de l’adresse', () => {
    const html = renderToStaticMarkup(
      <ProfileAddressesSection language="fr" addresses={[address({ trackedPath: '/l/Ab3xYz' })]} />,
    );
    expect(html).toContain('href="/l/Ab3xYz"');
    expect(html).not.toContain('href="https://leomarchetti.photo"');
    expect(html).toContain('aria-label="Portfolio, leomarchetti.photo"');
  });

  test('chaque adresse porte le glyphe choisi par son propriétaire', () => {
    /* Le trait du glyphe, pas sa taille : la section peut le dessiner à sa
       échelle, ce qui compte est le glyphe choisi, pas un autre. */
    const glyphPath = (name: keyof typeof LINKS_GLYPHS): string => {
      const svg = renderToStaticMarkup(<GlyphSvg glyph={LINKS_GLYPHS[name]} size={16} />);
      const found = / d="([^"]+)"/u.exec(svg);
      expect(found).not.toBeNull();
      return found?.[1] ?? '';
    };
    const site = renderToStaticMarkup(<ProfileAddressesSection language="fr" addresses={[address()]} />);
    const music = renderToStaticMarkup(<ProfileAddressesSection language="fr" addresses={[address({ glyph: 'music' })]} />);
    const photos = renderToStaticMarkup(<ProfileAddressesSection language="fr" addresses={[address({ glyph: 'photos' })]} />);
    expect(site).toContain(`d="${glyphPath('globeHemisphereWest')}"`);
    expect(music).toContain(`d="${glyphPath('vinylRecord')}"`);
    expect(photos).toContain(`d="${glyphPath('camera')}"`);
    expect(music).not.toContain(`d="${glyphPath('globeHemisphereWest')}"`);
  });
});
