import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { stubGlobal } from '@/test-support/global-patch';

import { MembershipLine } from './profile-membership-line';

/**
 * L'ANCIENNETÉ SOUS LE NOM NE RECONSTRUIT PAS SON FORMATEUR À CHAQUE RENDU (#25254).
 *
 * La ligne vit dans l'en-tête de la page d'un utilisateur, que chaque requête résolue repeint ; construire un
 * `Intl.DateTimeFormat` est la partie chère d'un formatage (8,9 ms par ouverture, processeur ÷4,
 * `scripts/measure-profile-main-thread.mjs`). Un formatteur par langue, gardé.
 */
describe('MembershipLine', () => {
  test('deux rendus dans la même langue ne construisent pas deux formateurs, et le texte ne change pas', async () => {
    await loadInterfaceCatalog('fr');
    const now = new Date('2026-12-20T12:00:00Z');
    const line = () => renderToStaticMarkup(<MembershipLine language="fr" createdAt="2024-03-02T10:00:00Z" now={now} />);
    const first = line();
    const Native = Intl.DateTimeFormat;
    let built = 0;
    const rendre = stubGlobal(
      Intl,
      'DateTimeFormat',
      new Proxy(Native, {
        construct(target, args: ConstructorParameters<typeof Intl.DateTimeFormat>) {
          built += 1;
          return new target(...args);
        },
      }),
    );
    try {
      expect(line()).toBe(first);
      expect(line()).toBe(first);
    } finally {
      rendre();
    }
    expect(built).toBe(0);
    expect(first).toContain('2024');
  });
});
