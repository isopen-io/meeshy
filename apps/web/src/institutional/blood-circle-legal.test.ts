import { describe, expect, test } from 'bun:test';

import { CURRENT_TERMS_VERSION } from '@meeshy/shared/types/terms';
import { PAGE_TERMS } from './terms';
import { pageText } from './text';

/**
 * LE CERCLE DE SANG DANS LES CGU (#25220, décisions porteur du 2026-12-20) : entrer dans un cercle de Sang implique
 * toute ouverture et tout partage avec ses membres. Le mode fantôme ne s'y applique pas (#25217) et une position
 * masquée ne peut plus être reçue que par eux (#25213). Les conditions INFORMENT ; elles ne valent pas accord
 * d'avance à un partage futur, et elles nomment la contrainte (analyse de conformité jointe à #25220).
 */
describe('le cercle de Sang dans les CGU', () => {
  const terms = pageText(PAGE_TERMS);

  test('entrer dans un cercle de Sang implique toute ouverture et tout partage avec ses membres', () => {
    expect(terms).toContain('Cercle de Sang');
    expect(terms).toMatch(/Entrer dans un cercle de Sang implique d'accepter toute ouverture et tout partage avec les personnes de ce cercle/);
  });

  test('aucun partage futur n’est accepté d’avance : chacun est nommé ici avant de s’appliquer', () => {
    expect(terms).toMatch(/chaque partage que Meeshy ajoute au Sang est nommé dans ces conditions avant de s'appliquer/);
    expect(terms).not.toMatch(/suivront la même règle/);
  });

  test('le mode fantôme ne s’y applique pas, trace par trace, dans les deux sens et à tout âge', () => {
    expect(terms).toMatch(/Le mode fantôme ne s'applique pas à votre cercle de Sang/);
    for (const trace of ['accusés de remise', 'accusés de lecture', 'vues de stories', 'présence dans la conversation', 'indicateur de frappe', 'médias que vous avez consultés']) {
      expect(terms).toContain(trace);
    }
    expect(terms).toMatch(/et vous recevez les siens/);
    expect(terms).toMatch(/Cela vaut quel que soit votre âge/);
  });

  test('une position masquée ne peut plus être reçue que par le cercle de Sang', () => {
    expect(terms).toMatch(/Si vous masquez votre position, seules les personnes de votre cercle de Sang peuvent encore la recevoir/);
  });

  test('la sortie est dite : ne pas rejoindre, faire redescendre de cercle, ou bloquer', () => {
    expect(terms).toMatch(/ne rejoignez pas de cercle de Sang avec elle, ou faites-la redescendre de cercle/);
    expect(terms).toMatch(/vos réglages s'appliquent de nouveau à elle/);
    expect(terms).toMatch(/La bloquer ferme tout/);
  });

  test('la contrainte est nommée, et le Sang n’est pas présenté comme une parenté vérifiée', () => {
    expect(terms).toMatch(/Personne ne doit vous obliger à entrer dans un cercle de Sang ni à y rester/);
    expect(terms).toMatch(/faites-le redescendre de cercle et signalez-le/);
    expect(terms).toMatch(/Le Sang n'est pas un lien de parenté : Meeshy ne vérifie ni l'identité des personnes ni le lien entre elles/);
  });

  test('la version des CGU avance avec le texte', () => {
    expect(PAGE_TERMS.mention).toBe('Dernière mise à jour : 20 décembre 2026');
    expect(CURRENT_TERMS_VERSION).toBe('2026-12-20');
  });
});
