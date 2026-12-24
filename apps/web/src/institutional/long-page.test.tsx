import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { renderToStaticMarkup as render } from 'react-dom/server';

import { PAGE_ABOUT } from './about';
import { PAGE_CHILD_SAFETY } from './child-safety';
import { PAGE_MINORS } from './minors';
import { PAGE_PARTNERS } from './partners';
import { PAGE_PRIVACY } from './privacy';
import { PAGE_TERMS } from './terms';
import { InstitutionalPage } from './page';
import { readingMinutes, sectionId } from './text';
import type { Block, ContentPage } from './type';

/**
 * LE GABARIT DES PAGES LONGUES (#21170, planche vitrine § 5) — fil d'Ariane,
 * date et durée de lecture sous le titre, sommaire replié sur téléphone et
 * collé à gauche en bureau, titres en casse française, carte d'aide finale.
 */
const LONG_PAGES = [
  ['about', PAGE_ABOUT],
  ['child-safety', PAGE_CHILD_SAFETY],
  ['minors', PAGE_MINORS],
  ['partners', PAGE_PARTNERS],
  ['privacy', PAGE_PRIVACY],
  ['terms', PAGE_TERMS],
] as const;

const withoutTitles = (block: Block): unknown =>
  block.kind === 'cartes' ? block.cards.map(({ title: _title, ...rest }) => rest) : block;

const bodyFingerprint = (page: ContentPage): string =>
  createHash('sha256')
    .update(
      JSON.stringify([
        page.hero,
        page.mention,
        page.description,
        page.mee,
        page.sections.map((section) => section.blocks.map(withoutTitles)),
        { ...page.run, title: undefined },
      ]),
    )
    .digest('hex')
    .slice(0, 16);

/**
 * LE TEXTE, MOT POUR MOT. La mise en page change, le texte juridique non :
 * l'empreinte de tout ce qui n'est pas un titre a été relevée avant le lot.
 * Un paragraphe touché par mégarde la fait tomber.
 */
describe('Pages longues — le texte reste mot pour mot', () => {
  const recorded: Record<(typeof LONG_PAGES)[number][0], string> = {
    about: '440934f41ee5918b',
    'child-safety': '6df7ae14a3a50cbd',
    minors: 'f5faa39d25e6af05',
    partners: '4dcbeb4b485f5776',
    privacy: '08d12098fd4a93a5',
    terms: '82c900bd169b85f2',
  };
  for (const [route, page] of LONG_PAGES) {
    test(`/${route} : hors titres, le contenu est celui d’avant le gabarit`, () => {
      expect(bodyFingerprint(page)).toBe(recorded[route]);
    });
  }
});

const PROPER_NOUNS = new Set(['Meeshy', 'Mee', 'Meo', 'Global', 'Sang', 'Kernel']);

const englishCaseWords = (title: string): readonly string[] =>
  title
    .split(/\s+/)
    .slice(1)
    .flatMap((word) => word.split(/['’]/).slice(-1))
    .filter((word) => /^[A-ZÀ-Ý][a-zà-ÿ]/.test(word) && !PROPER_NOUNS.has(word.replace(/[^\p{L}]/gu, '')));

describe('Pages longues — les titres sont en casse française', () => {
  for (const [route, page] of LONG_PAGES) {
    test(`/${route} : aucun titre en Casse Anglaise`, () => {
      const titles = [
        page.title,
        page.run.title,
        ...page.sections.flatMap((section) => [
          section.title,
          ...section.blocks.flatMap((block) => (block.kind === 'cartes' ? block.cards.map((card) => card.title) : [])),
        ]),
      ];
      expect(titles.filter((title) => englishCaseWords(title).length > 0)).toEqual([]);
    });
  }
});

describe('Pages longues — chaque section a son ancre', () => {
  test('une ancre se lit sans accents ni ponctuation', () => {
    expect(sectionId('Âge et mineurs')).toBe('age-et-mineurs');
    expect(sectionId("Votre carnet d'adresses")).toBe('votre-carnet-d-adresses');
    expect(sectionId('Qu’est-ce que Meeshy ?')).toBe('qu-est-ce-que-meeshy');
  });

  for (const [route, page] of LONG_PAGES) {
    test(`/${route} : les ancres sont uniques`, () => {
      const ids = page.sections.map((section) => sectionId(section.title));
      expect(new Set(ids).size).toBe(ids.length);
    });
  }

  test('la durée de lecture se compte sur le texte lu, à la minute supérieure', () => {
    expect(readingMinutes(PAGE_PRIVACY)).toBeGreaterThanOrEqual(5);
    expect(readingMinutes({ title: PAGE_TERMS.title, description: PAGE_TERMS.description, run: PAGE_TERMS.run, sections: [] })).toBe(1);
  });
});

describe('Pages longues — le gabarit rendu', () => {
  const html = render(<InstitutionalPage page={PAGE_PRIVACY} route="privacy" version="3.1.0" />);

  test('le fil d’Ariane dit le groupe du pied puis la page, la page courante marquée', () => {
    expect(html).toContain('<nav class="inst-crumb" aria-label="Fil d’Ariane"><ol><li>Légal</li><li><a href="/privacy" aria-current="page">Confidentialité</a></li></ol></nav>');
  });

  test('la date et la durée de lecture suivent le titre', () => {
    expect(html).toMatch(/<h1 class="inst-h1">Politique de confidentialité<\/h1><p class="inst-meta"><span>Dernière mise à jour : 15 décembre 2026<\/span><span>\d+ min de lecture<\/span><\/p>/);
  });

  test('le titre de page n’emploie plus `text-screen`', () => {
    expect(html).not.toContain('text-screen');
  });

  test('au-delà de six sections, le sommaire du téléphone est replié, et le bureau a le sien, collé à gauche', () => {
    expect(html).toContain('<details class="inst-toc"><summary>Sur cette page</summary>');
    expect(html).toContain('<aside class="inst-toc-side">');
    for (const section of PAGE_PRIVACY.sections) {
      const id = sectionId(section.title);
      expect(html).toContain(`<section id="${id}"`);
      expect(html.split(`href="#${id}"`).length - 1).toBe(2);
    }
  });

  test('six sections ou moins : le sommaire du téléphone est ouvert', () => {
    const partners = render(<InstitutionalPage page={PAGE_PARTNERS} route="partners" version="3.1.0" />);
    expect(PAGE_PARTNERS.sections.length).toBeLessThanOrEqual(6);
    expect(partners).toContain('<details class="inst-toc" open=""><summary>Sur cette page</summary>');
    expect(partners).toContain('<li>Produit</li><li><a href="/partners" aria-current="page">Partenaires</a></li>');
  });

  test('la rangée de suite devient une carte d’aide : un bouton principal, les autres discrets', () => {
    const card = /<section class="inst-help"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
    expect(card).toContain('>Liens utiles</h2>');
    const buttons = [...card.matchAll(/class="ld-btn ld-btn--(primary|ghost)"/g)].map((m) => m[1]);
    expect(buttons[0]).toBe('primary');
    expect(buttons.slice(1).every((kind) => kind === 'ghost')).toBe(true);
    expect(buttons.length).toBe(PAGE_PRIVACY.run.links.length);
  });

  test('la page reste sans script', () => {
    expect(html).not.toContain('<script');
  });
});
