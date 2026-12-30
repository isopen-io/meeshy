import { beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';

import { LANDING_COPY } from '@/landing/landing-copy';
import { LANDING_LANGUAGES, landingDirection, type LandingLanguage } from '@/landing/landing-languages';
import { SESSION_STORAGE_KEY } from '@/lib/api/session';
import { ACCOUNT_DELETION_GUIDE_KEYS, translateAccountDeletionGuide } from '@/lib/i18n-account-deletion-guide';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { INTERFACE_LANGUAGE_KEY, SUPPORTED_INTERFACE_LANGUAGES } from '@/lib/inline-interface-language-bootstrap.js';

import {
  ACCOUNT_DELETION_BOOT_PATH,
  accountDeletionPagePath,
  deletionGuideBody,
  deletionGuideDocument,
} from './deletion-guide-document';

/**
 * **LE GUIDE STATIQUE DE `/account/deletion`** (#21170, décision porteur du
 * 2026-11-30) — la page que Google Play lit, prérendue dans les sept langues
 * et servie par nginx sans le paquet de l'application. Ces témoins lisent le
 * DOCUMENT tel que le prérendu l'écrit.
 */

const SCHEME = '/*schéma*/';

beforeAll(async () => {
  for (const language of LANDING_LANGUAGES) await loadInterfaceCatalog(language);
});

const documentIn = (language: LandingLanguage): string =>
  deletionGuideDocument({
    language,
    origin: 'https://meeshy.me',
    sheet: '.dg-page{}',
    schemeScript: SCHEME,
    version: '2.0.0',
    ogImagePath: '/og/meeshy.png',
    ogImageAlt: 'Meeshy',
  });

const bodyOf = (html: string): string => /<body>([\s\S]*)<\/body>/.exec(html)?.[1] ?? '';

/** Un texte tel que `react-dom/server` l'écrit dans le corps. */
const served = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');

describe('un document par langue, qui dit tout ce que Google exige', () => {
  test('chaque langue porte sa langue, son sens de lecture, et chacune des phrases de son catalogue', () => {
    for (const language of LANDING_LANGUAGES) {
      const html = documentIn(language);
      expect(html).toContain(`<html lang="${language}" dir="${landingDirection(language)}"`);
      const body = bodyOf(html);
      const missing = ACCOUNT_DELETION_GUIDE_KEYS.filter((key) => !body.includes(served(translateAccountDeletionGuide(language, key))));
      expect({ language, missing }).toEqual({ language, missing: [] });
    }
  });

  test('le titre de l’onglet est le titre de la page, et l’adresse canonique reste /account/deletion', () => {
    const html = documentIn('en');
    expect(html).toContain('<title>Delete your Meeshy account</title>');
    expect(html).toContain('<link rel="canonical" href="https://meeshy.me/account/deletion?lang=en">');
    expect(html).toContain('<link rel="alternate" hreflang="x-default" href="https://meeshy.me/account/deletion">');
    expect(documentIn('fr')).toContain('<link rel="canonical" href="https://meeshy.me/account/deletion">');
    for (const language of LANDING_LANGUAGES) expect(accountDeletionPagePath(language).startsWith('/account/deletion')).toBe(true);
  });

  test('deux scripts seulement : l’amorce du schéma et l’amorce de la page, fichier de l’origine chargé sans bloquer', () => {
    const html = documentIn('fr');
    const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map(([tag]) => tag);
    expect(scripts).toEqual(['<script>', `<script src="${ACCOUNT_DELETION_BOOT_PATH}" async>`]);
    expect(html).toContain(`<script>${SCHEME}</script>`);
    expect(existsSync(new URL(`../../public${ACCOUNT_DELETION_BOOT_PATH}`, import.meta.url))).toBe(true);
    expect(bodyOf(html)).not.toContain('<script');
  });
});

describe('la signature de marque du guide, version seule sur le web, avec build en coque (#6263)', () => {
  test('sans buildNumber, le pied reste « Meeshy {version} » seul, sans parenthèse', () => {
    const body = bodyOf(documentIn('fr'));
    expect(body).toContain('Meeshy 2.0.0');
    expect(body).not.toContain('Meeshy 2.0.0 (');
  });

  test('avec buildNumber, le document pré-rendu de coque affiche « Meeshy {version} ({build}) »', () => {
    const html = deletionGuideDocument({
      language: 'fr',
      origin: 'https://meeshy.me',
      sheet: '.dg-page{}',
      schemeScript: SCHEME,
      version: '2.0.0',
      buildNumber: 20220,
      ogImagePath: '/og/meeshy.png',
      ogImageAlt: 'Meeshy',
    });
    expect(bodyOf(html)).toContain('Meeshy 2.0.0 (20220)');
  });

  test('deletionGuideBody traverse le numéro de build vers la signature', () => {
    expect(deletionGuideBody('fr', '2.0.0', 20220)).toContain('Meeshy 2.0.0 (20220)');
    expect(deletionGuideBody('fr', '2.0.0')).not.toContain('Meeshy 2.0.0 (');
  });
});

describe('dans le cadre de la vitrine, sans signe d’alerte (planche vitrine § 8)', () => {
  test('l’en-tête et le pied de meeshy.me entourent la page', () => {
    const body = bodyOf(documentIn('fr'));
    expect(body).toContain('class="ld-header"');
    expect(body).toContain('class="ld-footer"');
    expect(body).toContain('data-deletion-guide="fr"');
  });

  test('le fil d’Ariane dit « Légal › Supprimer mon compte », la page marquée', () => {
    const body = bodyOf(documentIn('fr'));
    const crumb = /<nav class="dg-crumb"[^>]*>([\s\S]*?)<\/nav>/.exec(body)?.[1] ?? '';
    expect(crumb).toContain(`<li>${LANDING_COPY.fr.footerLegal}</li>`);
    expect(crumb).toContain(`<a href="/account/deletion" aria-current="page">${LANDING_COPY.fr.deleteAccount}</a>`);
  });

  test('le contenu ne porte aucun glyphe : ni avertissement, ni couleur d’erreur écrite', () => {
    const main = /<main[^>]*>([\s\S]*?)<\/main>/.exec(bodyOf(documentIn('fr')))?.[1] ?? '';
    expect(main).not.toContain('<svg');
    expect(main).not.toContain('error');
    expect(main).not.toContain('style=');
  });

  test('« Supprimer mon compte » ne se propose pas à elle-même dans le pied', () => {
    const footer = /<footer class="ld-footer">([\s\S]*?)<\/footer>/.exec(bodyOf(documentIn('fr')))?.[1] ?? '';
    expect(footer).toContain('href="/privacy"');
    expect(footer).not.toContain('href="/account/deletion"');
  });

  test('se connecter ramène ici ; qui a perdu l’accès écrit à l’adresse de la politique de confidentialité', () => {
    const body = bodyOf(documentIn('fr'));
    expect(body).toContain(`<a href="/login?next=${encodeURIComponent('/account/deletion')}" class="ld-btn ld-btn--primary ld-btn--large">Se connecter pour supprimer mon compte</a>`);
    expect(body).toContain('href="mailto:privacy@meeshy.me"');
  });

  test('le choix de langue mène à la même page dans l’autre langue, sans script', () => {
    const body = bodyOf(documentIn('fr'));
    for (const language of LANDING_LANGUAGES) expect(body).toContain(`href="${accountDeletionPagePath(language)}"`);
    expect(body).toContain('<details class="ld-language-menu">');
  });
});

describe('l’amorce rend la main à l’application, sans jamais quitter l’adresse', () => {
  const BOOT = readFileSync(new URL(`../../public${ACCOUNT_DELETION_BOOT_PATH}`, import.meta.url), 'utf8');

  type Run = { readonly replaced: string | null };

  function run(options: { readonly search?: string; readonly stored?: Readonly<Record<string, string>>; readonly lang?: string; readonly storageThrows?: boolean }): Run {
    const state: { replaced: string | null } = { replaced: null };
    const stored = options.stored ?? {};
    const fake = {
      localStorage: {
        getItem: (key: string): string | null => {
          if (options.storageThrows === true) throw new Error('refusé');
          return stored[key] ?? null;
        },
      },
      location: {
        pathname: '/account/deletion',
        search: options.search ?? '',
        hash: '',
        replace: (to: string) => {
          state.replaced = to;
        },
      },
      document: { documentElement: { getAttribute: () => options.lang ?? 'fr' } },
    };
    new Function('window', BOOT)(fake);
    return state;
  }

  const member = JSON.stringify({ token: 't', sessionToken: 's', expiresAt: Date.now() + 60_000 });

  test('elle lit les clés de l’application et ses sept langues', () => {
    expect(BOOT).toContain(`'${SESSION_STORAGE_KEY}'`);
    expect(BOOT).toContain(`'${INTERFACE_LANGUAGE_KEY}'`);
    expect(BOOT).toContain(JSON.stringify(SUPPORTED_INTERFACE_LANGUAGES).replace(/"/g, "'").replace(/,/g, ', '));
  });

  test('un compte est là : la même adresse revient avec le marqueur de l’application', () => {
    expect(run({ stored: { [SESSION_STORAGE_KEY]: member } }).replaced).toBe('/account/deletion?app=1');
    expect(run({ search: '?lang=en', stored: { [SESSION_STORAGE_KEY]: member } }).replaced).toBe('/account/deletion?lang=en&app=1');
  });

  test('une session expirée ou d’invité ne compte pas', () => {
    const expired = JSON.stringify({ token: 't', expiresAt: Date.now() - 1 });
    const guest = JSON.stringify({ kind: 'guest', sessionToken: 's', expiresAt: Date.now() + 60_000 });
    expect(run({ stored: { [SESSION_STORAGE_KEY]: expired } }).replaced).toBeNull();
    expect(run({ stored: { [SESSION_STORAGE_KEY]: guest } }).replaced).toBeNull();
    expect(run({ stored: { [SESSION_STORAGE_KEY]: '{pas du json' } }).replaced).toBeNull();
  });

  test('une langue choisie dans Meeshy ramène la page dans cette langue, une fois', () => {
    expect(run({ stored: { [INTERFACE_LANGUAGE_KEY]: 'de' } }).replaced).toBe('/account/deletion?lang=de');
    expect(run({ search: '?lang=en', stored: { [INTERFACE_LANGUAGE_KEY]: 'de' } }).replaced).toBeNull();
    expect(run({ lang: 'de', stored: { [INTERFACE_LANGUAGE_KEY]: 'de' } }).replaced).toBeNull();
    expect(run({ stored: { [INTERFACE_LANGUAGE_KEY]: 'ja' } }).replaced).toBeNull();
  });

  test('sans stockage (mode privé), la page reste celle que nginx a servie', () => {
    expect(run({ storageThrows: true }).replaced).toBeNull();
    expect(run({}).replaced).toBeNull();
  });
});
