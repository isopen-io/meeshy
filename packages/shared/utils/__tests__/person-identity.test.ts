import { describe, expect, it } from 'vitest';
import {
  IDENTITY_REF_CAPABILITY,
  identityVersion,
  reducedToIdentityRef,
  withIdentityVersion,
} from '../person-identity';

const ring = { pack: 'meeshy-rings', item: 'aurore', origin: 'builtin', contract: null } as const;
const ada = { id: '64b000000000000000000001', username: 'ada', displayName: 'Ada L.', avatar: 'https://cdn.meeshy.me/a.jpg' };

describe('une personne servie porte la version de son identité (#23242)', () => {
  it('la version est une empreinte courte et stable : seize caractères hexadécimaux (64 bits de SHA-256), la même à chaque calcul', () => {
    const version = identityVersion({ ...ada, profileDecor: { avatarRing: ring } });
    expect(version).toMatch(/^[0-9a-f]{16}$/);
    expect(identityVersion({ ...ada, profileDecor: { avatarRing: { ...ring } } })).toBe(version);
  });

  it('changer le nom, le pseudo, l’avatar ou le contour change la version', () => {
    const base = identityVersion({ ...ada, profileDecor: { avatarRing: ring } });
    const variants = [
      { ...ada, displayName: 'Ada', profileDecor: { avatarRing: ring } },
      { ...ada, username: 'ada2', profileDecor: { avatarRing: ring } },
      { ...ada, avatar: 'https://cdn.meeshy.me/b.jpg', profileDecor: { avatarRing: ring } },
      { ...ada, profileDecor: { avatarRing: { ...ring, item: 'braise' } } },
      { ...ada },
    ];
    for (const variant of variants) expect(identityVersion(variant)).not.toBe(base);
  });

  it('un contour RETIRÉ change la version : un client qui la compare apprend le retrait', () => {
    expect(identityVersion({ ...ada })).not.toBe(identityVersion({ ...ada, profileDecor: { avatarRing: ring } }));
  });

  it('les champs voisins (présence, rôle, identifiant) n’entrent pas dans la version', () => {
    const plain = identityVersion(ada);
    expect(identityVersion({ ...ada, isOnline: true, lastActiveAt: '2026-12-11T00:00:00Z', role: 'admin', id: 'autre' } as typeof ada)).toBe(plain);
  });

  it('absent et null se valent : une colonne non renseignée ne fait pas deux versions', () => {
    expect(identityVersion({ username: 'ada', displayName: null, avatar: null })).toBe(identityVersion({ username: 'ada' }));
  });

  it('withIdentityVersion pose la version sur une identité de compte complète, rien sur une identité partielle', () => {
    expect(withIdentityVersion({ ...ada }).identityVersion).toBe(identityVersion(ada));
    expect('identityVersion' in withIdentityVersion({ id: ada.id, username: 'ada' })).toBe(false);
  });

  it('la capacité s’appelle identity-ref', () => {
    expect(IDENTITY_REF_CAPABILITY).toBe('identity-ref');
  });
});

describe('une personne décrite se réduit à son identifiant et sa version, sans rien perdre (#23242)', () => {
  it('retire nom, pseudo, avatar et contour, garde tout le reste', () => {
    const served = { ...ada, profileDecor: { avatarRing: ring }, isOnline: false, lastActiveAt: null };
    const version = identityVersion(served);
    expect(reducedToIdentityRef({ ...served, identityVersion: version })).toEqual({
      id: ada.id,
      isOnline: false,
      lastActiveAt: null,
      identityVersion: version,
    });
  });

  it('ne réduit pas une personne dont ce qui est servi n’est pas l’identité de son compte (nom local, avatar local)', () => {
    const accountVersion = identityVersion(ada);
    const local = { ...ada, displayName: 'Surnom local', identityVersion: accountVersion };
    expect(reducedToIdentityRef(local)).toEqual(local);
  });

  it('ne réduit pas une personne sans version (invité, identité partielle)', () => {
    const guest = { id: 'p1', username: 'ano_x', displayName: 'Invité', avatar: null };
    expect(reducedToIdentityRef(guest)).toEqual(guest);
  });

  // Audit #23242 : une empreinte de 32 bits se force hors ligne (un nom choisi pour garder la version d'un autre) ;
  // la version est le préfixe de 64 bits du SHA-256 de la forme canonique.
  it('la version est le préfixe de 64 bits du SHA-256 de la forme canonique', async () => {
    const { createHash } = await import('node:crypto');
    const identity = { username: 'zoé', displayName: 'Zoé 🌸', avatar: 'https://x/a.webp', profileDecor: null };
    const canonical = JSON.stringify(['zoé', 'Zoé 🌸', 'https://x/a.webp', null]);
    expect(identityVersion(identity)).toBe(createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 16));
    const long = { username: 'u', displayName: 'x'.repeat(200), avatar: null };
    expect(identityVersion(long)).toBe(createHash('sha256').update(JSON.stringify(['u', 'x'.repeat(200), null, null]), 'utf8').digest('hex').slice(0, 16));
  });
});
