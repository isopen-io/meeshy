import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { resolveEngagementProgress } from '@meeshy/shared/utils/engagement-progress';
import { PROGRESSION_CONCEPTS, progressionConcepts, type ProgressionConcept } from '@meeshy/shared/utils/progression-layout';

import type { EngagementWithGame } from '@/lib/api/engagement';
import { ENGAGEMENT_PROGRESS_FIXTURE } from '@/lib/api/engagement-fixture';
import { GAME_EXTRAS_TODAY, gameBlockWithExtrasFixture } from '@/lib/api/game-fixture';
import { gamePrefs } from '@/lib/game/preferences';
import { loadGameCatalog, translateGame } from '@/lib/i18n-game-catalog';
import { interfaceDirection, SUPPORTED_INTERFACE_LANGUAGES } from '@/lib/inline-interface-language-bootstrap.js';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { coinDetail } from '@/lib/view/game-detail';
import { conceptView, ficheView } from '@/lib/view/progression-concepts';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ProgressionBody } from './progression';
import { ConceptFiche } from './progression-concept';
import type { GameActions } from './progression-game-actions';

/**
 * « PROGRESSION » EN SOUS-MENUS (#9563) — la première page ne porte que des
 * cartes de concept (tête, données importantes, à quoi ça sert, comment ça
 * marche), chaque concept a sa fiche où vivent ses données et ses gestes. Les
 * deux écrans parcourent la MÊME liste (`progressionConcepts`, `packages/shared`).
 * Le tableau de bord n'existe plus (amendement n° 4) : il redisait la première
 * page et les fiches.
 */

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/me/progression' });
  await Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map((language) => loadGameCatalog(language)));
});
afterEach(() => {
  document.documentElement.lang = 'fr';
  document.documentElement.dir = 'ltr';
  gamePrefs.set({ hidden: false });
});
afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const idle: GameActions = {
  mint: () => undefined,
  reroll: () => undefined,
  claimChest: () => undefined,
  buyFreeze: () => undefined,
  relight: () => undefined,
  pause: () => undefined,
  chooseGoal: () => undefined,
  closeGoalSign: () => undefined,
  pending: { mint: false, rerollId: null, chest: false, freeze: false, relight: false, pause: false, goal: false },
  errors: {},
  celebration: null,
  strikeKey: 0,
};

const NOW = new Date(`${GAME_EXTRAS_TODAY}T10:00:00.000Z`);
const before = resolveEngagementProgress(ENGAGEMENT_PROGRESS_FIXTURE);
const playing: EngagementWithGame = { ...before, game: gameBlockWithExtrasFixture(), mintBadgeLoss: 2 };

const dom = (html: string): HTMLElement => {
  const host = document.createElement('div');
  host.innerHTML = html;
  return host;
};

const hub = (progress: EngagementWithGame): HTMLElement => dom(renderToStaticMarkup(<ProgressionBody progress={progress} now={NOW} />));
const fiche = (concept: ProgressionConcept, progress: EngagementWithGame): HTMLElement =>
  dom(renderToStaticMarkup(<ConceptFiche concept={concept} progress={progress} host={{ actions: idle, online: true }} now={NOW} />));

/** Rendu UNE fois, à la première lecture : le DOM et les catalogues n'existent qu'après `beforeAll`. */
const once = <T,>(make: () => T): (() => T) => {
  const made: { value?: T } = {};
  return () => {
    if (!('value' in made)) made.value = make();
    return made.value as T;
  };
};

const cards = (page: HTMLElement): readonly string[] =>
  [...page.querySelectorAll('[data-concept-card]')].map((card) => card.getAttribute('data-concept-card') ?? '');

const inLanguage = (language: InterfaceLanguage): void => {
  document.documentElement.lang = language;
  document.documentElement.dir = interfaceDirection(language);
};

describe('la fixture sert les quinze concepts', () => {
  test('sinon les témoins ci-dessous ne parcourraient qu’une partie de la liste', () => {
    expect(progressionConcepts(playing)).toEqual([...PROGRESSION_CONCEPTS]);
  });
});

describe('la première page : une carte par concept, et rien d’autre', () => {
  const page = once(() => hub(playing));

  test('chaque concept servi a sa carte, dans l’ordre partagé', () => {
    expect(cards(page())).toEqual([...progressionConcepts(playing)]);
  });

  test('la première carte est celle du rang, le niveau la suit (#17394)', () => {
    expect(cards(page()).slice(0, 2)).toEqual(['glory', 'level']);
  });

  for (const concept of PROGRESSION_CONCEPTS) {
    test(`${concept} : la carte entière ouvre la fiche, sa tête dit le nom puis la valeur sur une ligne`, () => {
      const card = page().querySelector(`[data-concept-card="${concept}"]`);
      expect(card?.tagName).toBe('A');
      expect(card?.getAttribute('href')).toBe(`/me/progression/concept/${concept}`);
      const view = conceptView(concept, playing, NOW, { hub: true });
      expect(card?.querySelector('[data-concept-name]')?.textContent).toBe(view.name);
      expect(card?.querySelector('[data-concept-value]')?.textContent).toBe(view.value);
      expect(view.value).not.toBe('');
      expect(card?.querySelector('[data-concept-value]')?.className).toContain('truncate');
    });
  }

  for (const concept of PROGRESSION_CONCEPTS) {
    test(`${concept} : une ligne en petit, celle de la vue — ni pastilles, ni pourquoi, ni comment : la fiche les dit (#11178)`, () => {
      const card = page().querySelector(`[data-concept-card="${concept}"]`);
      const view = conceptView(concept, playing, NOW, { hub: true });
      expect(card?.querySelectorAll('[data-chip]')).toHaveLength(0);
      expect(card?.querySelector('[data-concept-why], [data-concept-how]')).toBeNull();
      expect(card?.querySelector('[data-concept-line]')?.textContent ?? null).toBe(view.line?.text ?? null);
    });
  }

  test('aucun geste sur la première page : ni bouton, ni frappe, ni coffre, ni gel', () => {
    expect(page().querySelectorAll('button')).toHaveLength(0);
    for (const gesture of ['#game-mint', '#game-missions', '#game-flame-panel', '[data-game-mint-action]', '[data-meesh-mint]']) {
      expect({ gesture, found: page().querySelector(gesture) !== null }).toEqual({ gesture, found: false });
    }
  });

  test('aucune jauge sur la première page : elles vivent dans la tête des fiches (#11178)', () => {
    expect(page().querySelectorAll('[role="progressbar"]')).toHaveLength(0);
  });

  test('plus de tableau de bord : les cartes d’abord, puis carnet, règles, réglages', () => {
    const rows = [...page().querySelectorAll('[data-progression-row]')].map((row) => [row.getAttribute('data-progression-row'), row.getAttribute('href')]);
    expect(rows).toEqual([
      ['carnet', '/me/progression/carnet'],
      ['regles', '/me/progression/regles'],
      ['reglages', '/me/progression/reglages'],
    ]);
    const order = [...page().querySelectorAll('[data-progression-row], [data-concept-card]')].map((node) => node.getAttribute('data-progression-row') ?? 'carte');
    expect(order[0]).toBe('carte');
    expect(order.slice(-3)).toEqual(['carnet', 'regles', 'reglages']);
    expect(page().querySelector('a[href="/me/progression/tableau-de-bord"]')).toBeNull();
  });

  test('chaque carte et chaque ligne est une cible de 44 points', () => {
    for (const target of page().querySelectorAll('[data-concept-card], [data-progression-row]')) {
      expect((target as HTMLElement).style.minHeight).toBe('44px');
    }
  });

  test('une jauge de fiche se remplit depuis sa valeur précédente : elle porte le repère que le style anime', () => {
    const bars = PROGRESSION_CONCEPTS.flatMap((concept) => [...fiche(concept, playing).querySelectorAll('[data-fiche-hero="generic"] [role="progressbar"]')]);
    expect(bars.length).toBeGreaterThan(3);
    for (const bar of bars) expect(bar.querySelector('[data-game-gauge-fill]')).not.toBeNull();
  });

  test('la ligne de Mee se pose au-dessus de tout quand l’hôte la fournit', () => {
    const withGuide = dom(renderToStaticMarkup(<ProgressionBody progress={playing} now={NOW} guide={<p data-guide-slot="">Mee</p>} />));
    const first = withGuide.querySelector('[data-guide-slot], [data-progression-row], [data-concept-card]');
    expect(first?.hasAttribute('data-guide-slot')).toBe(true);
  });
});

describe('un ancien serveur, sans bloc `game`', () => {
  const page = once(() => hub(before));

  test('les cartes que la progression d’avant sert restent ; aucune autre', () => {
    expect(cards(page())).toEqual([...progressionConcepts(before)]);
    for (const concept of ['level', 'meesh', 'flame', 'elans', 'badges', 'succes']) expect(cards(page())).toContain(concept);
    for (const concept of ['points', 'glory', 'missions', 'league', 'season', 'prestige', 'showcase', 'atlas']) expect(cards(page())).not.toContain(concept);
  });

  test('chaque carte restante dit une valeur ; sa ligne manque seulement pour les compteurs, dont la jauge dit le reste (épure #18148)', () => {
    const counters = ['badges', 'succes', 'defis', 'atlas'];
    for (const concept of progressionConcepts(before)) {
      const card = page().querySelector(`[data-concept-card="${concept}"]`);
      expect({ concept, value: card?.querySelector('[data-concept-value]')?.textContent === '' }).toEqual({ concept, value: false });
      if (counters.includes(concept)) continue;
      expect({ concept, line: card?.querySelector('[data-concept-line]') !== null }).toEqual({ concept, line: true });
    }
  });

  test('aucune carte ne dit « 0 / 0 »', () => {
    expect(page().textContent).not.toContain('0 / 0');
  });

  test('les portes du jeu (carnet, règles, réglages) n’existent pas sans jeu', () => {
    expect(page().querySelectorAll('[data-progression-row]')).toHaveLength(0);
  });

  test('chaque concept restant a sa fiche', () => {
    for (const concept of progressionConcepts(before)) {
      expect({ concept, fiche: fiche(concept, before).querySelector('[data-concept-fiche]') !== null }).toEqual({ concept, fiche: true });
    }
  });

  test('la fiche des Meeshes garde la frappe d’avant', () => {
    const canMint: EngagementWithGame = { ...before, meesh: { ...(before.meesh ?? { balance: 0, mintedLifetime: 0, debitablePoints: 0, floorPoints: 0, mintCost: 1200, progress: 1, firstMintedAt: null, lastMintedAt: null }), missingPoints: 0, canMint: true } };
    expect(fiche('meesh', canMint).querySelector('button')).not.toBeNull();
  });
});

describe('la fiche d’un concept : même gabarit partout', () => {
  for (const concept of PROGRESSION_CONCEPTS) {
    test(`${concept} : l’instant d’abord — héros, « Où j’en suis », les gestes — puis l’explication : « C’est quoi ? », « Comment en gagner », « Comment m’en servir »`, () => {
      const page = fiche(concept, playing);
      const shown = ficheView(concept, playing, NOW);
      const sections = [...page.querySelectorAll('[data-fiche-section]')].map((section) => section.getAttribute('data-fiche-section'));
      const where = shown.state !== null || shown.facts.length > 0;
      const moment = ['hero', ...(where ? ['where'] : []), ...(sections.includes('gestures') ? ['gestures'] : [])];
      expect(sections.slice(0, moment.length + 3)).toEqual([...moment, 'what', 'earn', 'use']);
      if (shown.hero === 'generic') expect(page.querySelector('[data-fiche-section="hero"]')?.textContent).toContain(conceptView(concept, playing, NOW).value);
      expect(page.querySelectorAll('[data-fiche-section="where"] li').length).toBe(shown.facts.length);
      expect(page.querySelectorAll('[data-fiche-section="earn"] li').length).toBeGreaterThanOrEqual(1);
      expect(page.querySelectorAll('[data-fiche-section="earn"] li').length).toBeLessThanOrEqual(3);
    });
  }

  for (const concept of PROGRESSION_CONCEPTS) {
    test(`${concept} : « C’est quoi ? » mène au carnet des règles, ouvert à l’entrée de ce concept`, () => {
      const link = fiche(concept, playing).querySelector<HTMLAnchorElement>('[data-fiche-section="what"] a[data-rules-door]');
      expect(link?.textContent).toBe('Comment ça marche');
      expect(link?.getAttribute('href')).toBe(`/me/progression/regles?section=concept-${concept}`);
      expect(link?.style.minHeight).toBe('44px');
    });
  }

  test('les gestes de la mission du jour passent avant toute explication', () => {
    const sections = [...fiche('missions', playing).querySelectorAll('[data-fiche-section]')].map((section) => section.getAttribute('data-fiche-section'));
    expect(sections.indexOf('gestures')).toBeGreaterThan(-1);
    expect(sections.indexOf('gestures')).toBeLessThan(sections.indexOf('what'));
  });

  for (const concept of PROGRESSION_CONCEPTS) {
    test(`${concept} : « C’est quoi ? » dit le pourquoi et le comment de la vue — une seule source de texte`, () => {
      const what = fiche(concept, playing).querySelector('[data-fiche-section="what"]');
      const view = conceptView(concept, playing, NOW);
      expect(what?.textContent).toContain(view.why);
      expect(what?.textContent).toContain(view.how);
    });
  }

  test('les gestes vivent dans la fiche de leur concept : frappe, missions et coffre, Flamme', () => {
    expect(fiche('meesh', playing).querySelector('#game-mint')).not.toBeNull();
    expect(fiche('missions', playing).querySelector('#game-missions')).not.toBeNull();
    expect(fiche('flame', playing).querySelector('#game-flame-panel')).not.toBeNull();
    expect(fiche('level', playing).querySelector('#game-mint')).toBeNull();
  });

  test('league placée : la carte de résumé mène à la Ligue, « Aller plus loin » ne la redit pas (#25400)', () => {
    const page = fiche('league', playing);
    expect(page.querySelectorAll('a[href="/me/progression/ligue"]')).toHaveLength(1);
    expect(page.querySelector('[data-fiche-section="more"]')).toBeNull();
  });

  test('league non placée : « Aller plus loin » reste le chemin vers la Ligue', () => {
    const game = playing.game;
    const league = game?.league;
    if (game === undefined || league === undefined) throw new Error('fixture sans ligue');
    const unplaced: EngagementWithGame = { ...playing, game: { ...game, league: { ...league, current: null } } };
    const more = fiche('league', unplaced).querySelector('[data-fiche-section="more"]');
    expect([...(more?.querySelectorAll('a') ?? [])].map((link) => link.getAttribute('href'))).toEqual(['/me/progression/ligue']);
  });

  for (const [concept, href] of [
    ['season', '/me/progression/saison'],
    ['prestige', '/me/progression/prestige'],
    ['badges', '/me/progression/badges'],
    ['defis', '/me/progression/defis'],
    ['succes', '/me/progression/succes'],
    ['showcase', '/me/progression/vitrine'],
    ['atlas', '/me/progression/atlas'],
  ] as const) {
    test(`${concept} : « Aller plus loin » mène à sa sous-page ${href}, et à rien d’autre`, () => {
      const more = fiche(concept, playing).querySelector('[data-fiche-section="more"]');
      expect([...(more?.querySelectorAll('a') ?? [])].map((link) => link.getAttribute('href'))).toEqual([href]);
    });
  }

  test('une fiche sans sous-page n’a pas de « Aller plus loin » : aucun lien transverse vers les règles', () => {
    for (const concept of ['level', 'points', 'meesh', 'glory', 'flame', 'missions', 'elans'] as const) {
      expect({ concept, more: fiche(concept, playing).querySelector('[data-fiche-section="more"]') !== null }).toEqual({ concept, more: false });
    }
    for (const concept of PROGRESSION_CONCEPTS) expect({ concept, rules: fiche(concept, playing).querySelector('a[href="/me/progression/regles"]') !== null }).toEqual({ concept, rules: false });
  });

  test('un concept que le serveur ne sert pas n’a pas de fiche : la page le dit', () => {
    const page = fiche('league', before);
    expect(page.querySelector('[data-concept-fiche]')).toBeNull();
    expect(page.querySelector('[data-fiche-unknown]')).not.toBeNull();
  });
});

describe('« Jeu masqué »', () => {
  /* La carte masquée REMPLACE la liste (#9563, amendement n° 2) : ni carte de concept, ni tableau de bord, ni portes du jeu. Elle porte seule de quoi réafficher le jeu et ouvrir ses réglages. */
  test('la carte masquée remplace la liste : aucune carte de concept, aucune autre entrée', () => {
    gamePrefs.set({ hidden: true });
    const page = hub(playing);
    expect(page.querySelector('#game-hidden')).not.toBeNull();
    expect(cards(page)).toEqual([]);
    expect([...page.querySelectorAll('[data-progression-row]')].filter((row) => row.closest('#game-hidden') === null)).toHaveLength(0);
    expect(page.querySelector('#game-hidden a[href="/me/progression/reglages"]')?.getAttribute('data-progression-row')).toBe('game-hidden-settings');
    expect(page.querySelector('#game-hidden [data-game-show]')).not.toBeNull();
  });

  test('la fiche d’un concept ne montre que la carte masquée', () => {
    gamePrefs.set({ hidden: true });
    for (const concept of ['missions', 'badges', 'level'] as const) {
      const page = fiche(concept, playing);
      expect({ concept, fiche: page.querySelector('[data-concept-fiche]') !== null, card: page.querySelector('#game-hidden') !== null }).toEqual({ concept, fiche: false, card: true });
      expect({ concept, unknown: page.querySelector('[data-fiche-unknown]') !== null }).toEqual({ concept, unknown: false });
    }
  });

  test('devant un ancien serveur, « masqué » ne masque rien : il n’y a pas de jeu à masquer', () => {
    gamePrefs.set({ hidden: true });
    expect(cards(hub(before))).toEqual([...progressionConcepts(before)]);
  });
});

/**
 * AUCUNE CHIP SUR DEUX LIGNES (#9563). Le témoin n'a pas de mise en page : il
 * garde ce qui la produit. Une chip porte `whitespace-nowrap` (son texte ne
 * passe jamais à la ligne), sa rangée `flex-wrap` (le passage à la ligne se fait
 * ENTRE les chips), et son texte tient dans la carte la plus étroite : 320 px de
 * large, moins les marges, laissent 256 px, soit une trentaine de caractères du
 * corps des chips. Un libellé plus long se raccourcit dans le catalogue.
 */
const CHIP_MAX_CHARS = 32;

describe('aucune chip sur deux lignes, dans les sept langues', () => {
  const surfaces = (): readonly HTMLElement[] => [
    hub(playing),
    hub(before),
    ...PROGRESSION_CONCEPTS.map((concept) => fiche(concept, playing)),
    ...progressionConcepts(before).map((concept) => fiche(concept, before)),
  ];

  for (const language of SUPPORTED_INTERFACE_LANGUAGES as readonly InterfaceLanguage[]) {
    test(`${language} : chaque chip tient sur une ligne, et la rangée passe à la ligne entre deux chips`, () => {
      inLanguage(language);
      const chips = surfaces().flatMap((page) => [...page.querySelectorAll('[data-chip]')]);
      /* La première page n'en porte plus (#11178) : les pastilles qui restent sont celles des gestes des fiches. */
      expect(chips.length).toBeGreaterThan(10);
      for (const chip of chips) {
        const text = chip.textContent ?? '';
        expect({ language, text, nowrap: chip.className.includes('whitespace-nowrap') }).toEqual({ language, text, nowrap: true });
        expect({ language, text, row: chip.closest('.flex-wrap') !== null }).toEqual({ language, text, row: true });
        expect({ language, text, fits: [...text].length <= CHIP_MAX_CHARS }).toEqual({ language, text, fits: true });
      }
    });
  }

  test('toute pastille de texte des écrans de la progression est une chip déclarée', () => {
    const pills = surfaces().flatMap((page) => [...page.querySelectorAll('span.rounded-chip.text-check, li.rounded-chip.text-check')]);
    expect(pills.length).toBeGreaterThan(0);
    for (const pill of pills) expect({ text: pill.textContent, declared: pill.hasAttribute('data-chip') }).toEqual({ text: pill.textContent, declared: true });
  });
});

/**
 * DEUX LIGNES AU PLUS pour « à quoi ça sert » et pour « comment ça marche ».
 * Mesuré dans un navigateur à 320 px, dans les sept langues : une phrase de 72
 * caractères tient sur deux lignes du corps de la carte ; au-delà, elle est
 * coupée par des points de suspension au milieu de son explication. La borne se
 * garde ici, dans le catalogue, là où la phrase s'écrit.
 */
const SENTENCE_MAX_CHARS = 72;

describe('les deux phrases de la carte tiennent sur deux lignes à 320 px', () => {
  for (const language of SUPPORTED_INTERFACE_LANGUAGES as readonly InterfaceLanguage[]) {
    test(`${language} : aucune phrase de carte ne dépasse ${SENTENCE_MAX_CHARS} caractères`, () => {
      inLanguage(language);
      for (const concept of PROGRESSION_CONCEPTS) {
        const view = conceptView(concept, playing, NOW, { hub: true });
        for (const sentence of [view.why, view.how]) {
          expect({ language, concept, sentence, fits: [...sentence].length <= SENTENCE_MAX_CHARS }).toEqual({ language, concept, sentence, fits: true });
        }
      }
    });
  }

  test('un lecteur d’écran entend le niveau que l’anneau dessine', () => {
    const ring = hub(playing).querySelector('[data-concept-card="level"] [role="img"]');
    expect(ring?.getAttribute('aria-label')).toMatch(/^Niveau \d+$/);
  });

  test('le nom d’un concept passe à la ligne plutôt que de se couper', () => {
    const name = hub(playing).querySelector('[data-concept-card="missions"] [data-concept-name]');
    expect(name?.className).not.toContain('truncate');
    expect(name?.className).toContain('break-words');
  });
});

/**
 * LES TROIS RÈGLES DE DÉDOUBLONNAGE (#9563, amendement n° 4), posées dans
 * `conceptView` et `ficheView` :
 *   1. une donnée appartient à UN concept ;
 *   2. une pastille ou une ligne ne redit jamais la valeur de tête ;
 *   3. dans la fiche, une pièce de jeu REMPLACE le héros, et « Où j'en suis » ne
 *      liste ni la valeur montrée ni ce que la pièce montre.
 */
const refsOf = (concept: ProgressionConcept, progress: EngagementWithGame): readonly string[] => {
  const view = conceptView(concept, progress, NOW);
  return [view.valueId, ...(view.line?.facts ?? []), ...view.facts.map((fact) => fact.id)];
};

const owners = (progress: EngagementWithGame, key: string): readonly ProgressionConcept[] =>
  progressionConcepts(progress).filter((concept) => refsOf(concept, progress).includes(key));

const withGame = (patch: (game: NonNullable<EngagementWithGame['game']>) => NonNullable<EngagementWithGame['game']>): EngagementWithGame => ({
  ...playing,
  game: patch(gameBlockWithExtrasFixture()),
});

describe('la prochaine pièce se nomme par son DESSIN (#11483)', () => {
  test('le n° 248, ordinaire après la centième, se dit « or » dans l’Héritage et dans la feuille de la pièce', () => {
    const progress = withGame((game) => ({ ...game, mint: { ...game.mint, number: 248, edition: 'silver' } }));
    const expected = `${translateGame('fr', 'game.mint.number_label', { number: '248' })} · ${translateGame('fr', 'game.edition.gold')}`;
    expect(conceptView('meesh', progress, NOW).facts.find((fact) => fact.id === 'mint_next')?.value).toBe(expected);
    expect(coinDetail(progress)?.facts.find((fact) => fact.label === translateGame('fr', 'game.fact.next_meesh'))?.value).toBe(expected);
  });
});

describe('règle 1 — une donnée appartient à un seul concept', () => {
  const windy = withGame((game) => ({ ...game, boosts: { ...game.boosts, tailwind: 2 }, level: { ...game.level, prestige: 2 }, prestige: game.prestige === undefined ? undefined : { ...game.prestige, stars: 2 } }));
  const short = withGame((game) => ({ ...game, mint: { ...game.mint, canMint: false, missingPoints: 120 } }));

  test('ta lumière est aux Étincelles, le multiplicateur aux Élans, les étoiles à la Renaissance, le prix de la Meesh à l’Héritage', () => {
    expect(owners(windy, 'sparks_pocket')).toEqual(['points']);
    expect(owners(windy, 'factor')).toEqual(['elans']);
    expect(owners(windy, 'tailwind')).toEqual(['elans']);
    expect(owners(windy, 'prestige_stars')).toEqual(['prestige']);
    expect(owners(windy, 'mint_price')).toEqual(['meesh']);
    expect(owners(windy, 'mint_next')).toEqual(['meesh']);
  });

  test('le Voyage compte des pas, jamais des « étoiles » (épopée § 4, #11173 ; la Renaissance : game-prestige.test.tsx)', () => {
    for (const language of SUPPORTED_INTERFACE_LANGUAGES) {
      document.documentElement.lang = language;
      const label = (concept: ProgressionConcept, id: string): string | undefined =>
        ficheView(concept, windy, NOW).facts.find((fact) => fact.id === id)?.label;
      expect({ language, label: label('season', 'season_stars') }).toEqual({ language, label: translateGame(language, 'game.fact.strides') });
    }
    document.documentElement.lang = 'fr';
    expect(ficheView('season', windy, NOW).facts.find((fact) => fact.id === 'season_stars')?.label).toBe('Pas');
  });

  test('ce qui manque pour frapper est à l’Héritage, comme la frappe possible : la fiche des Étincelles y mène (#11178)', () => {
    expect(owners(short, 'mint_missing')).toEqual(['meesh']);
    expect(owners(playing, 'can_mint')).toEqual(['meesh']);
    expect(owners(playing, 'mint_missing')).toEqual([]);
  });

  test('devant un ancien serveur, sans Étincelles, le score reste au Niveau et le manque à l’Héritage', () => {
    const wallet = before.meesh;
    if (wallet === undefined) throw new Error('fixture sans Meeshes');
    const short: EngagementWithGame = { ...before, meesh: { ...wallet, canMint: false, missingPoints: 120 } };
    expect(owners(short, 'score')).toEqual(['level']);
    expect(owners(short, 'mint_missing')).toEqual(['meesh']);
  });
});

describe('règle 2 — la ligne et les données ne redisent jamais la valeur de tête', () => {
  for (const [name, progress] of [['jeu', playing], ['ancien serveur', before]] as const) {
    test(`${name} : ni la ligne ni une donnée ne porte l’identité de la valeur`, () => {
      for (const concept of progressionConcepts(progress)) {
        const view = conceptView(concept, progress, NOW);
        expect({ concept, line: view.line?.facts.includes(view.valueId) ?? false }).toEqual({ concept, line: false });
        expect({ concept, facts: view.facts.some((fact) => fact.id === view.valueId) }).toEqual({ concept, facts: false });
      }
    });
  }

  test('la Joute a pour valeur sa ligue, la place est la ligne', () => {
    const game = gameBlockWithExtrasFixture();
    const current = game.league?.current;
    const view = conceptView('league', playing, NOW);
    expect(current).not.toBeNull();
    expect(view.value).not.toContain(String(current?.rank));
    expect(view.line?.text).toContain(String(current?.groupSize));
  });
});

describe('règle 3 — dans la fiche, une pièce de jeu remplace le héros', () => {
  const PIECES = [
    ['level', '#game-level'],
    ['league', '[data-game-league-summary]'],
    ['elans', '#progression-elans'],
    ['meesh', '#game-mint'],
  ] as const;

  for (const [concept, piece] of PIECES) {
    test(`${concept} : la pièce est le héros, montrée une fois, sans héros générique`, () => {
      const page = fiche(concept, playing);
      const hero = page.querySelectorAll('[data-fiche-section="hero"]');
      expect(hero).toHaveLength(1);
      expect(hero[0]?.getAttribute('data-fiche-hero')).toBe('piece');
      expect(hero[0]?.querySelector(piece)).not.toBeNull();
      expect(page.querySelectorAll(piece)).toHaveLength(1);
      expect(ficheView(concept, playing, NOW).hero).toBe('piece');
    });
  }

  test('« Où j’en suis » ne liste pas ce que la pièce montre', () => {
    const where = (concept: ProgressionConcept): readonly string[] => ficheView(concept, playing, NOW).facts.map((fact) => fact.id);
    expect(where('level')).toEqual([]);
    expect(where('meesh')).toEqual([]);
    for (const key of where('league')) expect(['league_zone', 'league_missing', 'league_friends']).toContain(key);
    for (const key of where('elans')) expect(['tailwind']).toContain(key);
    expect(fiche('level', playing).querySelector('[data-fiche-section="where"]')).toBeNull();
    expect(fiche('meesh', playing).querySelector('[data-fiche-section="where"]')).toBeNull();
  });

  test('un héros générique ne redit ni sa valeur ni sa ligne dans « Où j’en suis »', () => {
    for (const concept of progressionConcepts(playing)) {
      const shown = ficheView(concept, playing, NOW);
      const view = conceptView(concept, playing, NOW);
      const head = new Set([view.valueId, ...(view.line?.facts ?? [])]);
      if (shown.hero === 'generic') for (const fact of shown.facts) expect({ concept, id: fact.id, repeats: head.has(fact.id) }).toEqual({ concept, id: fact.id, repeats: false });
    }
  });
});

/**
 * CE QUI DEMANDE UNE ACTION PASSE EN PREMIER (#9563, amendement n° 4, carte de
 * navigation § 4) — une pastille d'action au plus, en tête, teintée ; l'ordre des
 * cartes ne bouge pas.
 */
describe('ce qui demande une action prend la ligne de la carte', () => {
  const firstChip = (progress: EngagementWithGame, concept: ProgressionConcept): string | undefined =>
    hub(progress).querySelector(`[data-concept-card="${concept}"] [data-concept-line]`)?.textContent ?? undefined;
  const urgent = (progress: EngagementWithGame): readonly string[] =>
    [...hub(progress).querySelectorAll('[data-concept-card][data-concept-urgent]')].map((card) => card.getAttribute('data-concept-card') ?? '');

  test('frappe possible : en tête de la carte des Meeshes', () => {
    expect(firstChip(playing, 'meesh')).toBe('Frappe possible');
    expect(urgent(playing)).toEqual(['meesh']);
  });

  test('coffre prêt : en tête de la carte des Missions', () => {
    const ready = withGame((game) => ({ ...game, chest: { ...game.chest, status: 'ready' } }));
    expect(firstChip(ready, 'missions')).toBe('Offrande prête');
    expect(urgent(ready)).toContain('missions');
  });

  test('mission qui expire : « Se termine dans … » en tête de la carte des Missions', () => {
    const item = gameBlockWithExtrasFixture().missions.items[0];
    if (item === undefined) throw new Error('fixture sans mission');
    const personal = { ...item, completedAt: null, startsAt: new Date(NOW.getTime() - 3_600_000).toISOString(), endsAt: new Date(NOW.getTime() + 1_800_000).toISOString(), state: 'active' as const };
    const expiring = withGame((game) => ({ ...game, missions: { ...game.missions, personal } }));
    expect(firstChip(expiring, 'missions')).toMatch(/^Se termine dans/);
  });

  test('Flamme en danger : en tête de la carte de la Flamme', () => {
    const risky = withGame((game) => ({ ...game, flame: { ...game.flame, status: 'at-risk' } }));
    expect(firstChip(risky, 'flame')).toBe('Fais un geste avant minuit');
    expect(urgent(risky)).toContain('flame');
  });

  test('Prestige possible : en tête de la carte du Prestige', () => {
    const ready = withGame((game) => ({ ...game, prestige: game.prestige === undefined ? undefined : { ...game.prestige, canPrestige: true } }));
    expect(firstChip(ready, 'prestige')).toBe('Ta lumière peut renaître');
  });

  test('rien à faire : aucune carte ne se signale, et l’ordre des cartes ne change jamais', () => {
    const calm = withGame((game) => ({ ...game, mint: { ...game.mint, canMint: false, missingPoints: 50 } }));
    expect(urgent(calm)).toEqual([]);
    const ready = withGame((game) => ({ ...game, chest: { ...game.chest, status: 'ready' }, flame: { ...game.flame, status: 'at-risk' } }));
    expect(cards(hub(ready))).toEqual(cards(hub(calm)));
  });
});

/** LA FIN DE MISSION SE PHOTOGRAPHIE (#10816) : la fiche des missions remet sa mission personnelle accomplie à l'hôte de la photo. */
describe('la fiche des missions et la photo de fin de mission', () => {
  test('une mission personnelle accomplie propose sa photo quand l’hôte la sait prendre', () => {
    const game = gameBlockWithExtrasFixture();
    const personal = {
      id: 'm-perso',
      difficulty: 'easy' as const,
      templateKey: 'send-texts',
      signal: 'axis:chat.message',
      prism: false,
      target: 5,
      progress: 5,
      reward: 40,
      glory: 0,
      completedAt: `${GAME_EXTRAS_TODAY}T09:00:00.000Z`,
      startsAt: `${GAME_EXTRAS_TODAY}T08:00:00.000Z`,
      endsAt: `${GAME_EXTRAS_TODAY}T09:30:00.000Z`,
      state: 'completed' as const,
    };
    const progress: EngagementWithGame = { ...playing, game: { ...game, missions: { ...game.missions, unlocked: true, personal } } };
    const render = (onPhotoMission?: () => void) =>
      dom(renderToStaticMarkup(<ConceptFiche concept="missions" progress={progress} host={{ actions: idle, online: true, ...(onPhotoMission === undefined ? {} : { onPhotoMission }) }} now={NOW} />));
    expect(render(() => undefined).querySelector('[data-mission-photo="m-perso"]')).not.toBeNull();
    expect(render().querySelector('[data-mission-photo]')).toBeNull();
  });
});

/**
 * LE CONCEPT « ÉTINCELLES » (clé `points`, porteur 2026-10-16) : la POCHE en valeur, le total à vie en pastille quand il est
 * servi, la dette quand il y en a une — jamais un second solde « à convertir ».
 */
describe('le concept des étincelles : la poche, le total à vie, la dette', () => {
  const sparky = (level: Record<string, unknown>) => withGame((game) => ({ ...game, level: { ...game.level, ...level } as typeof game.level }));
  const chipsOf = (view: EngagementWithGame): readonly string[] => {
    const line = conceptView('points', view, NOW).line;
    return line === null ? [] : [line.text.replace(/\s+/g, ' ')];
  };

  test('la valeur est la poche (sparks), pas la base du niveau', () => {
    const view = sparky({ score: 90_000, sparks: 300 });
    expect(conceptView('points', view, NOW).value).toContain('300');
  });

  test('le cumul paraît en pastille quand le total à vie est servi, et seulement alors', () => {
    expect(chipsOf(sparky({ sparks: 300, sparksLifetime: 5_000 })).some((text) => /5 000 reçues depuis toujours/.test(text))).toBe(true);
    expect(chipsOf(sparky({ sparks: 300 })).some((text) => /Record d’étincelles|cumulées/.test(text))).toBe(false);
  });

  test('après un Prestige, le cumul rapporte le cycle au total à vie (porteur 2026-10-17)', () => {
    expect(chipsOf(sparky({ sparks: 300, sparksCycle: 1_200, sparksLifetime: 5_000 })).some((text) => /1 200 cet Âge · 5 000 en tout/.test(text))).toBe(true);
  });

  test('une ombre prend la ligne, avant le « depuis toujours »', () => {
    expect(chipsOf(sparky({ sparks: 0, sparksDebt: 40 })).some((text) => /Une ombre sur 40 étincelles/.test(text))).toBe(true);
  });
});

/**
 * LE PREMIER RÊVE SOUS LE NIVEAU 5 (#20160) : la passerelle sert un acte facile avant que le Rêve
 * complet s'ouvre (#17370). La tête de la carte le dit, comme l'état de la fiche — jamais « Dès le
 * niveau 5 » au-dessus d'un « 0 sur 1 acte ». Devant un serveur antérieur (aucun acte), la porte reste.
 */
describe('la tête du Rêve sous le niveau 5', () => {
  const firstAct = (): NonNullable<EngagementWithGame['game']>['missions']['items'][number] => {
    const item = gameBlockWithExtrasFixture().missions.items[0];
    if (item === undefined) throw new Error('fixture sans mission');
    return { ...item, progress: 0, completedAt: null };
  };
  const belowFive = (items: NonNullable<EngagementWithGame['game']>['missions']['items']): EngagementWithGame =>
    withGame((game) => ({ ...game, missions: { ...game.missions, unlocked: false, items, personal: null } }));

  test('un acte servi : la tête dit « 0 / 1 » et sa jauge, comme l’état', () => {
    const view = conceptView('missions', belowFive([firstAct()]), NOW);
    expect(view.value).toBe('0 / 1');
    expect(view.valueId).toBe('missions_done');
    expect(view.gauge).toBe(0);
    expect(view.value).not.toContain('niveau 5');
  });

  test('l’acte fait : « 1 / 1 », jauge pleine', () => {
    const view = conceptView('missions', belowFive([{ ...firstAct(), progress: 5, completedAt: '2026-11-02T08:00:00.000Z' }]), NOW);
    expect(view.value).toBe('1 / 1');
    expect(view.gauge).toBe(1);
  });

  test('devant un serveur antérieur (aucun acte), la porte fermée reste : « Dès le niveau 5 »', () => {
    const view = conceptView('missions', belowFive([]), NOW);
    expect(view.value).toContain('5');
    expect(view.valueId).toBe('missions_unlock_level');
    expect(view.gauge).toBeNull();
  });
});

/**
 * LA CARTE SAISON SUIT iOS (#25400, `ProgressionConceptModel.swift`) : en cours, la semaine sur le total ; sans saison
 * en cours, la date d'ouverture du prochain voyage, ou son numéro s'il est déjà ouvert à l'horloge locale — et aucune
 * ligne.
 */
describe('la carte Saison du sommaire', () => {
  const game = playing.game;
  if (game === undefined) throw new Error('fixture sans jeu');
  const upcoming = { number: 2, themeKey: 'language:es', startDay: '2027-02-15', endDay: '2027-04-11' };
  const without = (patch: Partial<NonNullable<EngagementWithGame['game']>>): EngagementWithGame => ({ ...playing, game: { ...game, season: null, ...patch } });

  test('en cours : la semaine sur le total', () => {
    expect(conceptView('season', playing, NOW, { hub: true }).line?.text).toBe(`Semaine ${playing.game?.season?.week ?? 0} / 8`);
  });

  test('à venir : la date d’ouverture, sans ligne', () => {
    const shown = conceptView('season', without({ seasonUpcoming: upcoming }), NOW, { hub: true });
    expect(shown.value).toContain('15');
    expect(shown.value).not.toBe('Aucun en cours');
    expect(shown.line).toBeNull();
  });

  test('déjà ouverte à l’horloge locale : son numéro, sans ligne', () => {
    const shown = conceptView('season', without({ seasonUpcoming: upcoming }), new Date('2027-02-16T10:00:00'), { hub: true });
    expect(shown.value).toBe('Voyage 2');
    expect(shown.line).toBeNull();
  });

  test('rien de servi : « Aucun en cours », sans « Chemin gratuit »', () => {
    const shown = conceptView('season', without({ seasonUpcoming: null }), NOW, { hub: true });
    expect(shown.value).toBe('Aucun en cours');
    expect(shown.line).toBeNull();
  });
});

describe('la section des gestes a son titre, comme iOS (#25400)', () => {
  test('« À toi de jouer » titre les gestes, et ?section=gestures y mène toujours', () => {
    const gestures = fiche('missions', playing).querySelector('[data-fiche-section="gestures"]');
    expect(gestures?.querySelector('h2')?.textContent).toBe('À toi de jouer');
    expect(gestures?.getAttribute('aria-labelledby')).toBe(gestures?.querySelector('h2')?.id ?? 'absent');
    expect(gestures?.className).toContain('scroll-mt-20');
  });
});
