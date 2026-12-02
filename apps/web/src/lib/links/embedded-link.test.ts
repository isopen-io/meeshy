import { describe, expect, test } from 'bun:test';

import { electEmbeddedLink, withoutEmbeddedLink } from './embedded-link';

/**
 * **LA CARTE REMPLACE SON LIEN (#21307, parapluie #21305).** Seul l'affichage
 * change : le texte stocké garde l'adresse (un ancien client la lit encore),
 * le texte LU ne la porte plus dès que la carte la représente.
 */

const POST_ID = '66f0c0ffee0000000000c0de';
const OTHER_ID = '66f0c0ffee0000000000beef';
const REEL = { kind: 'content', postId: POST_ID, type: 'REEL' } as const;
const TRACKED = { kind: 'tracked', token: 'VePnU2' } as const;

describe('withoutEmbeddedLink — le texte lu sans l’adresse que la carte représente', () => {
  test('le partage « 🔗 Reel by X: <lien> » s’efface entièrement, préfixe compris', () => {
    expect(withoutEmbeddedLink('🔗 Reel by elvira ndjiki: https://meeshy.me/l/VePnU2', { target: TRACKED })).toBe('');
  });

  test('le texte autour du lien reste, et la ligne du lien disparaît', () => {
    const text = 'Test for reels\n🔗 Reel by elvira ndjiki: https://meeshy.me/l/VePnU2';
    expect(withoutEmbeddedLink(text, { target: TRACKED })).toBe('Test for reels');
  });

  test('un lien au milieu d’une phrase part sans emporter la phrase', () => {
    const text = `Regarde https://meeshy.me/reel/${POST_ID} ce soir`;
    expect(withoutEmbeddedLink(text, { target: REEL })).toBe('Regarde ce soir');
  });

  test('une traduction qui a traduit le préfixe garde le même effacement', () => {
    expect(withoutEmbeddedLink('Bonjour\n🔗 Réel de elvira : https://meeshy.me/l/VePnU2', { target: TRACKED })).toBe('Bonjour');
  });

  test('seule l’adresse représentée part : un autre lien reste dans le texte', () => {
    const text = `https://meeshy.me/reel/${POST_ID} et https://meeshy.me/post/${OTHER_ID}`;
    expect(withoutEmbeddedLink(text, { target: REEL })).toBe(`et https://meeshy.me/post/${OTHER_ID}`);
  });

  test('une URL que la passerelle a rendue traçable se reconnaît sous son adresse d’origine', () => {
    const url = `https://meeshy.me/post/${POST_ID}`;
    const text = `Vu ça : ${url}`;
    expect(withoutEmbeddedLink(text, { target: { kind: 'content', postId: POST_ID, type: 'POST' }, trackingLinks: [{ token: 'Ab3xYz', url }] })).toBe('Vu ça :');
  });

  test('un texte sans l’adresse représentée revient tel quel, au caractère près', () => {
    const text = 'Rien à voir  \n\n\nici';
    expect(withoutEmbeddedLink(text, { target: REEL })).toBe(text);
  });
});

describe('electEmbeddedLink — le lien que la carte représente, élu comme la carte', () => {
  test('une adresse directe est représentée dès le squelette, et tant que la carte existe', () => {
    expect(electEmbeddedLink([REEL], [{ kind: 'loading' }])).toEqual(REEL);
    expect(electEmbeddedLink([REEL], [{ kind: 'unavailable' }])).toEqual(REEL);
  });

  test('une panne rend la main au lien : la carte ne s’affiche pas, l’adresse reste', () => {
    expect(electEmbeddedLink([REEL], [{ kind: 'failed' }])).toBeNull();
    expect(electEmbeddedLink([TRACKED], [{ kind: 'failed' }])).toBeNull();
  });

  test('un lien suivi qui ne désigne pas un contenu passe la main au suivant', () => {
    expect(electEmbeddedLink([TRACKED, REEL], [{ kind: 'none' }, { kind: 'loading' }])).toEqual(REEL);
    expect(electEmbeddedLink([TRACKED], [{ kind: 'none' }])).toBeNull();
  });

  test('un lien suivi résolu ou en résolution est représenté', () => {
    expect(electEmbeddedLink([TRACKED], [{ kind: 'loading' }])).toEqual(TRACKED);
    expect(electEmbeddedLink([TRACKED, REEL], [{ kind: 'content' }, { kind: 'loading' }])).toEqual(TRACKED);
  });
});
