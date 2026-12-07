import { describe, expect, test } from 'bun:test';

import {
  LISTENING_ORBIT_CLOSING_GAP,
  estimatedGraphemeWidth,
  fittedOrbitText,
  orbitCircumference,
  orbitFontSize,
  orbitGraphemes,
  orbitPath,
  orbitRadius,
  orbitReach,
  orbitSide,
  showsListeningOrbit,
} from './listening-orbit';

/** La géométrie de l'orbite d'écoute (#22495), iso iOS `AvatarListeningOrbitLayout` et Android. */
describe('la géométrie de l’orbite', () => {
  test('un avatar de ligne (44) : police 8, rayon 33, carré 82 — les valeurs d’iOS et d’Android', () => {
    expect(orbitFontSize(44)).toBe(8);
    expect(orbitRadius(44)).toBe(33);
    expect(orbitSide(44)).toBe(82);
  });

  test('la police suit 17 % du diamètre, arrondie, jamais sous 8, et s’amortit sur un grand avatar (#22621)', () => {
    expect(orbitFontSize(30)).toBe(8);
    expect(orbitFontSize(56)).toBe(10);
    expect(orbitFontSize(90)).toBe(12);
    expect(orbitFontSize(200)).toBe(14);
  });

  test('le pied des lettres passe au-delà de l’anneau de story : rayon = avatar/2 + 3 + 2,5 + 1,5 + police/2', () => {
    expect(orbitRadius(56)).toBe(28 + 3 + 2.5 + 1.5 + 5);
  });

  test('la portée jusqu’au haut des lettres est la marge que la ligne réserve autour de l’avatar', () => {
    expect(orbitReach(44)).toBe(33 + 4 - 22);
  });

  test('sous 40 px, l’orbite ne se pose pas', () => {
    expect(showsListeningOrbit(39)).toBe(false);
    expect(showsListeningOrbit(40)).toBe(true);
  });

  test('le chemin commence en haut du cercle, au centre du carré', () => {
    expect(orbitPath(44)).toBe('M 41 8 a 33 33 0 1 1 0 66 a 33 33 0 1 1 0 -66');
  });
});

describe('ce qui tient sur le tour', () => {
  const circumference = orbitCircumference(44);

  test('un texte court tient entier, sans « … »', () => {
    const graphemes = orbitGraphemes('🎵 Navigue');
    const widths = graphemes.map((g) => estimatedGraphemeWidth(g, 8));
    expect(fittedOrbitText({ graphemes, widths, circumference, ellipsisWidth: 8 })).toEqual(graphemes);
  });

  test('un texte trop long se termine par « … » et laisse 12 % du tour vide', () => {
    const graphemes = orbitGraphemes('🎵 Une chanson au titre vraiment très très long · Une origine bavarde');
    const widths = graphemes.map((g) => estimatedGraphemeWidth(g, 8));
    const fitted = fittedOrbitText({ graphemes, widths, circumference, ellipsisWidth: 8 });
    expect(fitted.at(-1)).toBe('…');
    const kept = fitted.slice(0, -1);
    const used = kept.reduce((sum, g) => sum + estimatedGraphemeWidth(g, 8), 0) + 8;
    expect(used).toBeLessThanOrEqual(circumference * (1 - LISTENING_ORBIT_CLOSING_GAP));
    expect(kept).toEqual(graphemes.slice(0, kept.length));
  });

  test('un émoji composé ou un drapeau reste un seul graphème', () => {
    expect(orbitGraphemes('🇫🇷 👩‍💻')).toEqual(['🇫🇷', ' ', '👩‍💻']);
  });

  test('l’estimation sans moteur de mesure : pleine chasse pour un émoji, étroite pour i, moyenne ailleurs', () => {
    expect(estimatedGraphemeWidth('🎵', 10)).toBe(10);
    expect(estimatedGraphemeWidth('i', 10)).toBe(3);
    expect(estimatedGraphemeWidth('m', 10)).toBeCloseTo(5.8);
  });
});
