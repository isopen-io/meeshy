import { describe, expect, test } from 'bun:test';

import { peekSignInHref } from './visitor-sign-in';

const nextOf = (target: string): string | null => new URL(target, 'http://localhost').searchParams.get('next');

describe('se connecter depuis l’aperçu d’un profil ramène à la personne qu’on regardait', () => {
  test('la connexion porte la fiche en `next`', () => {
    expect(new URL(peekSignInHref('kwame-mensah'), 'http://localhost').pathname).toBe('/login');
    expect(nextOf(peekSignInHref('kwame-mensah'))).toBe('/u/kwame-mensah');
  });
});
