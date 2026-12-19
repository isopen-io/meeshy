import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import type { VerifyEmailOutcome } from '@/lib/view/auth-feedback';

import { verifyEmailErrorText } from './email-code-form';

/**
 * LE BANDEAU D'ÉCHEC DE LA VÉRIFICATION D'E-MAIL SUIT LA LANGUE D'INTERFACE (105w)
 * — `resolveVerifyEmailOutcome` rendait son échec générique en français brut
 * (`Une erreur est survenue… (code)`) replié dans `failed.message`, sur un écran
 * dont `invalid-code` / `offline` / `rate-limited` étaient déjà traduits. Le
 * résolveur rend désormais un `failed` ne portant que le `code` d'assistance ;
 * `verifyEmailErrorText` compose `verifyEmail.error.generic` dans la langue
 * d'interface, et ne sert jamais `error` brut. C'est le site de COMPOSITION du
 * texte rendu dans le bandeau `role="alert"` de l'écran (verify-email-flow,
 * email-code-form) : le prouver traduit atteint le pixel.
 */
beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  await Promise.all((['fr', 'en', 'de'] as const).map((language) => loadInterfaceCatalog(language)));
});

afterAll(async () => {
  document.documentElement.lang = 'fr';
  await releaseHappyDomIfRegistered();
});

const failed = (code: string): VerifyEmailOutcome => ({ kind: 'failed', code });

describe('verifyEmailErrorText — l’échec générique parle la langue d’interface (105w)', () => {
  test('le bandeau porte le CODE, jamais `error` brut, et fr ≠ en', () => {
    document.documentElement.lang = 'fr';
    const fr = verifyEmailErrorText(failed('500'));
    expect(fr).toContain('500');
    expect(fr).toContain('La vérification a échoué');
    expect(fr).not.toContain('Server error');

    document.documentElement.lang = 'en';
    const en = verifyEmailErrorText(failed('500'));
    expect(en).toContain('500');
    expect(en).toContain('Verification failed');
    expect(en).not.toBe(fr);
  });

  test('le code d’assistance nommé par la passerelle s’affiche tel quel', () => {
    document.documentElement.lang = 'de';
    const de = verifyEmailErrorText(failed('INTERNAL'));
    expect(de).toContain('INTERNAL');
    expect(de).toContain('Verifizierung fehlgeschlagen');
  });

  test('les autres kinds restent traduits, jamais une clé nue', () => {
    document.documentElement.lang = 'en';
    expect(verifyEmailErrorText({ kind: 'rate-limited' })).toContain('Too many attempts');
    expect(verifyEmailErrorText({ kind: 'offline' })).toContain('No connection');
    expect(verifyEmailErrorText({ kind: 'invalid-code' })).toContain('Invalid or expired code');
  });
});
