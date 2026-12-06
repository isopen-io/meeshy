/**
 * @jest-environment node
 *
 * L'IMAGE D'APERÇU D'UNE PERSONNE NE PORTE QUE LE NIVEAU PUBLIC (#19396, chantier #18857).
 *
 * La carte `PersonOgCard` est la LISTE FERMÉE de ce que l'image montre : les témoins la lisent
 * par ses entrées, jamais par les pixels. Un champ qu'elle n'a pas ne peut pas fuir.
 */

import { describe, it, expect } from '@jest/globals';
import { authorAccentColor } from '@meeshy/shared/utils/conversation-colors';
import { personOgCard, personOgVersion, personOgImageUrl, type PersonUnfurlSource } from '../../../../services/linkUnfurl/person';

const ORIGIN = 'https://meeshy.me';

const source = (o: Partial<PersonUnfurlSource> = {}): PersonUnfurlSource => ({
  id: '66f0c0ffee0000000000aaaa',
  username: 'amani',
  displayName: 'Amani Diallo',
  avatar: '2026/10/66f0c0ffee0000000000aaaa/avatar.png',
  banner: '2026/10/66f0c0ffee0000000000aaaa/banniere.jpg',
  bio: 'Je traduis des poèmes wolof.',
  city: 'Dakar',
  cityCircle: 'PUBLIC',
  profileAccentColor: '#FF6B6B',
  isActive: true,
  deletedAt: null,
  deactivatedAt: null,
  hidesFromSearch: false,
  systemLanguage: 'fr',
  regionalLanguage: 'wo',
  customDestinationLanguage: null,
  ...o
});

const carte = (o: Partial<PersonUnfurlSource> = {}, theme: 'light' | 'dark' = 'light') => {
  const card = personOgCard({ source: source(o), origin: ORIGIN, theme });
  if (card === null) throw new Error('carte attendue');
  return card;
};

describe('La carte ne porte que le niveau Public', () => {
  it('les entrées sont fermées : nom, pseudo, bio, ville Public, accent, avatar, adresse, thème', () => {
    const card = carte();
    expect(Object.keys(card).sort()).toEqual(['accent', 'address', 'avatar', 'bio', 'city', 'languages', 'name', 'profileUrl', 'theme', 'userId', 'username']);
    expect(card).toMatchObject({
      name: 'Amani Diallo',
      username: 'amani',
      bio: 'Je traduis des poèmes wolof.',
      city: 'Dakar',
      accent: '#FF6B6B',
      address: 'meeshy.me/@amani',
      profileUrl: 'https://meeshy.me/u/amani',
      avatar: { key: '2026/10/66f0c0ffee0000000000aaaa/avatar.png' },
      languages: ['fr', 'wo']
    });
  });

  it('les langues déclarées, dans l’ordre du Prisme, normalisées et sans doublon — jamais la locale appareil', () => {
    expect(carte({ systemLanguage: 'FR', regionalLanguage: 'en-US', customDestinationLanguage: 'fr' }).languages).toEqual(['fr', 'en']);
    expect(carte({ systemLanguage: null, regionalLanguage: null, customDestinationLanguage: null }).languages).toEqual([]);
  });

  it('la ville d’un cercle autre que Public ne part pas', () => {
    for (const cercle of ['FRIEND', 'COMMUNITY', 'BLOOD', null, 'N’IMPORTE QUOI']) {
      const card = carte({ cityCircle: cercle });
      expect(card.city).toBeNull();
      expect(JSON.stringify(card)).not.toContain('Dakar');
    }
  });

  it('un avatar qui n’est pas dans le stockage n’a pas de clé : rien n’est allé chercher', () => {
    expect(carte({ avatar: 'https://cdn.exemple.org/moi.png' }).avatar).toBeNull();
    expect(carte({ avatar: null }).avatar).toBeNull();
  });

  it('un compte désactivé, supprimé, inactif ou caché de la recherche n’a pas de carte', () => {
    for (const o of [{ isActive: false }, { deletedAt: new Date() }, { deactivatedAt: new Date() }, { hidesFromSearch: true }]) {
      expect(personOgCard({ source: source(o), origin: ORIGIN, theme: 'light' })).toBeNull();
    }
    expect(personOgCard({ source: null, origin: ORIGIN, theme: 'light' })).toBeNull();
  });
});

describe('La couleur d’accent est celle de la personne', () => {
  it('la teinte choisie, sinon l’accent calculé du nom, comme les clients', () => {
    expect(carte({ profileAccentColor: '#4ECDC4' }).accent).toBe('#4ECDC4');
    expect(carte({ profileAccentColor: null }).accent).toBe(authorAccentColor('66f0c0ffee0000000000aaaa', 'Amani Diallo'));
    expect(carte({ profileAccentColor: '#123456' }).accent).toBe(authorAccentColor('66f0c0ffee0000000000aaaa', 'Amani Diallo'));
  });
});

describe('L’empreinte nomme tout ce que l’image montre', () => {
  it('stable pour la même vitrine', () => {
    expect(personOgVersion(carte())).toBe(personOgVersion(carte()));
  });

  it.each([
    ['la bio', { bio: 'Autre bio.' }],
    ['le nom', { displayName: 'Amani D.' }],
    ['l’avatar', { avatar: '2026/11/66f0c0ffee0000000000aaaa/neuf.png' }],
    ['l’accent', { profileAccentColor: '#3498DB' }],
    ['la ville Public', { city: 'Thiès' }],
    ['les langues', { regionalLanguage: 'en' }]
  ])('%s change ⇒ une autre empreinte', (_, change) => {
    expect(personOgVersion(carte(change))).not.toBe(personOgVersion(carte()));
  });

  it('la variante sombre a sa propre empreinte', () => {
    expect(personOgVersion(carte({}, 'dark'))).not.toBe(personOgVersion(carte({}, 'light')));
  });

  it('un champ que l’image ne montre pas ne la renouvelle pas (la bannière, le cercle de la ville)', () => {
    expect(personOgVersion(carte({ banner: 'autre/banniere.jpg' }))).toBe(personOgVersion(carte()));
  });
});

describe('Un pseudo long reste ENTIER là où il sert d’adresse', () => {
  const long = 'aissa_ndiaye-designer_sonore_dakar_2019_x';

  it('le QR, l’adresse courte et l’adresse de l’image portent le pseudo entier, jamais une forme raccourcie', () => {
    const card = carte({ username: long });
    expect(card.username).toBe(long);
    expect(card.profileUrl).toBe(`https://meeshy.me/u/${long}`);
    expect(card.address).toBe(`meeshy.me/@${long}`);
    expect(personOgImageUrl({ card })).toBe(`/api/v1/people/${long}/og.png?v=${personOgVersion(card)}`);
  });
});

describe('L’adresse de l’image que la page annonce', () => {
  it('la route de la passerelle, l’empreinte, et ?theme=dark pour le sombre', () => {
    const light = carte();
    const dark = carte({}, 'dark');
    expect(personOgImageUrl({ card: light })).toBe(`/api/v1/people/amani/og.png?v=${personOgVersion(light)}`);
    expect(personOgImageUrl({ card: dark })).toBe(`/api/v1/people/amani/og.png?theme=dark&v=${personOgVersion(dark)}`);
  });
});
