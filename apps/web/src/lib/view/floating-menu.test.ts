import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog, translate } from '@/lib/i18n-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from '@/lib/inline-interface-language-bootstrap.js';
import { ROUTES } from '@/routes/route-table';
import {
  ADMIN_DESTINATION,
  CONVERSATIONS_DESTINATION,
  FEED_DESTINATION,
  GAME_DESTINATION,
  MENU_LADDER,
  PROFILE_DESTINATION,
  allFloatingDestinations,
  feedDiscDestination,
  FLOATING_RUNG_EXIT_MS,
  FLOATING_RUNG_STAGGER_MS,
  floatingLadderExitMs,
  floatingRungDragScale,
  menuLadderFor,
} from './floating-menu';
import { showsFloatingMenus } from './floating-gate';

/**
 * LA TABLE DES DESTINATIONS FLOTTANTES (#6214, #6104) — miroir de
 * `RootMenuLadderEntry.swift`, dont `RootMenuLadderEntryTests.swift:15-19`
 * verrouille l'ordre exactement de cette façon.
 *
 * Ce fichier garde DEUX choses qu'aucune capture ne montre : l'ORDRE des six
 * barreaux — qui est un fait de produit, pas un détail d'implémentation, et
 * qu'un tri accidentel casserait en silence — et le fait que chaque
 * destination MÈNE QUELQUE PART.
 */

describe('les six barreaux de l’échelle', () => {
  /**
   * L'ordre vient d'iOS et ne se renégocie pas au fil des lots. Un témoin
   * écrit sur l'ENSEMBLE (« les six sont là ») resterait vert si deux
   * barreaux permutaient — or permuter Notifications et Appels déplace la
   * cible la plus fréquente sous le doigt de la moins fréquente.
   */
  test('sont exactement ceux d’iOS, dans l’ordre d’iOS', () => {
    expect(MENU_LADDER.map((e) => e.key)).toEqual([
      'game',
      'links',
      'notifications',
      'calls',
      'communities',
      'settings',
    ]);
  });

  /**
   * « DÉCOUVRIR » A QUITTÉ L'ÉCHELLE (#21315) : la vue Amis s'ouvre depuis la
   * porte « Amis » des en-têtes, qui porte aussi sa pastille. L'adresse
   * `/discover` reste servie, avec ses disques.
   */
  test('n’incluent plus « Découvrir », dont l’adresse garde ses disques', () => {
    expect(allFloatingDestinations().map((e) => e.key)).not.toContain('discover');
    expect(MENU_LADDER.some((e) => e.badge !== undefined && e.badge !== 'unreadNotifications')).toBe(false);
    expect(showsFloatingMenus('discover')).toBe(true);
  });

  /**
   * LE PROFIL N'EST PAS UN BARREAU. iOS l'ouvre au second tap sur l'avatar
   * (`RootView.swift:1570-1579`) et le documente en toutes lettres dans
   * `RootMenuLadderEntry.swift:13-15`. Lui inventer une septième entrée
   * serait ajouter au produit une porte qu'il n'a pas.
   */
  test('n’incluent pas le profil, qui s’ouvre depuis l’avatar', () => {
    expect(MENU_LADDER.map((e) => e.key)).not.toContain('profile');
  });

  /**
   * Le Flux non plus : il est le bouton de GAUCHE en entier, pas une entrée
   * de l'échelle de droite.
   */
  test('n’incluent pas le Flux, qui est l’autre bouton', () => {
    expect(MENU_LADDER.map((e) => e.key)).not.toContain('feed');
  });
});

/**
 * **LE BARREAU D'ADMINISTRATION** (#6458) — une extension WEB assumée : iOS n'a
 * pas d'espace d'administration. Deux faits se gardent ici, et un témoin écrit
 * sur un seul d'entre eux resterait vert sur la mauvaise implémentation.
 */
describe('le barreau « Administration »', () => {
  /**
   * Sans le droit, l'échelle est celle d'iOS À L'IDENTIQUE — pas « six
   * barreaux », mais les six d'iOS dans l'ordre d'iOS. Une échelle qui
   * insérerait le barreau puis le masquerait en CSS le laisserait dans le
   * parcours de tabulation.
   */
  test('n’existe pas sans le droit : l’échelle est celle d’iOS', () => {
    expect(menuLadderFor({ canAccessAdmin: false }).map((e) => e.key)).toEqual(MENU_LADDER.map((e) => e.key));
  });

  /**
   * AVEC le droit, il vient EN DERNIER : les six barreaux d'iOS gardent leur
   * rang, donc leur place sous le doigt — un administrateur qui passe de l'app
   * native au web retrouve « Réglages » là où il l'a laissé.
   */
  test('vient en dernier avec le droit, les six d’iOS gardant leur rang', () => {
    expect(menuLadderFor({ canAccessAdmin: true }).map((e) => e.key)).toEqual([...MENU_LADDER.map((e) => e.key), 'admin']);
  });

  /**
   * Même mot que la rangée des Réglages et que le titre de l'écran (`admin.title`),
   * même glyphe que la rangée (`key`) : la dimension 6 — « même mot, même
   * icône » — se tient par la CLÉ, pas par une chaîne recopiée.
   */
  test('mène à /admin, se nomme comme l’écran et porte le glyphe de la rangée des Réglages', () => {
    expect(ADMIN_DESTINATION.route).toBe('admin');
    expect(ADMIN_DESTINATION.labelKey).toBe('admin.title');
    expect(ADMIN_DESTINATION.glyph).toEqual({ set: 'socle', name: 'key' });
  });

  /** Sa teinte est un JETON de la palette dérivée d'iOS, jamais un hexadécimal inventé. */
  test('porte une teinte de jeton, distincte des six', () => {
    expect(ADMIN_DESTINATION.tint).toMatch(/^var\(--ios-[a-z0-9-]+\)$/);
    expect(MENU_LADDER.map((e) => e.tint)).not.toContain(ADMIN_DESTINATION.tint);
  });
});

/**
 * **LE DISQUE DU FLUX BASCULE** (#6456) — `onLeftTap: showFeed.toggle()`
 * (`RootView.swift:1557-1565`). Le même disque montre le Flux ou ramène aux
 * conversations ; son nom et son glyphe disent où le tap MÈNE, jamais où l'on
 * est — un disque « Flux » posé sur le Flux annoncerait un geste sans effet.
 */
describe('la destination du disque de gauche', () => {
  test('sur le Flux, il ramène aux conversations', () => {
    expect(feedDiscDestination('feed')).toBe(CONVERSATIONS_DESTINATION);
    expect(CONVERSATIONS_DESTINATION.route).toBe('list');
  });

  /**
   * Toutes les AUTRES routes qui portent les disques, pas seulement la liste :
   * un témoin écrit sur `list` seul resterait vert sur une loi « liste ⇒ Flux,
   * sinon conversations », qui ferait du disque un retour sur les Réglages.
   */
  test('partout ailleurs où les disques paraissent, il ouvre le Flux', () => {
    const autres = ['list', 'links', 'notifications', 'calls', 'discover', 'communities', 'settings', 'profile'];
    for (const route of autres) {
      expect({ route, porte: showsFloatingMenus(route) }).toEqual({ route, porte: true });
      expect({ route, destination: feedDiscDestination(route).key }).toEqual({ route, destination: 'feed' });
    }
  });

  /** « Même mot, même icône » (dimension 6) : le glyphe du retour est la marque, celle qu'iOS peint Flux ouvert. */
  test('les deux faces portent deux noms et deux glyphes distincts', () => {
    expect(CONVERSATIONS_DESTINATION.labelKey).not.toBe(FEED_DESTINATION.labelKey);
    expect(CONVERSATIONS_DESTINATION.glyph).toEqual({ set: 'marque' });
    expect(FEED_DESTINATION.glyph).toEqual({ set: 'flottant', name: 'stack' });
  });
});

describe('aucune destination flottante ne ment', () => {
  /**
   * **LE TÉMOIN QUI JUSTIFIE #6214.** La loi 4 de la planche — « un contrôle
   * existe s'il a un effet » — ne se prouve pas en regardant le bouton : elle
   * se prouve en vérifiant que son adresse est DÉCLARÉE. Ce dépôt a déjà payé
   * l'inverse sur le rail des stories, dont chaque tuile pointait vers un fil
   * « faute de route ».
   *
   * Il rougit sur la faute la plus probable du lot : ajouter un barreau sans
   * ajouter sa route.
   */
  test('chaque destination nomme une route déclarée', () => {
    for (const destination of allFloatingDestinations()) {
      expect(Object.keys(ROUTES)).toContain(destination.route);
    }
  });

  /**
   * Les neuf, pas seulement les six — le Flux et le profil sont des
   * destinations à part entière, et ce sont précisément celles qu'une
   * énumération centrée sur l'échelle oublie. L'administration aussi (#6458) :
   * absente de `MENU_LADDER`, elle échapperait sinon aux deux témoins qui
   * suivent — la route déclarée et le libellé unique dans sept langues.
   */
  test('les dix destinations sont comptées', () => {
    expect(allFloatingDestinations()).toHaveLength(10);
    expect(allFloatingDestinations()).toContain(GAME_DESTINATION);
    expect(allFloatingDestinations()).toContain(FEED_DESTINATION);
    expect(allFloatingDestinations()).toContain(CONVERSATIONS_DESTINATION);
    expect(allFloatingDestinations()).toContain(PROFILE_DESTINATION);
    expect(allFloatingDestinations()).toContain(ADMIN_DESTINATION);
  });
});

describe('chaque destination se dit', () => {
  /**
   * Un libellé vide rendrait un barreau muet pour VoiceOver comme pour l'œil :
   * le disque coloré ne dit rien de ce qu'il ouvre.
   */
  test('porte un libellé dans chacune des sept langues', async () => {
    for (const language of SUPPORTED_INTERFACE_LANGUAGES) {
      await loadInterfaceCatalog(language);
      for (const destination of allFloatingDestinations()) {
        expect(translate(language, destination.labelKey).trim().length).toBeGreaterThan(0);
      }
    }
  });

  /**
   * Deux destinations qui se NOMMENT pareil seraient indiscernables au lecteur
   * d'écran — dans chaque langue, pas seulement en français.
   */
  test('porte un libellé qui n’appartient qu’à elle, dans chaque langue', async () => {
    for (const language of SUPPORTED_INTERFACE_LANGUAGES) {
      await loadInterfaceCatalog(language);
      const labels = allFloatingDestinations().map((d) => translate(language, d.labelKey));
      expect({ language, distinct: new Set(labels).size }).toEqual({ language, distinct: labels.length });
    }
  });

  /**
   * Deux barreaux de la même teinte seraient indiscernables au coin de l'œil,
   * qui est exactement la façon dont on lit une échelle qu'on connaît déjà.
   */
  test('porte une teinte qui n’appartient qu’à elle', () => {
    const teintes = MENU_LADDER.map((e) => e.tint);
    expect(new Set(teintes).size).toBe(teintes.length);
  });
});

describe('le barreau du jeu (#17769)', () => {
  /**
   * Le jeu s'ouvre en deux touchers depuis tout écran racine : en tête de
   * l'échelle, au plus près du bouton, sous le mot et le trophée qu'il porte
   * déjà dans les Réglages et le Profil (« même mot, même icône »).
   */
  test('ouvre la Progression, en tête, avec le trophée', () => {
    expect(MENU_LADDER[0]).toBe(GAME_DESTINATION);
    expect(GAME_DESTINATION.route).toBe('progression');
    expect(GAME_DESTINATION.glyph).toEqual({ set: 'socle', name: 'trophy' });
  });

  /**
   * « Jeu masqué » retire le barreau — jamais monté puis caché, sinon le lien
   * resterait dans le parcours de tabulation.
   */
  test('quitte l’échelle quand le jeu est masqué', () => {
    const keys = menuLadderFor({ canAccessAdmin: false, gameHidden: true }).map((e) => e.key);
    expect(keys).not.toContain('game');
    expect(keys).toEqual(MENU_LADDER.filter((e) => e !== GAME_DESTINATION).map((e) => e.key));
    expect(menuLadderFor({ canAccessAdmin: false }).map((e) => e.key)[0]).toBe('game');
  });
});

/**
 * LA SORTIE DE L'ÉCHELLE (#18460) — `menuAnimation` d'iOS joue l'aller ET le
 * retour. La sortie rejoue l'entrée à l'envers, cascade inversée : l'échelle
 * reste montée le temps du dernier barreau, retard compris.
 */
describe('floatingLadderExitMs', () => {
  test('un barreau : la durée d’une sortie', () => {
    expect(floatingLadderExitMs(1)).toBe(FLOATING_RUNG_EXIT_MS);
  });

  test('chaque barreau de plus ajoute un pas de cascade', () => {
    expect(floatingLadderExitMs(MENU_LADDER.length)).toBe(FLOATING_RUNG_EXIT_MS + (MENU_LADDER.length - 1) * FLOATING_RUNG_STAGGER_MS);
  });

  test('la sortie dure le fondu court du kit, la cascade garde le pas d’iOS', () => {
    expect({ exit: FLOATING_RUNG_EXIT_MS, stagger: FLOATING_RUNG_STAGGER_MS }).toEqual({ exit: 160, stagger: 40 });
  });

  test('aucun barreau : rien à attendre', () => {
    expect(floatingLadderExitMs(0)).toBe(0);
  });
});

/**
 * **LA SORTIE JOUE VRAIMENT** (#18460, revue). CSS ne relance pas une animation
 * dont le NOM ne change pas : passer `floating-rung-in` en `reverse` une fois
 * l'entrée finie met l'animation dans sa phase « après », et la tenue `forwards`
 * d'un sens inversé est sa PREMIÈRE image. Mesuré dans Chromium : l'opacité tombe
 * à 0 dans l'image même, aucune cascade ne se voit, et l'échelle reste montée,
 * invisible, le temps de `floatingLadderExitMs`. La sortie nomme donc ses propres
 * images, identiques à celles de l'entrée, pour que le sens inverse en soit
 * l'exact miroir.
 */
describe('l’échelle s’ouvre en rebond et se ferme sans rebond, comme iOS (#21704)', () => {
  const css = readFileSync(new URL('../../styles/floating-menus.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');
  const regle = (selecteur: string): string => css.match(new RegExp(`${selecteur.replace(/[.[\]'=]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
  const images = (nom: string): string => css.match(new RegExp(`@keyframes\\s+${nom}\\s*\\{([\\s\\S]*?\\})\\s*\\}`))?.[1]?.replace(/\s+/g, ' ').trim() ?? '';

  test('aucune courbe écrite à la main : les barreaux prennent les jetons du kit', () => {
    expect(css).not.toContain('cubic-bezier');
    expect(regle('.floating-rung')).toContain('floating-rung-in var(--motion-morph-duration) var(--motion-morph)');
  });

  test('la sortie a ses propres images, jouées dans le sens, sur le fondu court', () => {
    const sortie = regle('.floating-rung[data-leaving]');
    expect(sortie).toContain('floating-rung-out var(--motion-reduced-duration) var(--motion-reduced)');
    expect(sortie).not.toContain('reverse');
    expect(images('floating-rung-out')).toMatch(/^from \{ opacity: 1;.*to \{ opacity: 0;/u);
  });

  test('le disque s’enfonce par le kit et son anneau vient des jetons', () => {
    expect(regle('.floating-disc')).not.toContain('transition');
    expect(css).not.toMatch(/\.floating-disc:active/u);
    expect(regle('.floating-disc')).not.toMatch(/#000|#fff/u);
  });

  test('ouvrir le menu fait rebondir son disque, sauf sous mouvement réduit', () => {
    expect(regle(".floating-disc[aria-expanded='true']")).toContain('var(--motion-morph-duration) var(--motion-morph)');
    const reduit = css.slice(css.lastIndexOf('prefers-reduced-motion: reduce'));
    expect(reduit).toMatch(/\.floating-disc\[aria-expanded='true'\]\s*\{\s*animation: none/u);
  });
});

/**
 * **L'ACCORDÉON DU GLISSER (#18202)** — jumelle web de #18201 : pendant le
 * glisser, le disque grossit à 1,15 et chaque barreau suit avec une échelle
 * qui décroît le long de l'échelle, jamais sous le repos. Le SUIVI est
 * l'information ; l'échelle et la chaîne sont du décor — sous Reduce Motion,
 * ou au repos, tout retombe à 1.
 */
describe('floatingRungDragScale (#18202)', () => {
  test('le premier barreau partage l’échelle du disque, puis un pas de 0,03 par rang, jamais sous 1', () => {
    expect([0, 1, 2, 3, 4].map((rung) => Number(floatingRungDragScale(rung, true).toFixed(2)))).toEqual([1.15, 1.12, 1.09, 1.06, 1.03]);
    expect([5, 6, 40].map((rung) => floatingRungDragScale(rung, true))).toEqual([1, 1, 1]);
  });

  test('sous Reduce Motion, aucune échelle', () => {
    expect([0, 3].map((rung) => floatingRungDragScale(rung, false))).toEqual([1, 1]);
  });
});

describe('la feuille du glisser (#18202)', () => {
  const css = readFileSync(new URL('../../styles/floating-menus.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');

  test('la chaîne est une durée qui croît avec le rang, jamais un délai qui figerait les barreaux tant que le doigt bouge', () => {
    const rule = /\[data-dragging\] > \.floating-rung\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('transition: transform calc(var(--floating-rung-drag-duration) + var(--rung) * var(--floating-rung-drag-step))');
    expect(rule).not.toContain('delay');
    expect(css.slice(0, css.indexOf(rule)).lastIndexOf('no-preference')).toBeGreaterThan(css.slice(0, css.indexOf(rule)).lastIndexOf(': reduce'));
  });
});
