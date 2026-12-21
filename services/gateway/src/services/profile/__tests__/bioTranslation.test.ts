/**
 * #19395 — la bio d'une fiche est servie dans la langue du lecteur, avec sa langue
 * d'origine : la descente du Prisme (`resolvePrismTranslation`) sur les traductions
 * rangées, jamais sur un texte qui n'est plus celui de la bio.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { bioSourceHash, servedBioFields, bioTargetsToRequest } from '../bioTranslation';

const BIO_FR = 'Je suis une designeuse et je vis à Lyon avec mes deux chats.';
const entree = (text: string, bio: string = BIO_FR) => ({ text, translationModel: 'nllb', confidenceScore: 1, sourceHash: bioSourceHash(bio) });
const ligne = (surcharge: Record<string, unknown> = {}) => ({
  bio: BIO_FR,
  bioLanguage: 'fr',
  bioTranslations: { it: entree('Sono una designer e vivo a Lione con i miei due gatti.') },
  deactivatedAt: null,
  ...surcharge,
});

describe('#19395 — servedBioFields : la bio dans la langue du lecteur', () => {
  it('sert la traduction italienne à un lecteur au prisme [it, fr], avec la langue d’origine', () => {
    expect(servedBioFields(ligne(), ['it', 'fr'])).toEqual({
      bioLanguage: 'fr',
      bioTranslation: { language: 'it', text: 'Sono una designer e vivo a Lione con i miei due gatti.' },
    });
  });

  it('descend au rang 2 quand le rang 1 manque (témoin sur un rang autre que le premier)', () => {
    const row = ligne({ bioTranslations: { es: entree('Soy diseñadora y vivo en Lyon con mis dos gatos.') } });
    expect(servedBioFields(row, ['it', 'es', 'fr']).bioTranslation).toEqual({ language: 'es', text: 'Soy diseñadora y vivo en Lyon con mis dos gatos.' });
  });

  it('la langue d’origine concourt à son rang : prisme [fr, it] ⇒ l’original, bioTranslation nul', () => {
    expect(servedBioFields(ligne(), ['fr', 'it'])).toEqual({ bioLanguage: 'fr', bioTranslation: null });
  });

  it('un lecteur dont aucune langue n’est rangée reçoit l’original (jamais « la première traduction »)', () => {
    expect(servedBioFields(ligne(), ['de'])).toEqual({ bioLanguage: 'fr', bioTranslation: null });
  });

  it('une traduction rangée pour une AUTRE bio n’est jamais servie', () => {
    const row = ligne({ bioTranslations: { it: entree('Vecchia bio.', 'Ancienne bio de la personne.') } });
    expect(servedBioFields(row, ['it', 'fr']).bioTranslation).toBeNull();
  });

  it('une fiche fermée (compte désactivé) ne sert ni langue ni traduction', () => {
    expect(servedBioFields(ligne({ deactivatedAt: new Date() }), ['it'])).toEqual({});
  });

  it('une bio vide ne sert ni langue ni traduction', () => {
    expect(servedBioFields(ligne({ bio: '   ' }), ['it'])).toEqual({});
  });

  it('une ligne ancienne sans langue stockée est étiquetée par détection', () => {
    expect(servedBioFields(ligne({ bioLanguage: null, bioTranslations: null }), ['fr']).bioLanguage).toBe('fr');
  });
});

describe('#19395 — bioTargetsToRequest : ce qu’il reste à demander au translator', () => {
  it('demande la langue du lecteur quand rien n’est rangé', () => {
    expect(bioTargetsToRequest(ligne({ bioTranslations: null }), ['it', 'fr'])).toEqual({ source: 'fr', targets: ['it'] });
  });

  it('ne demande rien quand le rang 1 est déjà rangé', () => {
    expect(bioTargetsToRequest(ligne(), ['it', 'fr'])).toBeNull();
  });

  it('ne demande rien quand la bio est déjà dans la langue du lecteur', () => {
    expect(bioTargetsToRequest(ligne({ bioTranslations: null }), ['fr', 'it'])).toBeNull();
  });

  it('ne demande rien pour une fiche fermée ni pour un lecteur sans langue', () => {
    expect(bioTargetsToRequest(ligne({ deactivatedAt: new Date(), bioTranslations: null }), ['it'])).toBeNull();
    expect(bioTargetsToRequest(ligne({ bioTranslations: null }), [])).toBeNull();
  });
});
