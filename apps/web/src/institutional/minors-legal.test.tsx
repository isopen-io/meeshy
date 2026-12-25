import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup as render } from 'react-dom/server';

import { CURRENT_TERMS_VERSION } from '@meeshy/shared/types/terms';
import { ADULT_AGE, MINIMUM_ACCOUNT_AGE, VOICE_CLONING_MINIMUM_AGE } from '@meeshy/shared/utils/age';

import { INSTITUTIONAL_PATTERN, INSTITUTIONAL_ROUTES } from '../../scripts/lib/institutional-routes.mjs';
import { institutionalHref } from '../lib/institutional-href';
import { PAGE_CHILD_SAFETY } from './child-safety';
import { PAGE_MINORS } from './minors';
import { InstitutionalPage } from './page';
import { INSTITUTIONAL_PAGES } from './pages';
import { PAGE_PRIVACY } from './privacy';
import { PAGE_TERMS } from './terms';
import { pageText, sectionText } from './text';
import type { ContentPage } from './type';

const section = (page: ContentPage, title: string): string => {
  const found = page.sections.find((candidate) => candidate.title === title);
  return found === undefined ? '' : sectionText(found);
};

const framedHrefs = (page: ContentPage, title: string): readonly (string | undefined)[] =>
  (page.sections.find((candidate) => candidate.title === title)?.blocks ?? []).flatMap((block) =>
    block.kind === 'encadre' ? block.rows.map((row) => row.href) : [],
  );

const LEGAL_PAGES = [
  ['Conditions d’utilisation', PAGE_TERMS],
  ['Politique de confidentialité', PAGE_PRIVACY],
  ['Normes de sécurité des enfants', PAGE_CHILD_SAFETY],
  ['Mineurs', PAGE_MINORS],
] as const;

describe('l’âge minimal est 13 ans dans chaque texte légal', () => {
  test('la loi du produit dit 13 et 18', () => {
    expect(MINIMUM_ACCOUNT_AGE).toBe(13);
    expect(ADULT_AGE).toBe(18);
    expect(VOICE_CLONING_MINIMUM_AGE).toBe(18);
  });

  for (const [name, page] of LEGAL_PAGES) {
    test(`${name} : « réservé aux personnes de 13 ans et plus », et aucun autre âge d’entrée`, () => {
      const text = pageText(page);
      expect(text).toMatch(/Meeshy est réservé aux personnes de 13 ans et plus/);
      const entryAges = [...text.matchAll(/Meeshy est (?:réservé aux personnes de|ouvert à partir de) (\d+) ans/g)].map((match) => match[1]);
      expect(new Set(entryAges)).toEqual(new Set(['13']));
      expect(text).not.toMatch(/moins de 1[56] ans, vous ne pouvez/);
    });
  }
});

describe('les CGU portent la règle des mineurs et mènent à leur page', () => {
  const age = section(PAGE_TERMS, 'Âge minimum');

  test('de 13 à 17 ans : avec l’accord du représentant légal', () => {
    expect(age).toMatch(/De 13 à 17 ans, vous utilisez Meeshy avec l'accord de l'un de vos parents ou de votre représentant légal/);
  });

  test('aucun contrôle d’âge n’est prétendu : on le déclare en créant un compte', () => {
    expect(age).toMatch(/Meeshy ne contrôle pas l'âge à l'inscription : en créant un compte, vous déclarez avoir au moins 13 ans/);
    expect(pageText(PAGE_TERMS)).not.toMatch(/nous vérifions votre âge|votre âge est vérifié|contrôle de l'âge est appliqué/i);
  });

  test('la section et la rangée de suite lient la page des mineurs', () => {
    expect(framedHrefs(PAGE_TERMS, 'Âge minimum')).toContain('/minors');
    expect(PAGE_TERMS.run.links.map((link) => link.href)).toContain('/minors');
  });

  test('la politique de confidentialité et les normes de sécurité des enfants y mènent aussi', () => {
    expect(framedHrefs(PAGE_PRIVACY, 'Âge et mineurs')).toContain('/minors');
    expect(PAGE_PRIVACY.run.links.map((link) => link.href)).toContain('/minors');
    expect(PAGE_CHILD_SAFETY.run.links.map((link) => link.href)).toContain('/minors');
  });

  test('la date et la version ne reculent ni n’avancent : CGU du 24 décembre 2026, le reste du 15', () => {
    expect(PAGE_TERMS.mention).toBe('Dernière mise à jour : 24 décembre 2026');
    expect(PAGE_PRIVACY.mention).toBe('Dernière mise à jour : 25 décembre 2026');
    expect(PAGE_MINORS.mention).toBe('Dernière mise à jour : 15 décembre 2026');
    expect(CURRENT_TERMS_VERSION).toBe('2026-12-24');
  });
});

describe('/minors — la page des 13 à 17 ans et de leurs parents', () => {
  test('elle est servie sans compte, comme les autres pages statiques', () => {
    expect(INSTITUTIONAL_ROUTES).toContain('minors');
    expect(INSTITUTIONAL_PATTERN.test('/minors')).toBe(true);
    expect(INSTITUTIONAL_PATTERN.test('/minors/')).toBe(true);
    expect(INSTITUTIONAL_PATTERN.test('/minors-x')).toBe(false);
    expect(INSTITUTIONAL_PAGES.find(({ route }) => route === 'minors')?.page).toBe(PAGE_MINORS);
    expect(institutionalHref('minors', { shell: true })).toBe('https://meeshy.me/minors');
    expect(institutionalHref('minors', { shell: false })).toBe('/minors');
  });

  test('l’accord du représentant légal, et aucun contrôle prétendu', () => {
    const text = section(PAGE_MINORS, 'Âge et accord des parents');
    expect(text).toMatch(/De 13 à 17 ans, vous utilisez Meeshy avec l'accord de l'un de vos parents ou de votre représentant légal/);
    expect(text).toMatch(/Meeshy ne contrôle pas l'âge à l'inscription et ne demande aucun justificatif/);
    expect(text).toMatch(/Déclarer votre date de naissance reste facultatif/);
    expect(pageText(PAGE_MINORS)).not.toMatch(/nous vérifions votre âge|votre âge est vérifié|contrôle de l'âge est appliqué/i);
  });

  test('ce qui dépend de l’âge déclaré : Global en lecture, clonage vocal à 18 ans, bien-être à 15 ans', () => {
    const text = section(PAGE_MINORS, 'Ce qui change avant 18 ans');
    expect(text).toMatch(/date de naissance que vous déclarez/);
    expect(text).toMatch(/Meeshy Global[^.]*lire les messages sans pouvoir y écrire/);
    expect(text).toMatch(/clonage de votre voix[^.]*18 ans et plus/);
    expect(text).toMatch(/15 ans/);
  });

  test('contenus et contacts : des règles nommées', () => {
    const text = section(PAGE_MINORS, 'Contenus et contacts');
    expect(text).toMatch(/photo ou de vidéo intime/);
    expect(text).toMatch(/votre adresse, ni votre école/);
    expect(text).toMatch(/des personnes que vous connaissez/);
    expect(text).toMatch(/bloquez-le, signalez-le et parlez-en à un adulte de confiance/);
  });

  test('signaler : les gestes de l’application, l’adresse, les numéros d’urgence', () => {
    const text = section(PAGE_MINORS, 'Signaler et se faire aider');
    expect(text).toMatch(/« Signaler »/);
    expect(text).toMatch(/safety@meeshy\.me/);
    expect(text).toMatch(/le 17 ou le 112/);
    expect(text).toMatch(/3018/);
    expect(text).toMatch(/119/);
    expect(framedHrefs(PAGE_MINORS, 'Signaler et se faire aider')).toContain('mailto:safety@meeshy.me');
  });

  test('les données : ni vente ni publicité, la date de naissance pour la tranche d’âge, les droits', () => {
    const text = section(PAGE_MINORS, 'Vos données');
    expect(text).toMatch(/ne les vend pas et ne s'en sert pas pour de la publicité/);
    expect(text).toMatch(/sert uniquement à calculer votre tranche d'âge/);
    expect(text).toMatch(/Votre parent ou votre représentant légal peut le demander pour vous/);
  });

  test('un parent sait comment faire fermer un compte', () => {
    const title = 'Parents : faire fermer un compte';
    const text = section(PAGE_MINORS, title);
    expect(text).toMatch(/son nom d'utilisateur et votre lien avec lui/);
    expect(text).toMatch(/vérifier que vous êtes bien son représentant légal/);
    expect(text).toMatch(/dans un délai d'un mois/);
    expect(text).toMatch(/moins de 13 ans[^.]*signalez son compte : nous le fermons/);
    expect(framedHrefs(PAGE_MINORS, title)).toContain('mailto:privacy@meeshy.me');
  });

  test('elle reste courte : six sections, moins de 700 mots', () => {
    expect(PAGE_MINORS.sections).toHaveLength(6);
    expect(pageText(PAGE_MINORS).split(/\s+/).filter(Boolean).length).toBeLessThan(700);
  });

  test('rendue, elle porte son titre, son fil d’Ariane et ses liens de retour', () => {
    const html = render(<InstitutionalPage page={PAGE_MINORS} route="minors" version="2.0.0" />);
    expect(html).toContain('<h1 class="inst-h1">Mineurs sur Meeshy</h1>');
    expect(html).toContain('<a href="/minors" aria-current="page">Mineurs</a>');
    for (const href of ['/terms', '/privacy', '/child-safety']) {
      expect(PAGE_MINORS.run.links.map((link) => link.href)).toContain(href);
    }
    expect(html).not.toContain('<script');
  });
});
