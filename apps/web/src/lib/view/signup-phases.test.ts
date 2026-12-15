import { describe, expect, test } from 'bun:test';

import { isPhoneValid } from '../signup-form';
import {
  INITIAL_SIGNUP_PROGRESS,
  nextSignupProgress,
  phoneRefusalShown,
  signupPhase,
  signupReady,
  identityEditorOpen,
  type SignupObservation,
} from './signup-phases';

/**
 * L'INSCRIPTION EN PHASES VIVANTES (#8288) — la LOI, sans DOM.
 *
 * Téléphone d'abord ; l'adresse paraît quand le numéro est donné — et
 * seulement alors, il n'y a plus rien à passer (#9343) ;
 * les deux puces (`@pseudo`, langue) paraissent quand l'adresse est cohérente.
 * Rien de ce qui est paru ne se referme.
 */

const observe = (over: Partial<SignupObservation> = {}): SignupObservation => ({
  phoneGiven: false,
  emailValid: false,
  ...over,
});

describe('phase 1 — le téléphone d’abord', () => {
  test('à l’ouverture, seule la phase du téléphone est là', () => {
    expect(signupPhase(INITIAL_SIGNUP_PROGRESS)).toBe('phone');
  });

  test('un numéro incomplet n’ouvre rien', () => {
    expect(nextSignupProgress(INITIAL_SIGNUP_PROGRESS, observe())).toBe(INITIAL_SIGNUP_PROGRESS);
  });

  test('un numéro est DONNÉ quand il est plausible — jamais sur une saisie en cours', () => {
    expect(isPhoneValid('')).toBe(false);
    expect(isPhoneValid('0612')).toBe(false);
    expect(isPhoneValid('06 12 34 56 78')).toBe(true);
  });

  test('sans numéro donné, une adresse valide n’ouvre RIEN — la phase du téléphone ne se passe pas (#9343)', () => {
    expect(nextSignupProgress(INITIAL_SIGNUP_PROGRESS, observe({ emailValid: true }))).toBe(INITIAL_SIGNUP_PROGRESS);
  });
});

describe('phase 2 — l’adresse paraît', () => {
  test('quand le numéro est donné', () => {
    const progress = nextSignupProgress(INITIAL_SIGNUP_PROGRESS, observe({ phoneGiven: true }));
    expect(progress.emailShown).toBe(true);
    expect(signupPhase(progress)).toBe('email');
  });

});

describe('phase 3 — les deux puces paraissent', () => {
  test('quand l’adresse est cohérente', () => {
    const email = nextSignupProgress(INITIAL_SIGNUP_PROGRESS, observe({ phoneGiven: true }));
    const card = nextSignupProgress(email, observe({ phoneGiven: true, emailValid: true }));
    expect(card.identityShown).toBe(true);
    expect(signupPhase(card)).toBe('identity');
  });

  test('jamais avant l’adresse : une adresse valide sans numéro n’ouvre pas les puces', () => {
    const progress = nextSignupProgress(INITIAL_SIGNUP_PROGRESS, observe({ emailValid: true }));
    expect(progress.identityShown).toBe(false);
  });

  test('MONOTONE — corriger son adresse ne referme ni l’adresse ni les puces', () => {
    const card = nextSignupProgress(
      nextSignupProgress(INITIAL_SIGNUP_PROGRESS, observe({ phoneGiven: true })),
      observe({ phoneGiven: true, emailValid: true }),
    );
    expect(nextSignupProgress(card, observe())).toBe(card);
  });
});

describe('« S’inscrire »', () => {
  const identity = { emailShown: true, identityShown: true } as const;

  test('présent mais INACTIF avant les puces', () => {
    expect(signupReady({ progress: INITIAL_SIGNUP_PROGRESS, formReady: true })).toBe(false);
  });

  test('actif dès la phase 3 — l’inscription sans code est permise (#8238)', () => {
    expect(signupReady({ progress: identity, formReady: true })).toBe(true);
  });

  test('inactif tant qu’un champ porte un refus', () => {
    expect(signupReady({ progress: identity, formReady: false })).toBe(false);
  });
});

describe('la zone que `@pseudo` replie (#23998)', () => {
  test('fermée au repos', () => {
    expect(identityEditorOpen({ requested: false, refused: false })).toBe(false);
  });

  test('ouverte à la demande', () => {
    expect(identityEditorOpen({ requested: true, refused: false })).toBe(true);
  });

  test('ouverte D’ELLE-MÊME par un refus, et tant qu’il tient', () => {
    expect(identityEditorOpen({ requested: false, refused: true })).toBe(true);
  });
});

describe('le refus du numéro se dit SOUS le champ, au bon moment (#9343)', () => {
  test('pendant la première frappe, rien — l’adresse ne paraît pas au troisième chiffre, le refus non plus', () => {
    expect(phoneRefusalShown({ refusal: 'too-short', checked: false, progress: INITIAL_SIGNUP_PROGRESS })).toBe(false);
  });

  test('le champ quitté avec un numéro implausible ⇒ le refus se dit', () => {
    expect(phoneRefusalShown({ refusal: 'too-short', checked: true, progress: INITIAL_SIGNUP_PROGRESS })).toBe(true);
  });

  test('un numéro donné puis effacé ⇒ l’absence se dit aussitôt', () => {
    const shown = { emailShown: true, identityShown: false };
    expect(phoneRefusalShown({ refusal: 'missing', checked: false, progress: shown })).toBe(true);
  });

  test('un numéro plausible ⇒ aucun refus, quoi qu’on ait touché', () => {
    expect(phoneRefusalShown({ refusal: null, checked: true, progress: { emailShown: true, identityShown: true } })).toBe(false);
  });
});
