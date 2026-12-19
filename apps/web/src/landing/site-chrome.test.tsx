import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { LANDING_COPY } from './landing-copy';
import { LANDING_LANGUAGES, LANGUAGE_AUTONYMS, landingPath } from './landing-languages';
import { SiteFooter, SiteHeader } from './site-chrome';

/**
 * LE CADRE UNIQUE DE LA VITRINE (#21170, planche `docs/product/planche-vitrine-meeshy.html` § 3).
 *
 * Un en-tête sur UNE rangée (marque, « Mes conversations », menu), un menu
 * mobile `<details>` qui marche sans script, un pied en trois groupes
 * (Produit, Aide, Légal) avec « Supprimer mon compte », la rangée des langues
 * et la signature. Ces témoins lisent le HTML que reçoivent les robots et les
 * pages prérendues, sans script.
 */
const headerOf = (props: Partial<Parameters<typeof SiteHeader>[0]> = {}): string =>
  renderToStaticMarkup(
    <SiteHeader language="fr" copy={LANDING_COPY.fr} onLanding={false} languageControl={<span data-control />} {...props} />,
  );

const footerOf = (props: Partial<Parameters<typeof SiteFooter>[0]> = {}): string =>
  renderToStaticMarkup(<SiteFooter language="fr" copy={LANDING_COPY.fr} onLanding={false} {...props} />);

const menuOf = (html: string): string => /<details class="ld-menu">([\s\S]*?)<\/details>/.exec(html)?.[1] ?? '';

const groupsOf = (html: string): ReadonlyArray<{ readonly heading: string; readonly hrefs: readonly string[]; readonly labels: readonly string[] }> =>
  [...html.matchAll(/<div class="ld-footer-group"><h2 class="ld-footer-heading">([^<]*)<\/h2><ul>([\s\S]*?)<\/ul><\/div>/g)].map((match) => ({
    heading: match[1] ?? '',
    hrefs: [...(match[2] ?? '').matchAll(/href="([^"]*)"/g)].map((m) => m[1] ?? ''),
    labels: [...(match[2] ?? '').matchAll(/<a [^>]*>([^<]*)<\/a>/g)].map((m) => m[1] ?? ''),
  }));

describe('l’en-tête de la vitrine tient sur une rangée et porte un menu sans script (#21170)', () => {
  test('le menu est un <details> dont le bouton se nomme « Menu », et sa feuille mène aux quatre destinations', () => {
    const menu = menuOf(headerOf());
    expect(menu).toMatch(/^<summary class="ld-menu-button">/);
    expect(menu).toContain('<span class="ld-sr">Menu</span>');
    expect(menu).toMatch(/<svg[^>]*aria-hidden="true"/);
    const hrefs = [...menu.matchAll(/<a [^>]*href="([^"]*)"[^>]*class="ld-menu-link"/g)].map((m) => m[1]);
    expect(hrefs).toEqual(['/#comment', '/#world', '/help', '/download']);
    expect(menu).toContain('>Aide et FAQ<');
    expect(menu).toContain('>Télécharger l&#x27;app<');
  });

  test('la langue vit dans le menu : sept liens, chacun vers la landing de sa langue, nommé par son autonyme', () => {
    const menu = menuOf(headerOf());
    for (const code of LANDING_LANGUAGES) {
      expect(menu).toMatch(new RegExp(`<a href="${landingPath(code)}" hrefLang="${code}" lang="${code}"[^>]*>${LANGUAGE_AUTONYMS[code]}</a>`));
    }
    expect(menu).toMatch(/<a href="\/" hrefLang="fr" lang="fr" class="ld-chip" aria-current="true">/);
    expect(menu).toMatch(/<a href="\/ar" hrefLang="ar" lang="ar" class="ld-chip" dir="rtl">/);
  });

  test('une page traduite sur place (/download) remplace les liens de langue par son propre contrôle', () => {
    const menu = menuOf(headerOf({ menuLanguageControl: <span data-in-place /> }));
    expect(menu).toContain('<span data-in-place="true"></span>');
    expect(menu).not.toContain('hrefLang=');
  });

  test('l’onglet « Aide » mène au centre d’aide, et se marque sur /help comme sur /faq', () => {
    const plain = headerOf();
    const nav = plain.slice(plain.indexOf('<nav class="ld-nav"'), plain.indexOf('</nav>'));
    expect(nav).toContain('<a href="/help">Aide</a>');
    expect(nav).not.toContain('aria-current');
    for (const current of ['help', 'faq'] as const) {
      const html = headerOf({ current });
      expect(html).toContain('<a href="/help" aria-current="page">Aide</a>');
      expect(menuOf(html)).toContain('aria-current="page"');
    }
  });

  test('« Télécharger » ne se propose pas à /download, ni dans la barre ni dans le menu', () => {
    const html = headerOf({ hideDownload: true });
    expect(html).not.toContain('href="/download"');
  });

  test('dans la coque, chaque lien du menu vers le site vise l’adresse publique', () => {
    const menu = menuOf(headerOf({ language: 'en', copy: LANDING_COPY.en, siteHref: (path) => `https://meeshy.me${path}` }));
    expect(menu).toContain('href="https://meeshy.me/en#world"');
    expect(menu).toContain('href="https://meeshy.me/help"');
    expect(menu).toContain('href="/download"');
  });

  test('aucun script : le menu s’ouvre et se ferme par le navigateur', () => {
    expect(headerOf()).not.toContain('<script');
  });
});

describe('le pied de la vitrine : trois groupes, les langues, la signature (#21170)', () => {
  test('Produit, Aide, Légal — dans cet ordre, avec leurs pages', () => {
    const groups = groupsOf(footerOf());
    expect(groups.map((group) => group.heading)).toEqual(['Produit', 'Aide', 'Légal']);
    expect(groups[0]?.hrefs).toEqual(['/#world', '/download', '/partners', '/about']);
    expect(groups[1]?.hrefs).toEqual(['/help', '/faq', '/contact']);
    expect(groups[2]?.hrefs).toEqual(['/privacy', '/terms', '/child-safety', '/account/deletion']);
    expect(groups[1]?.labels).toEqual(['Centre d’aide', 'FAQ', 'Contact']);
  });

  test('« Supprimer mon compte » est dans le groupe Légal, vers l’adresse déclarée à Google Play', () => {
    const legal = groupsOf(footerOf())[2];
    expect(legal?.labels.at(-1)).toBe('Supprimer mon compte');
    expect(legal?.hrefs.at(-1)).toBe('/account/deletion');
  });

  test('chaque langue a ses propres mots pour les groupes et la suppression', () => {
    for (const language of LANDING_LANGUAGES.filter((code) => code !== 'fr')) {
      const copy = LANDING_COPY[language];
      for (const key of ['footerProduct', 'deleteAccount', 'helpCenter', 'menuHelp', 'footerTagline'] as const) {
        expect(copy[key].length).toBeGreaterThan(0);
        expect(copy[key]).not.toBe(LANDING_COPY.fr[key]);
      }
      const html = footerOf({ language, copy });
      expect(groupsOf(html).map((group) => group.heading)).toEqual([copy.footerProduct, copy.help, copy.footerLegal]);
      expect(html).toContain(`>${copy.deleteAccount}</a>`);
    }
  });

  test('la marque et sa phrase ouvrent le pied ; les langues ont leur propre rangée ; la signature ferme', () => {
    const html = footerOf({ children: <span data-signature /> });
    expect(html).toContain('<div class="ld-footer-about">');
    expect(html).toContain('>La messagerie où chacun lit dans sa langue. Gratuite.</p>');
    const languages = /<nav class="ld-footer-langs" aria-label="([^"]*)">([\s\S]*?)<\/nav>/.exec(html);
    expect(languages?.[1]).toBe(LANDING_COPY.fr.languageLabel.replace("'", '&#x27;'));
    expect([...(languages?.[2] ?? '').matchAll(/hrefLang="/g)]).toHaveLength(LANDING_LANGUAGES.length);
    expect(html.indexOf('ld-footer-langs')).toBeLessThan(html.indexOf('data-signature'));
  });

  test('une page omise ne se propose pas, un groupe vidé disparaît, le « Plus » garde le reste atteignable', () => {
    const html = footerOf({ omit: ['download'], more: { pages: ['about', 'help', 'faq', 'partners'], label: 'Plus' } });
    const [outside = '', more = ''] = html.split('<details class="ld-footer-more">');
    expect(outside).not.toContain('href="/download"');
    for (const page of ['about', 'help', 'faq', 'partners']) {
      expect(outside).not.toContain(`href="/${page}"`);
      expect(more).toContain(`href="/${page}"`);
    }
    expect(groupsOf(html).map((group) => group.hrefs)).toEqual([['/#world'], ['/contact'], ['/privacy', '/terms', '/child-safety', '/account/deletion']]);
  });

  test('dans la coque, World Wide vise l’adresse publique ; la suppression reste une route de l’application', () => {
    const html = footerOf({ language: 'en', copy: LANDING_COPY.en, languageLinks: false, siteHref: (path) => `https://meeshy.me${path}` });
    expect(html).toContain('href="https://meeshy.me/en#world"');
    expect(html).toContain('href="/account/deletion"');
  });

  test('sur la landing, World Wide est une ancre de la page et sa langue est la page courante', () => {
    const html = renderToStaticMarkup(<SiteFooter language="en" copy={LANDING_COPY.en} onLanding />);
    expect(html).toContain('href="#world"');
    expect(html).toMatch(/<a href="\/en" hrefLang="en" lang="en" class="ld-chip" aria-current="page">/);
  });
});

describe('une seule feuille de vitrine, dérivée des jetons (#21170)', () => {
  const read = (name: string): string =>
    readFileSync(new URL(`../styles/${name}`, import.meta.url).pathname, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const vitrine = read('vitrine.css');
  const chrome = read('site-chrome.css');

  test('site-chrome.css importe vitrine.css en tête, et aucune des deux n’écrit de couleur', () => {
    expect(chrome.trimStart().startsWith("@import './vitrine.css';")).toBe(true);
    for (const sheet of [vitrine, chrome]) expect(sheet).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
  });

  test('chaque jeton de vitrine se lit dans un jeton iOS', () => {
    const declarations = [...vitrine.matchAll(/(--v-[a-z0-9-]+)\s*:\s*([^;]+);/g)];
    expect(declarations.length).toBeGreaterThan(8);
    for (const [, name, value] of declarations) {
      if (name?.startsWith('--v-font') || name?.startsWith('--v-radius') || name?.startsWith('--v-tap')) continue;
      expect(value).toContain('var(--ios-');
    }
  });

  test('le lien suit le schéma : indigo-400 en sombre, indigo-600 en clair', () => {
    expect(vitrine).toMatch(/:root \{[^}]*--v-brand-ink: var\(--ios-indigo-400\);/);
    expect(vitrine).toMatch(/:root\.light \{[^}]*--v-brand-ink: var\(--ios-indigo-600\);/);
  });

  test('sur téléphone, la navigation, la langue et « Télécharger » quittent la barre pour le menu ; sur grand écran, le menu disparaît', () => {
    const phone = /@media \(max-width: 640px\) \{([\s\S]*?)\n\}/.exec(chrome)?.[1] ?? '';
    expect(phone).toMatch(/\.ld-nav,\s*\.ld-bar-language,\s*\.ld-bar > a\[data-download\] \{\s*display: none;/);
    const wide = /@media \(min-width: 641px\) \{([\s\S]*?)\n\}/.exec(chrome)?.[1] ?? '';
    expect(wide).toMatch(/\.ld-menu \{\s*display: none;/);
    expect(chrome).toMatch(/\.ld-menu-button::-webkit-details-marker \{\s*display: none;/);
    expect(chrome).toMatch(/\.ld-menu:not\(\[open\]\) > \.ld-sheet \{\s*display: none;/);
    expect(chrome).toMatch(/\.ld-bar \{[^}]*flex-wrap: nowrap;/);
  });

  test('les cibles du cadre font au moins 44 px', () => {
    for (const selector of ['.ld-menu-button', '.ld-menu-link', '.ld-footer-group a']) {
      const start = chrome.indexOf(`${selector} {`);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(chrome.slice(start, chrome.indexOf('}', start))).toMatch(/min-height: (4[4-9]px|var\(--v-tap\))/);
    }
  });
});
