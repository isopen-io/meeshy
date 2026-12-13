import { describe, expect, test } from 'bun:test';

import { PAGE_PRIVACY } from './privacy';
import { PAGE_TERMS } from './terms';
import { pageText } from './text';

/**
 * LA VILLE DES PUBLICATIONS EST ANNONCÉE (décision porteur du 2026-12-06) : par défaut, chaque
 * publication porte la ville d'où elle part, jamais la position précise, et l'utilisateur la
 * coupe dans ses réglages. Un produit qui joint une position sans que ses conditions le disent
 * collecterait plus qu'il ne promet.
 */
describe('la localisation des publications dans les textes légaux', () => {
  test('les CGU annoncent la ville jointe par défaut, jamais la position précise, et comment la couper', () => {
    const terms = pageText(PAGE_TERMS);
    expect(terms).toMatch(/Par défaut, chaque publication[^.]*ville/);
    expect(terms).toMatch(/position précise n'est jamais enregistrée/);
    expect(terms).toMatch(/adresse ou un lieu[^.]*exact, qui apparaît sur la carte/);
    expect(terms).toContain('Joindre ma ville à mes publications');
    expect(PAGE_TERMS.mention).toBe('Dernière mise à jour : 10 décembre 2026');
  });

  test('la politique de confidentialité range la ville parmi les informations collectées', () => {
    const privacy = pageText(PAGE_PRIVACY);
    expect(privacy).toMatch(/ville d'où vous publiez[^.]*jamais votre position précise/);
    expect(privacy).toContain('Joindre ma ville à mes publications');
  });
});
