import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup as render } from 'react-dom/server';

import {
  INSTITUTIONAL_PATTERN,
  INSTITUTIONAL_ROUTES,
} from '../../scripts/lib/institutional-routes.mjs';
import { ROUTES } from '../routes/route-table';
import { resolveRouteAccess } from '../lib/session-guard';
import { PAGE_CONTACT } from './contact';
import { PAGE_FAQ } from './faq';
import { questionItems } from './faq-panels';
import { PAGE_HELP } from './help';
import { InstitutionalPage } from './page';
import { pageText, sectionId } from './text';

/**
 * « CENTRE D'AIDE » ET « FAQ » — LES DEUX ADRESSES DU BINAIRE DÉJÀ DISTRIBUÉ
 * (#7287).
 *
 * `SupportView.swift:64-65` ouvre `https://meeshy.me/help` et
 * `https://meeshy.me/faq`. Ce ne sont pas des maquettes : elles sont DANS
 * l'application publiée sur l'App Store, et on ne peut pas les y corriger sans
 * une nouvelle revue. Depuis la bascule de meeshy.me sur la v2, les deux
 * rendaient « adresse inconnue » — sur le chemin qu'emprunte précisément un
 * utilisateur qui a DÉJÀ un problème.
 *
 * Ce témoin garde les quatre propriétés dont dépend « la page s'ouvre » :
 * déclarée à la SOURCE UNIQUE, non masquée par la coquille, énumérée par les
 * DEUX miroirs qui ne peuvent pas importer cette source (`nginx.conf` et
 * `sw-institutional.js`), lisible SANS COMPTE. Chacune se casse en silence —
 * une page écrite sur le disque que personne ne sert rend un 200 qui a l'air
 * vivant, et un miroir oublié la fait repartir sur le réseau à chaque visite
 * sans rien casser de visible (c'est ce que le second miroir a coûté, #7287).
 */

const NGINX = readFileSync(new URL('../../nginx.conf', import.meta.url), 'utf8');
const SW = readFileSync(new URL('../../public/sw-institutional.js', import.meta.url), 'utf8');

describe('les deux adresses que l’app publiée ouvre sont servies', () => {
  test('« help » et « faq » sont déclarées à la SOURCE UNIQUE des adresses institutionnelles', () => {
    // La source unique alimente le préchauffage, le refus de repli du service
    // worker, l'inventaire de parité et la vérification des coques. Les y
    // déclarer, c'est les servir partout à la fois ; les oublier ici, c'est
    // écrire deux documents que personne ne route.
    expect(INSTITUTIONAL_ROUTES).toContain('help');
    expect(INSTITUTIONAL_ROUTES).toContain('faq');
  });

  test('le service worker ne sert PAS la coquille de l’application sur ces adresses', () => {
    // Sans ce refus, un visiteur qui REVIENT reçoit `index.html` : le document
    // est bien sur le disque, et il voit quand même une page blanche. C'est le
    // défaut que #5554 a payé sur les cinq premières pages.
    for (const path of ['/help', '/help/', '/faq', '/faq/']) {
      expect(INSTITUTIONAL_PATTERN.test(path)).toBe(true);
    }
    // ... et le motif reste ancré : une adresse de l'application qui COMMENCE
    // par le même mot n'est pas exclue par erreur.
    expect(INSTITUTIONAL_PATTERN.test('/help-me')).toBe(false);
  });

  /* LES DEUX MIROIRS QUI NE PEUVENT PAS IMPORTER LA SOURCE UNIQUE.
     `institutional-routes.mjs` énumère ses TROIS consommateurs — tous des
     modules, tous à jour par construction. Ces deux-ci ne sont pas des
     modules : `nginx.conf` est de la CONFIGURATION, `sw-institutional.js` est
     servi tel quel depuis `public/` et chargé par `importScripts`. Ni l'un ni
     l'autre ne peut importer quoi que ce soit, donc les deux recopient la
     liste — et aucun des deux n'avait de témoin.

     Ce dépôt a DÉJÀ payé une divergence de cette liste (`institutional-routes
     .mjs` § « Les trois listes ont divergé une fois »), et #7287 en a payé une
     seconde sur le second miroir : `/help/` et `/faq/` repartaient chercher
     leur document SUR LE RÉSEAU à chaque visite, pendant que les cinq autres
     coûtaient zéro requête. La page s'affichait, avec le bon titre — seul
     `check-institutional.mjs`, qui compte les requêtes sur un navigateur réel,
     l'a vu. Les deux cas de table ci-dessous ferment la porte AVANT ce gate. */
  const miroirs: readonly { readonly nom: string; readonly source: string; readonly motif: RegExp }[] = [
    { nom: 'nginx.conf', source: NGINX, motif: /location ~ \^\/\(([a-z|-]+)\)\(\\\.html\|\/\)\?\$/ },
    { nom: 'sw-institutional.js', source: SW, motif: /const INSTITUTIONAL_ROUTES = \[([^\]]+)\]/ },
  ];

  for (const { nom, source, motif } of miroirs) {
    test(`${nom} énumère CHAQUE adresse de la source unique — le miroir ne diverge pas`, () => {
      const declaration = motif.exec(source);
      // La déclaration ABSENTE est un échec NOMMÉ, jamais une liste vide
      // comparée à une liste vide : c'est la forme de témoin qui verdit sur le
      // fichier disparu ou renommé.
      expect(declaration).not.toBeNull();
      const listed = (declaration?.[1] ?? '')
        .split(/[|,]/)
        .map((r) => r.trim().replace(/^'|'$/g, ''))
        .filter((r) => r !== '');
      expect(listed.sort()).toEqual([...INSTITUTIONAL_ROUTES].sort());
    });
  }

  test('elles sont lisibles SANS COMPTE — aucune n’est une route de l’application', () => {
    // Un document pré-rendu ne traverse pas la garde de session : il est servi
    // par nginx AVANT le repli de l'application. Le vérifier explicitement
    // ferme la porte à l'inverse — quelqu'un qui en ferait demain une route
    // applicative les ferait entrer sous la garde, et `/settings` y est PRIVÉE.
    const patterns = Object.values(ROUTES).map((r) => r.pattern);
    expect(patterns).not.toContain('/help');
    expect(patterns).not.toContain('/faq');

    // Et si elles y entraient un jour, la garde les laisserait passer : une
    // clé qu'elle ne connaît pas est publique et neutre.
    for (const routeKey of ['help', 'faq']) {
      expect(
        resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey }),
      ).toBe('allow');
    }
  });
});

describe('le contenu des deux pages est RÉEL', () => {
  test('la FAQ répond aux questions qu’un utilisateur de Meeshy se pose', () => {
    /* Le critère de fin de #7287 dit « avec du contenu » — pas « avec une
       page ». Ce témoin nomme les cinq sujets que l'issue énumère : une FAQ
       qui perdrait l'un d'eux en refonte rougirait ici plutôt qu'en production,
       chez quelqu'un qui cherchait justement cette réponse. */
    const texte = JSON.stringify(PAGE_FAQ).toLowerCase();
    for (const sujet of ['traduction', 'langue', 'vocal', 'confidentialité', 'compte']) {
      expect(texte).toContain(sujet);
    }
  });

  test('aucune des deux pages n’est une coquille — ni gabarit vide, ni « à venir »', () => {
    for (const page of [PAGE_HELP, PAGE_FAQ]) {
      expect(page.sections.length).toBeGreaterThanOrEqual(4);
      for (const section of page.sections) {
        expect(section.blocks.length).toBeGreaterThan(0);
      }
      // Une page d'aide qui annonce son propre retard est pire qu'une page
      // absente : elle fait perdre le geste à quelqu'un qui cherchait de l'aide.
      expect(JSON.stringify(page).toLowerCase()).not.toContain('à venir');
      expect(JSON.stringify(page).toLowerCase()).not.toContain('bientôt disponible');
    }
  });

  test('les deux traversent le rendu partagé et en ressortent avec leur contenu', () => {
    for (const page of [PAGE_HELP, PAGE_FAQ]) {
      const html = render(<InstitutionalPage page={page} route={page === PAGE_HELP ? 'help' : 'faq'} version="2.0.10" />);
      // `react-dom/server` échappe les entités comme le préchauffage : on
      // cherche donc chaque titre tel qu'il SORT, pas tel qu'il est écrit.
      const served = (text: string): string => text.replace(/&/g, '&amp;').replace(/'/g, '&#x27;');
      expect(html).toContain(served(page.title));
      for (const section of page.sections) {
        expect(html).toContain(served(section.title));
      }
    }
  });

  test('chaque page renvoie vers l’autre — on arrive sur l’une en cherchant l’autre', () => {
    // La rangée de suite est le SEUL chemin entre les deux pour un lecteur
    // arrivé depuis l'app : elles n'ont pas de menu.
    expect(PAGE_HELP.run.links.map((l) => l.href)).toContain('/faq');
    expect(PAGE_FAQ.run.links.map((l) => l.href)).toContain('/help');
  });
});

/**
 * L'AIDE SE LIT SUR TÉLÉPHONE (#21170, planche vitrine § 6 et § 7) — la FAQ
 * en volets `<details>` groupés par thème, une ancre par question ; le
 * contact en trois cartes qui agissent d'un toucher.
 */
const faqHtml = (): string => render(<InstitutionalPage page={PAGE_FAQ} route="faq" version="2.0.10" />);
const contactHtml = (): string => render(<InstitutionalPage page={PAGE_CONTACT} route="contact" version="2.0.10" />);
const served = (text: string): string => text.replace(/&/g, '&amp;').replace(/'/g, '&#x27;').replace(/"/g, '&quot;');

describe('/faq — une question est un volet, et chaque volet a son ancre', () => {
  test('les vingt-quatre questions gardent leur texte mot pour mot', () => {
    const pairs = questionItems(PAGE_FAQ).map((item) => [item.question, item.answer]);
    expect(pairs.length).toBe(24);
    expect(createHash('sha256').update(JSON.stringify(pairs)).digest('hex').slice(0, 16)).toBe('6d8c1986d49d7dd7');
  });

  test('chaque question est un <details> dont le résumé est la question', () => {
    const html = faqHtml();
    const panels = html.match(/<details class="inst-qa"/g) ?? [];
    expect(panels.length).toBe(24);
    for (const item of questionItems(PAGE_FAQ)) {
      expect(html).toContain(`<summary>${served(item.question)}</summary>`);
    }
  });

  test('la première question est ouverte, les autres repliées, et aucune n’est exclusive', () => {
    const html = faqHtml();
    const opened = html.match(/<details class="inst-qa" open=""/g) ?? [];
    expect(opened.length).toBe(1);
    expect(html.indexOf('<details class="inst-qa" open=""')).toBe(html.indexOf('<details class="inst-qa"'));
    expect(html).not.toMatch(/<details class="inst-qa"[^>]*name=/);
  });

  test('chaque réponse porte l’ancre de sa question, unique sur la page et distincte des thèmes', () => {
    const html = faqHtml();
    const ids = questionItems(PAGE_FAQ).map((item) => sectionId(item.question));
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(html).toContain(`<div class="inst-qa-answer" id="${id}">`);
    const themes = PAGE_FAQ.sections.map((section) => sectionId(section.title));
    expect(ids.filter((id) => themes.includes(id))).toEqual([]);
    expect(html).toContain('id="qui-traduit-mes-messages"');
  });

  test('les thèmes se parcourent par puces sur téléphone et par sommaire « Thèmes » en bureau, jamais par un sommaire replié', () => {
    const html = faqHtml();
    expect(html).toContain('aria-label="Thèmes"');
    expect(html).not.toContain('Sur cette page');
    const chips = html.match(/<a class="inst-chip" href="#[^"]+"/g) ?? [];
    const themed = PAGE_FAQ.sections.filter((section) => section.blocks.some((block) => block.kind === 'questions'));
    expect(chips.length).toBe(themed.length);
    for (const section of themed) expect(html).toContain(`<a class="inst-chip" href="#${sectionId(section.title)}"`);
  });

  test('un thème annonce ses questions par un titre de section, jamais un titre dans le résumé', () => {
    const html = faqHtml();
    expect(html).toContain('<h2 class="inst-theme-title">La traduction</h2>');
    expect(html).not.toMatch(/<summary>[^<]*<h[1-6]/);
  });

  test('/help garde le gabarit des pages longues : aucune question n’y est inventée', () => {
    expect(questionItems(PAGE_HELP)).toEqual([]);
    const html = render(<InstitutionalPage page={PAGE_HELP} route="help" version="2.0.10" />);
    expect(html).toContain('Sur cette page');
    expect(html).not.toContain('class="inst-qa"');
  });
});

describe('/contact — trois cartes qui agissent d’un toucher', () => {
  test('écrire, lire l’aide, trouver l’adresse : trois cartes, l’e-mail en tête', () => {
    const html = contactHtml();
    const cards = html.match(/<li class="inst-contact-card"/g) ?? [];
    expect(cards.length).toBe(3);
    const write = html.indexOf('<h2>Nous écrire</h2>');
    const help = html.indexOf('<h2>Aide et FAQ</h2>');
    expect(write).toBeGreaterThan(-1);
    expect(write).toBeLessThan(help);
    expect(help).toBeLessThan(html.indexOf('<address>'));
  });

  test('l’e-mail s’ouvre d’un toucher, en appel principal, et l’aide en appel discret', () => {
    const html = contactHtml();
    expect(html).toContain('<a class="ld-btn ld-btn--primary" href="mailto:contact@meeshy.me">contact@meeshy.me</a>');
    expect(html).toContain('<a class="ld-btn ld-btn--ghost" href="/help">');
  });

  test('l’adresse et la disponibilité sont celles d’avant, mot pour mot', () => {
    const html = contactHtml();
    for (const row of ['Meeshy Inc.', 'Bâtiment A, 3ème étage', '12 Rue de la Paix', '75002 Paris, France']) {
      expect(html).toContain(served(row));
    }
    expect(html).toContain('Du lundi au vendredi, 9h00 - 18h00 (heure de Paris)');
    expect(pageText(PAGE_CONTACT)).toContain('contact@meeshy.me');
  });

  test('« Comment nous rejoindre » a quitté la page (décision porteur du 2026-11-30)', () => {
    const html = contactHtml();
    for (const gone of ['Comment nous rejoindre', 'Roissybus', 'RER A', 'Parking Bourse']) expect(html).not.toContain(gone);
  });

  test('les titres sont en casse française', () => {
    expect(contactHtml()).not.toContain('Notre Adresse');
    expect(PAGE_CONTACT.run.title).toBe('Liens utiles');
  });
});
