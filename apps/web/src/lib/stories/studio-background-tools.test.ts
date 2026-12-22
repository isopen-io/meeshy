import { describe, expect, test } from 'bun:test';

import {
  studioBackgroundEditOpened,
  studioBackgroundEditResolved,
  studioBackgroundSections,
  studioBackgroundToolActions,
  studioBackgroundToolTapped,
} from './studio-background-tools';

/**
 * ÉDITER LE FOND PASSE PAR LES OUTILS DE DROITE (#8849, jumelle web de
 * `ComposerBackgroundTools` iOS, #8847) — directive porteur 2026-09-30 :
 * « l'édition de la vidéo ou image de fond ne doit plus ouvrir l'ancien
 * éditeur mais juste les outils de droite […] qui affichent les contrôleurs
 * en bas de la scène en masquant ce qui y serait ».
 */
describe('studioBackgroundSections — ce que le fond sert en ligne', () => {
  test('fond image : le Cadre et la description ; le filtre n’a qu’une porte, l’« Effet visuel » de la scène', () => {
    expect(studioBackgroundSections({ mediaType: 'image', retouching: false })).toEqual(['frame', 'describe']);
  });

  test('fond vidéo : ni filtre (il ne se cuit que dans une image, #8798)', () => {
    expect(studioBackgroundSections({ mediaType: 'video', retouching: false })).toEqual(['frame', 'describe']);
  });

  test('en retouche, ni description ni filtre : une image se recadre, une vidéo se coupe et se tait (#9136)', () => {
    expect(studioBackgroundSections({ mediaType: 'image', retouching: true })).toEqual(['frame', 'crop']);
    expect(studioBackgroundSections({ mediaType: 'video', retouching: true })).toEqual(['frame', 'trim', 'sound']);
  });
});

describe('studioBackgroundToolActions — les gestes du fond, à côté de ses outils', () => {
  test('reprendre une photo, passer au premier plan, retirer', () => {
    expect(studioBackgroundToolActions({ offersPhoto: true, overlayFree: true, retouching: false })).toEqual(['retake', 'forward', 'remove']);
  });

  test('un réel ne reprend pas de photo ; un calque déjà posé ferme le premier plan', () => {
    expect(studioBackgroundToolActions({ offersPhoto: false, overlayFree: false, retouching: false })).toEqual(['remove']);
  });

  test('en retouche, pivoter (#9160) et retirer', () => {
    expect(studioBackgroundToolActions({ offersPhoto: true, overlayFree: true, retouching: true })).toEqual(['rotate', 'remove']);
  });
});

describe('studioBackgroundEditOpened — toute porte d’édition du fond devient les outils en ligne', () => {
  const served = studioBackgroundSections({ mediaType: 'image', retouching: false });

  test('« Modifier le fond » : seul le rail droit paraît, rien d’ouvert en bas', () => {
    expect(studioBackgroundEditOpened({ requested: null, served })).toEqual({ open: null });
  });

  test('la tuile Cadre : le rail ET les contrôles du Cadre sous la scène', () => {
    expect(studioBackgroundEditOpened({ requested: 'frame', served })).toEqual({ open: 'frame' });
  });

  test('une section que ce fond ne sert pas : le rail seul, jamais un panneau sans effet', () => {
    expect(studioBackgroundEditOpened({ requested: 'crop', served: studioBackgroundSections({ mediaType: 'image', retouching: false }) })).toEqual({ open: null });
  });
});

describe('studioBackgroundToolTapped — toucher un outil ouvre ses contrôles, le retoucher les range', () => {
  test('ouvre, bascule, referme — le rail reste', () => {
    const cadre = studioBackgroundToolTapped('frame', { open: null });
    expect(cadre).toEqual({ open: 'frame' });
    expect(studioBackgroundToolTapped('describe', cadre)).toEqual({ open: 'describe' });
    expect(studioBackgroundToolTapped('frame', cadre)).toEqual({ open: null });
  });
});

describe('studioBackgroundEditResolved — l’édition ne survit pas à son fond', () => {
  test('un fond présent garde son édition', () => {
    expect(studioBackgroundEditResolved({ open: 'frame' }, { hasBackground: true, timelineOpen: false })).toEqual({ open: 'frame' });
  });

  test('fond retiré, défait par l’historique, ou frise ouverte : la scène revient', () => {
    expect(studioBackgroundEditResolved({ open: 'frame' }, { hasBackground: false, timelineOpen: false })).toBeNull();
    expect(studioBackgroundEditResolved({ open: null }, { hasBackground: true, timelineOpen: true })).toBeNull();
    expect(studioBackgroundEditResolved(null, { hasBackground: true, timelineOpen: false })).toBeNull();
  });
});

/** UNE IMAGE D'IDENTITÉ (#17256) — son format est imposé : ni recadrage libre
 * ni quart de tour, qui changeraient ses proportions ; le Cadre et le retrait
 * restent. */
describe('la retouche à format imposé', () => {
  test('le fond n’offre que le Cadre', () => {
    expect(studioBackgroundSections({ mediaType: 'image', retouching: true, formatLocked: true })).toEqual(['frame']);
  });

  test('ses gestes : retirer, sans pivoter', () => {
    expect(studioBackgroundToolActions({ offersPhoto: true, overlayFree: true, retouching: true, formatLocked: true })).toEqual(['remove']);
  });
});
