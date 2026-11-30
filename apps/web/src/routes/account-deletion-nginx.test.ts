import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import { ACCOUNT_DELETION_PATH } from '@/landing/deletion-guide';
import { accountDeletionDocumentFile } from '@/institutional/deletion-guide-document';
import { LANDING_LANGUAGES } from '@/landing/landing-languages';
import { NETWORK_ONLY_NAVIGATIONS } from '@/lib/net/network-only-navigations';

import { ROUTES } from './route-table';

/**
 * **`/account/deletion` RÉPOND TOUJOURS** (#21170) — c'est l'adresse que la
 * fiche Google Play déclare (`apps/web/android/play/app-content.md`) et que la
 * passerelle met dans ses e-mails (`buildDeletionPageUrl`). Elle ne se renomme
 * pas, ne se redirige pas, et ne rend jamais 404.
 *
 * nginx ne s'exécute pas ici : ses deux tables (`$meeshy_deletion_app`,
 * `$meeshy_deletion_lang`) sont LUES dans `nginx.conf` puis ÉVALUÉES comme
 * nginx les évalue (première expression qui correspond, `~*` sans casse, une
 * chaîne exacte avant les expressions). L'image construite rejoue les mêmes
 * adresses contre le vrai serveur (`scripts/check-nginx-public.sh`).
 */

const NGINX = readFileSync(new URL('../../nginx.conf', import.meta.url), 'utf8');

type MapEntry = { readonly match: (value: string) => boolean; readonly exact: boolean; readonly result: string };

function nginxMap(variable: string): (value: string) => string {
  const body = new RegExp(`map "[^"]+" \\$${variable} \\{\\n([\\s\\S]*?)\\n\\}`).exec(NGINX)?.[1];
  if (body === undefined) throw new Error(`table $${variable} absente de nginx.conf`);
  const lines = body.split('\n').map((line) => line.trim()).filter((line) => line !== '' && !line.startsWith('#'));
  const fallback = lines.find((line) => line.startsWith('default '))?.replace(/^default (.*);$/, '$1') ?? '';
  const entries: MapEntry[] = lines
    .filter((line) => !line.startsWith('default '))
    .map((line) => {
      const [, key = '', result = ''] = /^(\S+|"[^"]*") (\S+);$/.exec(line) ?? [];
      if (key.startsWith('~*')) return { match: (value) => new RegExp(key.slice(2), 'i').test(value), exact: false, result };
      if (key.startsWith('~')) return { match: (value) => new RegExp(key.slice(1)).test(value), exact: false, result };
      const literal = key.replace(/^"(.*)"$/, '$1');
      return { match: (value) => value === literal, exact: true, result };
    });
  return (value) => (entries.find((entry) => entry.exact && entry.match(value)) ?? entries.find((entry) => !entry.exact && entry.match(value)))?.result ?? fallback;
}

/** La clé de `$meeshy_deletion_app` : `$arg_token|$arg_action|$arg_via|$arg_app`. */
const appKey = (query: string): string => {
  const params = new URLSearchParams(query);
  return ['token', 'action', 'via', 'app'].map((name) => params.get(name) ?? '').join('|');
};

const servesApp = (query: string): boolean => nginxMap('meeshy_deletion_app')(appKey(query)) === '1';

const langOf = (query: string, acceptLanguage: string): string =>
  nginxMap('meeshy_deletion_lang')(`${new URLSearchParams(query).get('lang') ?? ''}|${acceptLanguage}`);

const deletionLocation = (): string => /\n {4}location = \/account\/deletion \{\n([\s\S]*?)\n {4}\}/.exec(NGINX)?.[1] ?? '';

describe('l’adresse déclarée à Google Play', () => {
  test('la table des routes et le guide la nomment à l’identique, et nginx la tient pour une adresse de l’application', () => {
    expect(ROUTES.accountDeletion.pattern).toBe(ACCOUNT_DELETION_PATH);
    expect(ACCOUNT_DELETION_PATH).toBe('/account/deletion');
    expect(NGINX).toMatch(/map \$uri \$meeshy_app_route \{[\s\S]*?\|account\|/);
  });

  test('sa location rend toujours un document : ni redirection, ni 404, la coquille en dernier recours', () => {
    const block = deletionLocation();
    expect(block).not.toBe('');
    expect(block).not.toMatch(/return\s+\d/);
    expect(block).toMatch(/try_files \/account-deletion\/\$meeshy_deletion_lang\.html \/index\.html;/);
    expect(block).toMatch(/if \(\$meeshy_deletion_app\) \{\n\s+rewrite \^ \/index\.html last;/);
    expect(block).toContain('add_header Vary "Accept-Language" always;');
  });

  test('le fichier que nginx cherche est celui qu’écrit le prérendu, pour chaque langue', () => {
    for (const language of LANDING_LANGUAGES) {
      expect(accountDeletionDocumentFile(language)).toBe(`account-deletion/${language}.html`);
    }
  });

  test('/account/delete se ramène à l’adresse déclarée, paramètres compris, et le service worker la laisse à nginx', () => {
    expect(NGINX).toMatch(/location = \/account\/delete \{\n\s+return 301 \/account\/deletion\$is_args\$args;\n\s+\}/);
    expect(NETWORK_ONLY_NAVIGATIONS.some((pattern) => pattern.test('/account/delete'))).toBe(true);
    expect(NETWORK_ONLY_NAVIGATIONS.some((pattern) => pattern.test('/account/delete?x=1'))).toBe(true);
    expect(NETWORK_ONLY_NAVIGATIONS.some((pattern) => pattern.test('/account/deletion'))).toBe(false);
    expect(NETWORK_ONLY_NAVIGATIONS.some((pattern) => pattern.test('/account/deletion?lang=en'))).toBe(false);
  });
});

describe('le guide statique sans jeton ni compte, l’application sinon', () => {
  test('sans paramètre, ou avec la seule langue : le guide', () => {
    expect(servesApp('')).toBe(false);
    expect(servesApp('?lang=en')).toBe(false);
  });

  test('le lien d’un e-mail neuf (secret dans le fragment, `via=email&token=`) ouvre l’application', () => {
    expect(servesApp('?action=confirm&via=email&token=')).toBe(true);
    expect(servesApp('?action=cancel&via=email&token=')).toBe(true);
    expect(servesApp('?action=purge&via=email&token=')).toBe(true);
  });

  test('le lien d’un e-mail parti avant #10859 (jeton dans la requête) ouvre l’application', () => {
    expect(servesApp('?token=abc&action=confirm')).toBe(true);
  });

  test('le marqueur posé par l’amorce quand un compte est là ouvre l’application', () => {
    expect(servesApp('?app=1')).toBe(true);
  });
});

describe('la langue du guide', () => {
  test('`?lang=` choisit, pour chacune des sept langues', () => {
    for (const language of LANDING_LANGUAGES) expect(langOf(`?lang=${language}`, 'de-DE,de;q=0.9')).toBe(language);
  });

  test('sans `?lang=`, la première langue du navigateur, région comprise', () => {
    expect(langOf('', 'en-US,en;q=0.9')).toBe('en');
    expect(langOf('', 'ar')).toBe('ar');
    expect(langOf('', 'pt-BR,pt;q=0.8')).toBe('pt');
    expect(langOf('', 'EN-gb')).toBe('en');
  });

  test('une langue hors du produit, ou aucune, rend le français de la racine', () => {
    expect(langOf('', 'ja-JP,en;q=0.5')).toBe('fr');
    expect(langOf('', '')).toBe('fr');
    expect(langOf('?lang=xx', 'en-US')).toBe('fr');
    expect(langOf('', 'english')).toBe('fr');
  });
});
