import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'bun:test';

import { publicationVisualSeed } from '@meeshy/shared/utils/publication-visual-seed';
import { PUBLICATION_VISUAL_PALETTE_COLORS } from '@meeshy/shared/utils/publication-visual-palettes';

import { ContentCardImagerFace, IMAGER_EXCERPT_LIMIT, imagerBodyOf } from './content-card-imager-face';

/**
 * **LE VISUEL D'UNE PUBLICATION SANS MÉDIA (#21165, graine #21166).** La même
 * graine rend le même visuel, quel que soit le texte qu'on y pose ; le texte
 * suit la loi de taille de la planche (26 / 20 / 16 px, extrait de 140 signes
 * coupé à un mot).
 */

/** Les six identifiants de la planche, § 5. */
const IDS = ['674b1f0e9c3a2d0012ab34cd', '674b20a17e5f8c0013cd56ef', '674b2233aa01bc0014ef7890', '674b23c45b62de00150a1b2c', '674b2555c9d3f000162c3d4e', '674b26e6e0a41200174e5f60'];

const render = (id: string, text: string) => renderToStaticMarkup(<ContentCardImagerFace seed={publicationVisualSeed({ id })} text={text} height={350} />);

describe('le visuel Imager — même graine, même rendu', () => {
  test('deux rendus d’une même publication sont identiques', () => {
    IDS.forEach((id) => expect(render(id, 'Journée parfaite.')).toBe(render(id, 'Journée parfaite.')));
  });

  test('changer le texte ne change ni la palette, ni la police, ni l’orientation, ni le motif', () => {
    const attributes = (html: string) => html.match(/^<span[^>]*>/)?.[0].replace(/style="[^"]*"/, '');
    IDS.forEach((id) => expect(attributes(render(id, 'Un texte'))).toBe(attributes(render(id, 'Un tout autre texte, bien plus long'))));
  });

  test('la face porte ce que la graine a tiré : palette, typographie, inclinaison, alignement, motif', () => {
    IDS.forEach((id) => {
      const seed = publicationVisualSeed({ id });
      const html = render(id, 'Bonjour');
      expect(html).toContain(`data-content-card-imager="${PUBLICATION_VISUAL_PALETTE_COLORS[seed.paletteIndex]!.id}"`);
      expect(html).toContain(`data-typeface="${seed.typeface}"`);
      expect(html).toContain(`data-tilt="${seed.tilt}"`);
      expect(html).toContain(`data-align="${seed.alignment}"`);
      expect(html).toContain(`data-motif="${seed.motif}"`);
      expect(seed.motif === 'silence' ? html.includes('data-imager-motif') : html.includes(`data-imager-motif="${seed.motif}"`)).toBe(seed.motif !== 'silence');
    });
  });

  test('une humeur pose son émoji en grand au-dessus de son texte', () => {
    const html = renderToStaticMarkup(<ContentCardImagerFace seed={publicationVisualSeed({ id: IDS[3]! })} text="Journée parfaite." emoji="🌞" height={350} />);
    expect(html.indexOf('🌞')).toBeLessThan(html.indexOf('Journée parfaite.'));
  });
});

describe('le corps posé sur le visuel', () => {
  test('26 px jusqu’à 40 signes, 20 jusqu’à 90, 16 au-delà', () => {
    expect(imagerBodyOf('a'.repeat(40)).size).toBe(26);
    expect(imagerBodyOf('a'.repeat(41)).size).toBe(20);
    expect(imagerBodyOf('a'.repeat(90)).size).toBe(20);
    expect(imagerBodyOf('a'.repeat(91)).size).toBe(16);
  });

  test('au-delà de 140 signes, un extrait coupé à un mot, suivi de « … »', () => {
    const long = `${'mot '.repeat(50)}fin`;
    const { body } = imagerBodyOf(long);
    expect(body.endsWith('mot…')).toBe(true);
    expect(body.length).toBeLessThanOrEqual(IMAGER_EXCERPT_LIMIT + 1);
  });

  test('un texte court reste entier, rogné de ses blancs', () => {
    expect(imagerBodyOf('  Bonjour  ').body).toBe('Bonjour');
  });
});
