/**
 * #19395 — la fiche sert la bio dans le Prisme du lecteur, à CÔTÉ de `bio` inchangé ;
 * rien ne part à côté d'une fiche fermée, et la carte brute ne sort jamais.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

const trigger = jest.fn<any>(async () => undefined);
jest.mock('../../../../services/profile/BioTranslationService', () => ({
  startBioTranslation: () => ({ trigger }),
}));
const setnx = jest.fn<any>(async () => true);
jest.mock('../../../../services/CacheStore', () => ({ getCacheStore: () => ({ setnx }) }));

import { withServedBio } from '../../../../routes/users/profile-bio';
import { buildPublicProfile } from '../../../../routes/users/public-profile';
import { bioSourceHash } from '../../../../services/profile/bioTranslation';

const BIO = 'Je suis une designeuse et je vis à Lyon avec mes deux chats.';
const LECTEUR = '507f1f77bcf86cd799439022';
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const requete = (viewerId: string | null) =>
  ({ authContext: viewerId ? { isAuthenticated: true, registeredUser: { id: viewerId } } : { isAuthenticated: false } }) as never;
const passerelle = (langues: Record<string, unknown>) =>
  ({ prisma: { user: { findUnique: jest.fn<any>(async () => ({ systemLanguage: null, regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null, ...langues })) } } }) as never;
const fiche = (surcharge: Record<string, unknown> = {}) => ({
  id: '507f1f77bcf86cd799439011',
  bio: BIO,
  bioLanguage: 'fr',
  bioTranslations: { it: { text: 'Sono una designer.', sourceHash: bioSourceHash(BIO) } },
  deactivatedAt: null,
  ...surcharge,
});

describe('#19395 — withServedBio', () => {
  it('lecteur au prisme [it, fr] : bioTranslation italienne, bioLanguage fr, bio inchangée, carte brute retirée', async () => {
    const servi = await withServedBio(passerelle({ systemLanguage: 'it', regionalLanguage: 'fr' }), requete(LECTEUR), fiche()) as Record<string, unknown>;
    expect(servi.bio).toBe(BIO);
    expect(servi.bioLanguage).toBe('fr');
    expect(servi.bioTranslation).toEqual({ language: 'it', text: 'Sono una designer.' });
    expect(servi).not.toHaveProperty('bioTranslations');
    expect(trigger).not.toHaveBeenCalled();
  });

  it('bio déjà dans la langue du lecteur ⇒ bioTranslation nul', async () => {
    const servi = await withServedBio(passerelle({ systemLanguage: 'fr' }), requete(LECTEUR), fiche()) as Record<string, unknown>;
    expect(servi.bioTranslation).toBeNull();
    expect(servi.bioLanguage).toBe('fr');
  });

  it('fiche fermée (compte désactivé) ⇒ aucun champ de bio ni de traduction, aucune demande', async () => {
    const servi = await withServedBio(passerelle({ systemLanguage: 'it' }), requete(LECTEUR), fiche({ deactivatedAt: new Date() })) as Record<string, unknown>;
    expect(servi).not.toHaveProperty('bioLanguage');
    expect(servi).not.toHaveProperty('bioTranslation');
    expect(servi).not.toHaveProperty('bioTranslations');
    expect(trigger).not.toHaveBeenCalled();
  });

  it('traduction absente : l’original est servi et la demande part une fois, vers la langue du lecteur', async () => {
    const servi = await withServedBio(passerelle({ systemLanguage: 'es' }), requete(LECTEUR), fiche()) as Record<string, unknown>;
    await flush();
    expect(servi.bioTranslation).toBeNull();
    expect(trigger).toHaveBeenCalledWith({ userId: '507f1f77bcf86cd799439011', bio: BIO, source: 'fr', targets: ['es'] });
  });

  it('un cache indisponible ne coûte jamais la fiche : la demande échoue en silence, l’original est servi', async () => {
    setnx.mockImplementationOnce(() => { throw new Error('cache store not initialized'); });
    const servi = await withServedBio(passerelle({ systemLanguage: 'de' }), requete(LECTEUR), fiche()) as Record<string, unknown>;
    await flush();
    expect(servi.bio).toBe(BIO);
    expect(servi.bioTranslation).toBeNull();
  });

  it('lecteur anonyme : l’original et sa langue, aucune demande', async () => {
    trigger.mockClear();
    const servi = await withServedBio(passerelle({}), requete(null), fiche()) as Record<string, unknown>;
    expect(servi.bioTranslation).toBeNull();
    expect(servi.bioLanguage).toBe('fr');
    expect(trigger).not.toHaveBeenCalled();
  });

  it('?fields= sans les deux champs : rien n’est ajouté ni demandé', async () => {
    trigger.mockClear();
    const servi = await withServedBio(passerelle({ systemLanguage: 'es' }), requete(LECTEUR), fiche(), new Set(['bio'])) as Record<string, unknown>;
    expect(servi).not.toHaveProperty('bioTranslation');
    expect(servi).not.toHaveProperty('bioLanguage');
    expect(trigger).not.toHaveBeenCalled();
  });

  it('buildPublicProfile ne laisse jamais sortir la carte brute', () => {
    expect(buildPublicProfile(fiche() as never)).not.toHaveProperty('bioTranslations');
  });
});
