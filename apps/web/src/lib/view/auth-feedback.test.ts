import { beforeAll, describe, expect, test } from 'bun:test';

import type { ApiFailure, ApiResult } from '../api/http';
import { loadInterfaceCatalog, translate } from '../i18n-catalog';
import {
  placeLoginFailure,
  placeMagicLinkValidationFailure,
  placeSignupFailure,
  resolveForgotPasswordOutcome,
  resolveResetPasswordOutcome,
  resetTokenProvenSpent,
  resetTokenRequiresSecondFactor,
  resolveResetTokenState,
  resolveVerifyEmailOutcome,
  type ForgotPasswordData,
  type PhoneConflict,
} from './auth-feedback';

/**
 * LE PLACEMENT D'UN REFUS (#5555, T5/T6) — miroir de la table
 * `SignupViewModel.field(forServerName:)` / `field(forCode:)`
 * (`apps/ios/Meeshy/Features/Auth/Signup/SignupViewModel.swift:222-240`) et
 * de ses copies de refus (réseau, conflit de numéro).
 */

function failure(overrides: Partial<ApiFailure> = {}): ApiFailure {
  return { ok: false, status: 400, error: 'Données invalides', ...overrides };
}

// `placeLoginFailure` sert désormais depuis le catalogue (101w) : il faut que
// les langues testées soient chargées avant tout appel.
beforeAll(async () => {
  await loadInterfaceCatalog('fr');
  await loadInterfaceCatalog('en');
});

describe('placeSignupFailure — le champ vise directement une saisie', () => {
  test('field:"email" ⇒ sous e-mail', () => {
    const result = placeSignupFailure(failure({ status: 409, code: 'EMAIL_TAKEN', field: 'email' }), 'fr');
    expect(result.fieldErrors.email).toBeDefined();
    expect(result.bannerError).toBeNull();
  });

  /**
   * LA TABLE A CHANGÉ (#6479). `username` se repliait sur le nom affiché parce
   * qu'aucune saisie ne le portait. L'écran montre et ENVOIE désormais le
   * pseudo : un refus qui le vise doit se poser SOUS lui, sinon le message
   * accuse un champ que l'utilisateur n'a pas touché.
   */
  test('field:"username" ⇒ sous le PSEUDO, qui a maintenant sa saisie', () => {
    const result = placeSignupFailure(failure({ status: 400, code: 'VALIDATION_ERROR', field: 'username' }), 'fr');
    expect(result.fieldErrors.username).toBeDefined();
    expect(result.fieldErrors.displayName).toBeUndefined();
    expect(result.fieldErrors.email).toBeUndefined();
  });

  /**
   * La contrepartie d'ENVOYER le pseudo : une collision est un REFUS, plus un
   * renommage silencieux. Les trois valeurs libres que la passerelle sert avec
   * lui sont ce qui empêche ce refus d'être un mur — et elles doivent traverser
   * jusqu'à l'écran.
   */
  test('USERNAME_TAKEN porte les trois pseudos libres jusqu’à l’écran', () => {
    const result = placeSignupFailure(
      failure({
        status: 409,
        code: 'USERNAME_TAKEN',
        field: 'username',
        suggestions: ['ada-l', 'ada-lovelace2', 'ada1815'],
      }),
      'fr',
    );
    expect(result.fieldErrors.username).toBeDefined();
    expect(result.usernameSuggestions).toEqual(['ada-l', 'ada-lovelace2', 'ada1815']);
  });

  test('tout autre refus ne propose AUCUN pseudo', () => {
    const result = placeSignupFailure(failure({ status: 400, code: 'VALIDATION_ERROR', field: 'email' }), 'fr');
    expect(result.usernameSuggestions).toEqual([]);
  });

  test('field:"phoneCountryCode" ⇒ sous téléphone (même saisie que phoneNumber)', () => {
    const result = placeSignupFailure(failure({ status: 400, code: 'VALIDATION_ERROR', field: 'phoneCountryCode' }), 'fr');
    expect(result.fieldErrors.phoneNumber).toBeDefined();
  });
});

/**
 * #8082 — un refus de SCHÉMA porte le texte d'Ajv (« body/username must NOT
 * have more than 16 characters ») : anglais, technique. Il se pose sous son
 * champ, mais dans la langue du lecteur.
 */
describe('placeSignupFailure — un refus de schéma sur le pseudo parle au lecteur', () => {
  test('VALIDATION_ERROR sur username ⇒ la règle du pseudo, jamais le texte Ajv', () => {
    const result = placeSignupFailure(
      failure({ status: 400, code: 'VALIDATION_ERROR', field: 'username', error: 'body/username must NOT have more than 16 characters' }),
      'fr',
    );
    expect(result.fieldErrors.username).toBeDefined();
    expect(result.fieldErrors.username).not.toContain('must NOT');
    expect(result.fieldErrors.username).toContain('16');
    expect(result.bannerError).toBeNull();
  });
});

describe('placeSignupFailure — le CODE vise un champ quand la charge n’en nomme aucun', () => {
  test('EMAIL_TAKEN sans field ⇒ e-mail + showSignIn', () => {
    const result = placeSignupFailure(failure({ status: 409, code: 'EMAIL_TAKEN' }), 'fr');
    expect(result.fieldErrors.email).toBeDefined();
    expect(result.showSignIn).toBe(true);
  });

  test('USERNAME_TAKEN sans field ⇒ nom affiché', () => {
    const result = placeSignupFailure(failure({ status: 409, code: 'USERNAME_TAKEN' }), 'fr');
    expect(result.fieldErrors.displayName).toBeDefined();
  });

  test('PHONE_INVALID sans field ⇒ téléphone', () => {
    const result = placeSignupFailure(failure({ status: 400, code: 'PHONE_INVALID' }), 'fr');
    expect(result.fieldErrors.phoneNumber).toBeDefined();
  });
});

describe('placeSignupFailure — code inconnu ⇒ bandeau générique + code adjoint, JAMAIS le texte serveur brut (#5325)', () => {
  test('code inconnu, sans field', () => {
    const result = placeSignupFailure(failure({ status: 500, code: 'SOMETHING_WEIRD', error: 'body must have required property x' }), 'fr');
    expect(Object.keys(result.fieldErrors)).toHaveLength(0);
    expect(result.bannerError).not.toBeNull();
    expect(result.bannerError).not.toContain('body must have required property');
    expect(result.bannerError).toContain('SOMETHING_WEIRD');
  });

  test('sans code du tout ⇒ le STATUT HTTP sert de repère', () => {
    const result = placeSignupFailure(failure({ status: 500, error: 'Internal Server Error' }), 'fr');
    expect(result.bannerError).toContain('500');
    expect(result.bannerError).not.toContain('Internal Server Error');
  });
});

describe('placeSignupFailure — hors ligne', () => {
  test('status:0 ⇒ bandeau hors-ligne, jamais un champ', () => {
    const result = placeSignupFailure(failure({ status: 0, error: 'Failed to fetch' }), 'fr');
    expect(Object.keys(result.fieldErrors)).toHaveLength(0);
    expect(result.bannerError).not.toBeNull();
    expect(result.bannerError).not.toContain('Failed to fetch');
  });
});

describe('placeSignupFailure — 429, le VRAI délai, jamais le jeton machine (#5912)', () => {
  test('retryAfter:300 ⇒ « 5 minutes », jamais « instant » ni RATE_LIMIT_EXCEEDED', () => {
    const result = placeSignupFailure(failure({ status: 429, code: 'RATE_LIMIT_EXCEEDED', error: 'RATE_LIMIT_EXCEEDED', retryAfter: 300 }), 'fr');
    expect(result.bannerError).toContain('5 minutes');
    expect(result.bannerError).not.toContain('instant');
    expect(result.bannerError).not.toContain('RATE_LIMIT_EXCEEDED');
    expect(Object.keys(result.fieldErrors)).toHaveLength(0);
  });

  test('retryAfter:45 (moins d’une minute, arrondi au-dessus) ⇒ « une minute »', () => {
    const result = placeSignupFailure(failure({ status: 429, code: 'RATE_LIMIT_EXCEEDED', error: 'RATE_LIMIT_EXCEEDED', retryAfter: 45 }), 'fr');
    expect(result.bannerError).toContain('une minute');
  });

  test('retryAfter ABSENT ⇒ repli sans délai inventé, toujours pas le jeton machine', () => {
    const result = placeSignupFailure(failure({ status: 429, code: 'RATE_LIMIT_EXCEEDED', error: 'RATE_LIMIT_EXCEEDED' }), 'fr');
    expect(result.bannerError).not.toContain('RATE_LIMIT_EXCEEDED');
    expect(result.bannerError).not.toContain('instant');
  });
});

describe('placeSignupFailure — conflit de numéro (register.ts:301-331)', () => {
  test('⇒ message SOUS téléphone, jamais le bandeau', () => {
    const conflict: PhoneConflict = { kind: 'phone-conflict' };
    const result = placeSignupFailure(conflict, 'fr');
    expect(result.fieldErrors.phoneNumber).toBeDefined();
    expect(result.bannerError).toBeNull();
  });
});

/**
 * 102w — même défaut que la connexion en 101w, un écran plus loin : la prose
 * d'échec de l'inscription (hors ligne, conflit de numéro, règle du pseudo,
 * 429, refus générique) partait en français brut sur un écran par ailleurs
 * entièrement traduit (`signup.*`). Ce témoin est DISCRIMINANT : il ne peut pas
 * passer si un littéral français revenait, car il exige `en !== fr` ET l'égalité
 * exacte au catalogue anglais.
 */
describe('placeSignupFailure — les textes suivent la langue d’interface (102w)', () => {
  test('bandeaux : chaque texte diffère entre fr et en, et vaut le catalogue', () => {
    const offline = failure({ status: 0, error: 'Failed to fetch' });
    const rateLimited = failure({ status: 429, code: 'RATE_LIMIT_EXCEEDED', error: 'RATE_LIMIT_EXCEEDED', retryAfter: 300 });
    const generic = failure({ status: 500, code: 'SOMETHING_WEIRD', error: 'body must have required property x' });

    expect(placeSignupFailure(offline, 'en').bannerError).not.toBe(placeSignupFailure(offline, 'fr').bannerError);
    expect(placeSignupFailure(offline, 'en').bannerError).toBe(translate('en', 'signup.error.offline'));

    expect(placeSignupFailure(rateLimited, 'en').bannerError).not.toBe(placeSignupFailure(rateLimited, 'fr').bannerError);
    expect(placeSignupFailure(rateLimited, 'en').bannerError).toBe(translate('en', 'signup.error.rateLimitedIn.other', { minutes: '5' }));

    expect(placeSignupFailure(generic, 'en').bannerError).not.toBe(placeSignupFailure(generic, 'fr').bannerError);
    expect(placeSignupFailure(generic, 'en').bannerError).toBe(translate('en', 'signup.error.generic', { code: 'SOMETHING_WEIRD' }));
  });

  test('429 sans retryAfter ⇒ le repli suit la langue, jamais un délai inventé', () => {
    const f = failure({ status: 429, code: 'RATE_LIMIT_EXCEEDED', error: 'RATE_LIMIT_EXCEEDED' });
    expect(placeSignupFailure(f, 'en').bannerError).not.toBe(placeSignupFailure(f, 'fr').bannerError);
    expect(placeSignupFailure(f, 'en').bannerError).toBe(translate('en', 'signup.error.rateLimited'));
  });

  test('429 à une minute près ⇒ la variante singulière, suivant la langue', () => {
    const f = failure({ status: 429, code: 'RATE_LIMIT_EXCEEDED', error: 'RATE_LIMIT_EXCEEDED', retryAfter: 45 });
    expect(placeSignupFailure(f, 'en').bannerError).toBe(translate('en', 'signup.error.rateLimitedIn.one'));
    expect(placeSignupFailure(f, 'fr').bannerError).toBe(translate('fr', 'signup.error.rateLimitedIn.one'));
  });

  test('champs : conflit de numéro et règle du pseudo suivent la langue, le {max} en paramètre', () => {
    const conflict: PhoneConflict = { kind: 'phone-conflict' };
    expect(placeSignupFailure(conflict, 'en').fieldErrors.phoneNumber).not.toBe(
      placeSignupFailure(conflict, 'fr').fieldErrors.phoneNumber,
    );
    expect(placeSignupFailure(conflict, 'en').fieldErrors.phoneNumber).toBe(translate('en', 'signup.error.phoneConflict'));

    const rule = failure({ status: 400, code: 'VALIDATION_ERROR', field: 'username', error: 'body/username must NOT have more than 16 characters' });
    expect(placeSignupFailure(rule, 'en').fieldErrors.username).not.toBe(placeSignupFailure(rule, 'fr').fieldErrors.username);
    expect(placeSignupFailure(rule, 'en').fieldErrors.username).not.toContain('must NOT');
    expect(placeSignupFailure(rule, 'en').fieldErrors.username).toContain('16');
  });
});

describe('placeLoginFailure — cinq textes DISTINCTS, jamais vides', () => {
  const invalid = placeLoginFailure(failure({ status: 401, code: 'INVALID_CREDENTIALS', error: 'Identifiants invalides' }), 'fr');
  const locked = placeLoginFailure(failure({ status: 423, code: 'USER_LOCKED', error: 'User Locked Error' }), 'fr');
  const passwordNotSet = placeLoginFailure(failure({ status: 401, code: 'PASSWORD_NOT_SET', error: 'Password Not Set Error' }), 'fr');
  const throttled = placeLoginFailure(failure({ status: 429, error: 'RATE_LIMIT_EXCEEDED' }), 'fr');
  const offline = placeLoginFailure(failure({ status: 0, error: 'Failed to fetch' }), 'fr');

  test('aucun message n’est vide', () => {
    for (const m of [invalid.message, locked.message, passwordNotSet.message, throttled.message, offline.message]) {
      expect(m.length).toBeGreaterThan(0);
    }
  });

  test('un compte verrouillé ou sans mot de passe a son propre texte, distinct de l’excès de tentatives : cinq messages distincts (#25972, #25369)', () => {
    expect(locked.message).not.toBe(throttled.message);
    expect(passwordNotSet.message).not.toBe(invalid.message);
    const set = new Set([invalid.message, locked.message, passwordNotSet.message, throttled.message, offline.message]);
    expect(set.size).toBe(5);
  });

  test('aucun ne reproduit le texte technique brut du serveur', () => {
    expect(locked.message).not.toContain('User Locked Error');
    expect(passwordNotSet.message).not.toContain('Password Not Set Error');
    expect(throttled.message).not.toContain('RATE_LIMIT_EXCEEDED');
  });
});

describe('placeLoginFailure — 401 et 429 restent neutres, 423 et le compte sans mot de passe aident (#25972, décision #25369)', () => {
  const languages = ['fr', 'en', 'es', 'de', 'it', 'pt', 'ar'] as const;
  const accountWords = /compte|account|cuenta|konto|conta|حساب/i;

  beforeAll(async () => {
    await Promise.all(languages.map((language) => loadInterfaceCatalog(language)));
  });

  for (const language of languages) {
    test(`« ${language} » : 401 et 429 ne nomment aucun compte`, () => {
      const statuses = [
        failure({ status: 401, code: 'INVALID_CREDENTIALS', error: 'x' }),
        failure({ status: 401, error: 'x' }),
        failure({ status: 429, error: 'RATE_LIMIT_EXCEEDED' }),
      ];
      for (const f of statuses) {
        expect(placeLoginFailure(f, language).message).not.toMatch(accountWords);
      }
    });

    test(`« ${language} » : 423 dit que le compte est verrouillé, avec le texte d’iOS`, () => {
      const viaStatus = placeLoginFailure(failure({ status: 423, error: 'User Locked Error' }), language).message;
      const viaCode = placeLoginFailure(failure({ status: 400, code: 'USER_LOCKED', error: 'x' }), language).message;
      expect(viaStatus).toBe(translate(language, 'login.error.locked'));
      expect(viaCode).toBe(viaStatus);
      expect(viaStatus).toMatch(accountWords);
      expect(viaStatus).not.toBe(translate(language, 'login.error.rateLimited'));
    });

    test(`« ${language} » : un compte sans mot de passe est dirigé vers le lien par e-mail (#6424)`, () => {
      const message = placeLoginFailure(failure({ status: 401, code: 'PASSWORD_NOT_SET', error: 'x' }), language).message;
      expect(message).toBe(translate(language, 'login.error.passwordNotSet'));
      expect(message).not.toBe(translate(language, 'login.error.invalidCredentials'));
    });

    test(`« ${language} » : un numéro déjà pris ne nomme aucun compte`, () => {
      const conflict: PhoneConflict = { kind: 'phone-conflict' };
      expect(placeSignupFailure(conflict, language).fieldErrors.phoneNumber).not.toMatch(accountWords);
    });
  }
});

describe('placeLoginFailure — un compte verrouillé dit à quelle heure réessayer (#25978)', () => {
  const languages = ['fr', 'en', 'es', 'de', 'it', 'pt', 'ar'] as const;
  const now = new Date('2026-12-22T14:17:00.000Z');
  const lockedUntil = '2026-12-22T14:32:00.000Z';
  const when = { now, timeZone: 'UTC' };

  beforeAll(async () => {
    await Promise.all(languages.map((language) => loadInterfaceCatalog(language)));
  });

  for (const language of languages) {
    test(`« ${language} » : l’heure de fin du verrou, au format de la langue, dans le texte du catalogue`, () => {
      const time = new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(new Date(lockedUntil));
      const message = placeLoginFailure(failure({ status: 423, code: 'USER_LOCKED', error: 'x', lockedUntil }), language, when).message;
      expect(message).toBe(translate(language, 'login.error.lockedUntil', { time }));
      expect(message).toContain(time);
      expect(message).not.toBe(translate(language, 'login.error.locked'));
    });
  }

  test('un verrou qui finit un AUTRE jour dit aussi la date', () => {
    const later = '2026-12-24T09:05:00.000Z';
    const message = placeLoginFailure(failure({ status: 423, code: 'USER_LOCKED', error: 'x', lockedUntil: later }), 'fr', when).message;
    const dated = new Intl.DateTimeFormat('fr', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(new Date(later));
    expect(message).toBe(translate('fr', 'login.error.lockedUntil', { time: dated }));
  });

  test('sans `lockedUntil`, mal formé ou déjà passé, le texte du verrou reste celui d’avant', () => {
    const plain = translate('fr', 'login.error.locked');
    for (const value of [undefined, 'pas une date', '2026-12-22T14:00:00.000Z']) {
      const f = failure({ status: 423, code: 'USER_LOCKED', error: 'x', ...(value === undefined ? {} : { lockedUntil: value }) });
      expect(placeLoginFailure(f, 'fr', when).message).toBe(plain);
    }
  });
});

/**
 * 101w — le bandeau d'échec de connexion SUIT LA LANGUE D'INTERFACE. Avant ce
 * lot, `placeLoginFailure` rendait sa prose en français brut sur un écran par
 * ailleurs entièrement traduit ; un lecteur anglophone lisait du français sur
 * un identifiant refusé. Témoin DISCRIMINANT (fr ≠ en), seul capable de tomber
 * si la prose redevenait un littéral.
 */
describe('placeLoginFailure — les textes suivent la langue d’interface (101w)', () => {
  const cases: ReadonlyArray<{ readonly label: string; readonly failure: ApiFailure }> = [
    { label: 'identifiants', failure: failure({ status: 401, code: 'INVALID_CREDENTIALS', error: 'x' }) },
    { label: 'verrouillé', failure: failure({ status: 423, code: 'USER_LOCKED', error: 'User Locked Error' }) },
    { label: 'sans mot de passe', failure: failure({ status: 401, code: 'PASSWORD_NOT_SET', error: 'x' }) },
    { label: 'débit', failure: failure({ status: 429, error: 'RATE_LIMIT_EXCEEDED' }) },
    { label: 'hors ligne', failure: failure({ status: 0, error: 'Failed to fetch' }) },
    { label: 'générique', failure: failure({ status: 500, code: 'OOPS', error: 'boom' }) },
  ];

  for (const { label, failure: f } of cases) {
    test(`« ${label} » : l'anglais diffère du français et vaut le catalogue`, () => {
      const fr = placeLoginFailure(f, 'fr').message;
      const en = placeLoginFailure(f, 'en').message;
      expect(en).not.toBe(fr);
      expect(en).not.toContain('réessayez');
    });
  }

  test('l’anglais rend EXACTEMENT le texte du catalogue (pas de littéral français masqué)', () => {
    expect(placeLoginFailure(failure({ status: 401, code: 'INVALID_CREDENTIALS', error: 'x' }), 'en').message).toBe(
      translate('en', 'login.error.invalidCredentials'),
    );
    expect(placeLoginFailure(failure({ status: 0, error: 'x' }), 'en').message).toBe(translate('en', 'login.error.offline'));
  });

  test('le code d’assistance voyage en PARAMÈTRE du texte générique', () => {
    const message = placeLoginFailure(failure({ status: 503, code: 'MAINTENANCE', error: 'x' }), 'en').message;
    expect(message).toBe(translate('en', 'login.error.generic', { code: 'MAINTENANCE' }));
    expect(message).toContain('MAINTENANCE');
  });
});

/**
 * MOT DE PASSE OUBLIÉ (#5816, T5) — `POST /auth/forgot-password` rend 200
 * TOUJOURS (anti-énumération, § 3.3 de la spécification). Aucun 404 n'existe
 * sur cette route ; ce témoin garde que si un jour un tel refus arrivait
 * (proxy, version), le client servirait quand même l'écran « e-mail envoyé »
 * — jamais un texte qui révèle l'absence du compte.
 */
describe('resolveForgotPasswordOutcome — 200 ET 404 rendent la MÊME issue', () => {
  test('200 avec data:undefined (forme nominale du serveur) ⇒ sent', () => {
    const result: ApiResult<ForgotPasswordData> = { ok: true, data: undefined, status: 200 };
    expect(resolveForgotPasswordOutcome(result)).toEqual({ kind: 'sent' });
  });

  test('404 ⇒ sent — le client ne révèle jamais l’absence du compte', () => {
    const result: ApiResult<ForgotPasswordData> = { ok: false, status: 404, error: 'Not Found' };
    expect(resolveForgotPasswordOutcome(result)).toEqual({ kind: 'sent' });
  });

  test('400 ⇒ invalid-email', () => {
    const result: ApiResult<ForgotPasswordData> = { ok: false, status: 400, error: 'Invalid request data' };
    expect(resolveForgotPasswordOutcome(result)).toEqual({ kind: 'invalid-email' });
  });

  // 104w — le résolveur rend un KIND pur, jamais une phrase française : le 429
  // devient `rate-limited` (cohérence avec verify/reset), l'écran traduit.
  test('429 ⇒ kind `rate-limited`, aucun texte français dans le résolveur', () => {
    const result: ApiResult<ForgotPasswordData> = { ok: false, status: 429, error: 'RATE_LIMIT_EXCEEDED' };
    expect(resolveForgotPasswordOutcome(result)).toEqual({ kind: 'rate-limited' });
  });

  test('status 0 ⇒ hors-ligne', () => {
    const result: ApiResult<ForgotPasswordData> = { ok: false, status: 0, error: 'Failed to fetch' };
    expect(resolveForgotPasswordOutcome(result)).toEqual({ kind: 'offline' });
  });

  // 104w — `failed` ne transporte que le CODE d'assistance (jamais `error` brut,
  // jamais une phrase française) : l'écran compose `forgotPassword.error.generic`.
  test('500 ⇒ kind `failed` portant le code, jamais `error` brut ni de français', () => {
    const result: ApiResult<ForgotPasswordData> = { ok: false, status: 500, error: 'Server error' };
    expect(resolveForgotPasswordOutcome(result)).toEqual({ kind: 'failed', code: '500' });
  });

  test('code d’assistance servi quand la passerelle le nomme (prime sur le statut)', () => {
    const result: ApiResult<ForgotPasswordData> = { ok: false, status: 500, error: 'boom', code: 'INTERNAL' };
    expect(resolveForgotPasswordOutcome(result)).toEqual({ kind: 'failed', code: 'INTERNAL' });
  });
});

describe('placeMagicLinkValidationFailure — un seul texte pour les cinq phrases serveur', () => {
  test('400 (lien invalide, déjà utilisé, expiré ou révoqué) ⇒ « Lien invalide ou expiré »', () => {
    for (const error of [
      'This link is invalid.',
      'This link has already been used.',
      'This link has expired. Please request a new one.',
      'This link has been revoked.',
    ]) {
      const result = placeMagicLinkValidationFailure(failure({ status: 400, error }), 'fr');
      expect(result.message).toBe('Lien invalide ou expiré');
    }
  });

  test('status 0 ⇒ hors-ligne', () => {
    const result = placeMagicLinkValidationFailure(failure({ status: 0, error: 'Failed to fetch' }), 'fr');
    expect(result.message).toContain('connexion');
  });

  test('autre statut ⇒ générique + code, jamais `error` brut', () => {
    const result = placeMagicLinkValidationFailure(failure({ status: 500, error: 'Server error' }), 'fr');
    expect(result.message).not.toBe('Server error');
    expect(result.message).toContain('500');
  });
});

describe('placeMagicLinkValidationFailure — les textes suivent la langue d’interface (103w)', () => {
  test('hors-ligne : fr ≠ en, et chacun == le catalogue de sa langue', () => {
    const fr = placeMagicLinkValidationFailure(failure({ status: 0, error: 'Failed to fetch' }), 'fr');
    const en = placeMagicLinkValidationFailure(failure({ status: 0, error: 'Failed to fetch' }), 'en');
    expect(fr.message).not.toBe(en.message);
    expect(fr.message).toBe(translate('fr', 'magicLink.offline'));
    expect(en.message).toBe(translate('en', 'magicLink.offline'));
  });

  test('400 (lien invalide) : fr ≠ en, et chacun == le catalogue de sa langue', () => {
    const fr = placeMagicLinkValidationFailure(failure({ status: 400, error: 'This link is invalid.' }), 'fr');
    const en = placeMagicLinkValidationFailure(failure({ status: 400, error: 'This link is invalid.' }), 'en');
    expect(fr.message).not.toBe(en.message);
    expect(fr.message).toBe(translate('fr', 'magicLink.invalid.title'));
    expect(en.message).toBe(translate('en', 'magicLink.invalid.title'));
  });

  test('générique : fr ≠ en, le code voyage en paramètre, jamais un littéral masqué', () => {
    const fr = placeMagicLinkValidationFailure(failure({ status: 503, error: 'Server error' }), 'fr');
    const en = placeMagicLinkValidationFailure(failure({ status: 503, error: 'Server error' }), 'en');
    expect(fr.message).not.toBe(en.message);
    expect(fr.message).toBe(translate('fr', 'magicLink.error.generic', { code: '503' }));
    expect(en.message).toBe(translate('en', 'magicLink.error.generic', { code: '503' }));
    expect(fr.message).toContain('503');
    expect(en.message).not.toContain('Server error');
  });
});

describe('resolveVerifyEmailOutcome — code faux ET code expiré rendent le MÊME 400', () => {
  test('succès ⇒ verified', () => {
    expect(resolveVerifyEmailOutcome({ ok: true, data: { message: 'Email vérifié' }, status: 200 })).toEqual({ kind: 'verified' });
  });

  test('un compte déjà vérifié EST un succès (magic-link.ts:349-354), jamais un refus', () => {
    const result = resolveVerifyEmailOutcome({
      ok: true,
      data: { message: 'déjà vérifiée', alreadyVerified: true, verifiedAt: '2026-09-01T00:00:00.000Z' },
      status: 200,
    });
    expect(result).toEqual({ kind: 'verified' });
  });

  test('un défi de SECOND FACTEUR ⇒ second-factor (#10474) : ni célébration ni connexion annoncée', () => {
    const result = resolveVerifyEmailOutcome({
      ok: true,
      data: { verified: true, requires2FA: true, twoFactorToken: 'tf', user: { id: 'u', username: 'ada' } },
      status: 200,
    });
    expect(result).toEqual({ kind: 'second-factor' });
  });

  test('une réponse qui porte une session ⇒ signed-in (#8034) : l’écran quitte la vérification', () => {
    const result = resolveVerifyEmailOutcome({
      ok: true,
      data: { verified: true, token: 'jwt', sessionToken: 'sess', user: { id: 'u', username: 'ada', displayName: 'Ada' } },
      status: 200,
    });
    expect(result).toEqual({ kind: 'signed-in' });
  });

  test('429 ⇒ rate-limited (#8034 : le code a 6 chiffres, la passerelle limite les essais)', () => {
    expect(resolveVerifyEmailOutcome(failure({ status: 429, error: 'Too many' }))).toEqual({ kind: 'rate-limited' });
  });

  test('400 ⇒ invalid-code, quel que soit le texte serveur', () => {
    for (const error of ['Invalid verification code', 'Verification code has expired']) {
      expect(resolveVerifyEmailOutcome(failure({ status: 400, error }))).toEqual({ kind: 'invalid-code' });
    }
  });

  test('status 0 ⇒ offline', () => {
    expect(resolveVerifyEmailOutcome(failure({ status: 0, error: 'Failed to fetch' }))).toEqual({ kind: 'offline' });
  });

  // 105w : le résolveur rend des KINDS purs — `failed` ne porte plus qu'un `code`
  // d'assistance, jamais une phrase française (`verifyEmailErrorText` traduit).
  test('autre statut ⇒ failed, code nu, aucun texte dans le résolveur', () => {
    expect(resolveVerifyEmailOutcome(failure({ status: 500, error: 'Server error' }))).toEqual({
      kind: 'failed',
      code: '500',
    });
  });

  test('le code d’assistance nommé par la passerelle prime sur le statut', () => {
    expect(resolveVerifyEmailOutcome(failure({ status: 503, error: 'boom', code: 'INTERNAL' }))).toEqual({
      kind: 'failed',
      code: 'INTERNAL',
    });
  });
});

describe('resolveResetTokenState — `valid:false` en 200 N’EST PAS un succès HTTP à confondre', () => {
  test('valid:true ⇒ valid', () => {
    expect(resolveResetTokenState({ ok: true, data: { valid: true }, status: 200 })).toBe('valid');
  });

  test('valid:false EN 200 (jeton périmé/consommé) ⇒ invalid — la VALEUR tranche, pas l’enveloppe', () => {
    expect(resolveResetTokenState({ ok: true, data: { valid: false }, status: 200 })).toBe('invalid');
  });

  test('400 ⇒ invalid', () => {
    expect(resolveResetTokenState(failure({ status: 400, error: 'Reset token is required' }))).toBe('invalid');
  });

  test('status 0 ⇒ offline', () => {
    expect(resolveResetTokenState(failure({ status: 0, error: 'Failed to fetch' }))).toBe('offline');
  });
});

describe('resolveResetPasswordOutcome — un reset NE CONNECTE personne', () => {
  test('succès ⇒ reset', () => {
    expect(resolveResetPasswordOutcome({ ok: true, data: { message: 'ok' }, status: 200 })).toEqual({ kind: 'reset' });
  });

  test('400 qui NOMME le jeton ⇒ invalid-token', () => {
    expect(resolveResetPasswordOutcome(failure({ status: 400, error: 'Invalid or expired reset token' }))).toEqual({
      kind: 'invalid-token',
    });
  });

  test('status 0 ⇒ offline', () => {
    expect(resolveResetPasswordOutcome(failure({ status: 0, error: 'Failed to fetch' }))).toEqual({ kind: 'offline' });
  });

  test('autre statut ⇒ failed, générique + code', () => {
    const result = resolveResetPasswordOutcome(failure({ status: 500, error: 'Server error' }));
    expect(result.kind).toBe('failed');
    expect((result as { message: string }).message).not.toBe('Server error');
    expect((result as { message: string }).message).toContain('500');
  });
});

/**
 * #10866 — un refus de l'envoi n'est plus « lien invalide » par défaut : le
 * `code` de la passerelle tranche, et le texte historique tient lieu de code
 * pour une passerelle qui ne le sert pas encore (déploiements décalés).
 */
describe('resolveResetPasswordOutcome — chaque refus garde sa raison (#10866)', () => {
  const cases: ReadonlyArray<readonly [string, string, string]> = [
    ['RESET_TOKEN_INVALID', 'Invalid or expired reset token', 'invalid-token'],
    ['RESET_PASSWORD_WEAK', 'Password requirements: score too low', 'weak-password'],
    ['RESET_PASSWORD_REUSED', 'Password was used recently. Please choose a different password.', 'reused-password'],
    ['TWO_FACTOR_REQUIRED', '2FA code required', 'second-factor-required'],
    ['TWO_FACTOR_INVALID', 'Invalid 2FA code', 'second-factor-invalid'],
    ['TWO_FACTOR_ATTEMPTS_EXHAUSTED', 'Too many invalid 2FA codes. Please request a new reset link.', 'attempts-exhausted'],
    ['ACCOUNT_LOCKED', 'Account is locked. Please contact support.', 'account-locked'],
  ];

  for (const [code, error, kind] of cases) {
    test(`code ${code} ⇒ ${kind}`, () => {
      expect(resolveResetPasswordOutcome(failure({ status: 400, error, code })).kind).toBe(kind);
    });
    test(`sans code, le texte « ${error.slice(0, 24)}… » ⇒ ${kind}`, () => {
      expect(resolveResetPasswordOutcome(failure({ status: 400, error })).kind).toBe(kind);
    });
  }

  test('un 400 qui ne nomme rien de connu n’est PAS « lien invalide »', () => {
    const outcome = resolveResetPasswordOutcome(failure({ status: 400, error: 'Something else' }));
    expect(outcome.kind).toBe('failed');
  });

  test('429 ⇒ rate-limited, jamais « lien invalide »', () => {
    expect(resolveResetPasswordOutcome(failure({ status: 429, error: 'RATE_LIMIT_EXCEEDED', retryAfter: 600 })).kind).toBe('rate-limited');
  });

  test('un lien désactivé par trop de codes faux est PROUVÉ mort ; un code faux, non', () => {
    expect(resetTokenProvenSpent(failure({ status: 400, error: 'x', code: 'TWO_FACTOR_ATTEMPTS_EXHAUSTED' }))).toBe(true);
    expect(resetTokenProvenSpent(failure({ status: 400, error: 'Invalid 2FA code', code: 'TWO_FACTOR_INVALID' }))).toBe(false);
    expect(resetTokenProvenSpent(failure({ status: 400, error: 'x', code: 'RESET_TOKEN_INVALID' }))).toBe(true);
  });
});

describe('resetTokenRequiresSecondFactor — la vérification du jeton annonce le code 2FA (#10866)', () => {
  test('requires2FA:true sur un jeton valide ⇒ oui', () => {
    expect(resetTokenRequiresSecondFactor({ ok: true, data: { valid: true, requires2FA: true }, status: 200 })).toBe(true);
  });
  test('absent, faux, ou échec ⇒ non', () => {
    expect(resetTokenRequiresSecondFactor({ ok: true, data: { valid: true }, status: 200 })).toBe(false);
    expect(resetTokenRequiresSecondFactor({ ok: true, data: { valid: false, requires2FA: true }, status: 200 })).toBe(false);
    expect(resetTokenRequiresSecondFactor(failure({ status: 500 }))).toBe(false);
  });
});
