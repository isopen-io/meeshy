/**
 * #23991 — L'ÉTRANGLEMENT DE L'ANNONCE DE FRAPPE, éprouvé comme UNITÉ.
 *
 * L'éviction par TAILLE vivait dans la suite du handler, qui la déclenchait en
 * écrivant 1 001 entrées à la main dans une carte privée puis en appelant une
 * méthode privée. Son ATTENTE ne change pas ; sa PLACE, si — c'est désormais
 * celle où la règle vit, et elle s'exerce par le chemin public.
 *
 * L'horloge est INJECTÉE plutôt que simulée : l'unité n'a pas de minuterie, donc
 * `jest.useFakeTimers` n'a rien à lui apprendre, et une horloge passée en
 * paramètre rend chaque frontière de fenêtre exacte au lieu d'approchée.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import {
  TypingAnnounceThrottle,
  TYPING_THROTTLE_MS,
  TYPING_THROTTLE_TTL_MS,
  TYPING_THROTTLE_CLEANUP_SIZE,
} from '../typingAnnounceThrottle';

/** Une horloge qu'on avance à la main. */
function clock(start = 1_000_000) {
  let value = start;
  return { now: () => value, advance: (ms: number) => { value += ms; }, set: (at: number) => { value = at; } };
}

describe('TypingAnnounceThrottle', () => {
  it('admet la première annonce et coalesce les suivantes dans la fenêtre', () => {
    const time = clock();
    const throttle = new TypingAnnounceThrottle(time.now);

    expect(throttle.admits('alice', 'conv-1')).toBe(true);
    time.advance(TYPING_THROTTLE_MS - 1);
    expect(throttle.admits('alice', 'conv-1')).toBe(false);
  });

  it('rouvre la fenêtre une fois sa durée écoulée', () => {
    const time = clock();
    const throttle = new TypingAnnounceThrottle(time.now);

    throttle.admits('alice', 'conv-1');
    time.advance(TYPING_THROTTLE_MS);
    expect(throttle.admits('alice', 'conv-1')).toBe(true);
  });

  it('une fenêtre est par (compte, conversation) — et c’est ce qui rend deux sockets d’un même compte indiscernables dans un fil', () => {
    const time = clock();
    const throttle = new TypingAnnounceThrottle(time.now);

    expect(throttle.admits('alice', 'conv-1')).toBe(true);
    // Même compte, AUTRE fil : la fenêtre ne le concerne pas.
    expect(throttle.admits('alice', 'conv-2')).toBe(true);
    // Autre compte, même fil : idem.
    expect(throttle.admits('bob', 'conv-1')).toBe(true);
    // Même couple : coalescé, quel que soit le socket qui a posé la question.
    expect(throttle.admits('alice', 'conv-1')).toBe(false);
  });

  it('la rétractation ROUVRE la fenêtre — « envoyer puis taper le suivant »', () => {
    const time = clock();
    const throttle = new TypingAnnounceThrottle(time.now);

    throttle.admits('alice', 'conv-1');
    throttle.forget('alice', 'conv-1');

    // Sans cette réouverture, la salve NEUVE serait avalée par la fenêtre de la
    // précédente — le chemin le plus fréquent du composeur.
    expect(throttle.admits('alice', 'conv-1')).toBe(true);
  });

  it('la purge par compte ne touche que ce compte', () => {
    const time = clock();
    const throttle = new TypingAnnounceThrottle(time.now);
    throttle.admits('alice', 'conv-1');
    throttle.admits('alice', 'conv-2');
    throttle.admits('bob', 'conv-1');

    throttle.forgetUser('alice');

    expect(throttle.armedKeys()).toEqual(['bob:conv-1']);
  });

  it('l’éviction par TTL retire les fenêtres périmées et garde les vives', () => {
    const time = clock();
    const throttle = new TypingAnnounceThrottle(time.now);
    throttle.admits('old', 'conv');
    time.advance(TYPING_THROTTLE_TTL_MS + 1);
    throttle.admits('fresh', 'conv');

    throttle.evictStale();

    expect(throttle.armedKeys()).toEqual(['fresh:conv']);
  });

  it('une écriture au-delà du seuil évince AVANT d’écrire — la carte est bornée ENTRE deux tics', () => {
    const time = clock();
    const throttle = new TypingAnnounceThrottle(time.now);

    for (let i = 0; i <= TYPING_THROTTLE_CLEANUP_SIZE; i++) throttle.admits(`user-${i}`, 'conv');
    expect(throttle.armedKeys()).toHaveLength(TYPING_THROTTLE_CLEANUP_SIZE + 1);

    // Toutes périment, puis une écriture de plus franchit le seuil.
    time.advance(TYPING_THROTTLE_TTL_MS + 1);
    expect(throttle.admits('late', 'conv')).toBe(true);

    expect(throttle.armedKeys()).toEqual(['late:conv']);
  });

  it('armedAt rend l’instant d’armement, et rien pour une clé jamais armée', () => {
    const time = clock(42_000);
    const throttle = new TypingAnnounceThrottle(time.now);
    throttle.admits('alice', 'conv-1');

    expect(throttle.armedAt('alice', 'conv-1')).toBe(42_000);
    expect(throttle.armedAt('alice', 'conv-2')).toBeUndefined();
  });

  it('forgetAll rouvre tout', () => {
    const time = clock();
    const throttle = new TypingAnnounceThrottle(time.now);
    throttle.admits('alice', 'conv-1');
    throttle.admits('bob', 'conv-2');

    throttle.forgetAll();

    expect(throttle.armedKeys()).toEqual([]);
  });
});
