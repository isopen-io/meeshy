import { describe, expect, test } from 'bun:test';

import { auRepos, ciblesAuRepos, classerAtteinte, classerCible, pageAuRepos, pucesSousPlancher, resumeCibles, resumeExclusions, resumePucesSousPlancher } from './reach-at-rest.mjs';
import type { FaitAtteinte, Mesure, PuceRelevee } from './reach-at-rest.mjs';

/**
 * UN CONTRÔLE HORS DU VIEWPORT DOIT FAIRE ROUGIR, PAS DISPARAÎTRE (#7040).
 *
 * Sept gates de peau portaient une copie du même prédicat :
 *
 *     const visible = (r) => r.width > 0 && r.height > 0
 *       && x > 0 && x < innerWidth && y > 0 && y < innerHeight;
 *     const measure = (el) => { if (!visible(el.getBoundingClientRect())) return []; … };
 *
 * `visible()` est un FILTRE, pas une assertion. Un contrôle dont le centre
 * tombe à `x = −326` rend un tableau VIDE : il ne casse rien, il n'apparaît
 * dans aucun relevé, et le gate reste **vert avec un contrôle de moins**. Les
 * assertions en aval (`controls.length >= N && blocked.length === 0`) ne
 * peuvent pas le voir — le plancher `>= N` est posé bien en dessous du nombre
 * réel, et c'est le seul rempart.
 *
 * C'est exactement le défaut qu'il fallait attraper : #7037 (iOS) rapporte un
 * bouton « Fermer » à `x = −326.3` pour un viewport de 402 pt, et le gate qui
 * devrait le dire l'exclut par construction.
 *
 * LE CŒUR DU LOT N'EST PAS LE SIGNALEMENT, C'EST LE TRI. Un prédicat qui crie
 * dès qu'une boîte sort du cadre est aussi inutile qu'un prédicat aveugle : une
 * page voisine de carrousel à `translateX(100%)`, une rangée sous la ligne de
 * flottaison d'un scroller, une vue déclarée `inert` sont LÉGITIMEMENT hors
 * cadre. Elles s'écartent donc par une raison ÉCRITE et COMPTÉE — jamais par
 * un tableau vide, qui ne distingue pas « écarté à bon droit » de « perdu ».
 *
 * La DÉCISION vit ici, pure : la page ne remonte que des FAITS (la boîte, les
 * cadres qui l'écrêtent, ce que `elementFromPoint` a touché, ce que l'auteur a
 * DÉCLARÉ). C'est ce qui rend ce verdict jouable sans navigateur.
 */

const CADRE = { largeur: 390, hauteur: 844 } as const;

const fait = (over: Partial<FaitAtteinte> = {}): FaitAtteinte => ({
  nom: 'Fermer',
  left: 12,
  top: 60,
  width: 44,
  height: 44,
  toucher: 'lui-même',
  par: 'BUTTON',
  declare: null,
  ecrans: [],
  cadre: CADRE,
  ...over,
});

/** Le verdict, RETENU — un écarté ici serait le défaut que ce fichier attrape. */
const mesure = (f: FaitAtteinte): Mesure => {
  const verdict = classerAtteinte(f);
  if (verdict.exclu) throw new Error(`écarté alors qu'il devait être mesuré : ${verdict.raison}`);
  return verdict;
};

describe('un contrôle dont le centre sort du viewport', () => {
  test("est RETENU et RAPPORTÉ faux — le fait exact de #7037 (x = −326,3 pour un cadre de 402)", () => {
    const verdict = mesure(fait({ left: -346.3, width: 40, height: 40, cadre: { largeur: 402, hauteur: 874 } }));

    expect(verdict.ok).toBe(false);
    expect(verdict.raison).toBe('hors viewport');
    expect(verdict.nom).toBe('Fermer');
  });

  test('sort AUSSI par le haut, par le bas et par la droite — les quatre bords, pas seulement celui qui a été signalé', () => {
    const bords = [
      fait({ top: -60 }),
      fait({ top: 900 }),
      fait({ left: 420 }),
      fait({ left: -60 }),
    ];

    expect(bords.map((f) => mesure(f).raison)).toEqual(['hors viewport', 'hors viewport', 'hors viewport', 'hors viewport']);
  });

  test("porte sa HAUTEUR : le plancher de 44 px se mesure sur lui comme sur les autres", () => {
    expect(mesure(fait({ left: -346.3, height: 30 })).hauteur).toBe(30);
  });

  test("dit où il est parti — un relevé qui ne donne pas le centre ne se diagnostique pas", () => {
    expect(mesure(fait({ left: -346.3, width: 40, height: 40 })).par).toBe('hors du cadre (-326,3 ; 80,0)');
  });
});

describe('un élément légitimement hors cadre est écarté par une RAISON, jamais par un tableau vide', () => {
  test("une page voisine de carrousel à translateX(100%) : son centre tombe hors du cadre qui l'écrête", () => {
    const verdict = classerAtteinte(
      fait({
        nom: 'page 2',
        left: 390,
        width: 390,
        height: 600,
        ecrans: [{ nom: 'DIV.carrousel', left: 0, top: 0, right: 390, bottom: 844, defileX: true, defileY: false }],
      }),
    );

    expect(verdict.exclu).toBe(true);
    expect(verdict.raison).toBe('écrêté par DIV.carrousel');
  });

  test("une rangée sous la ligne de flottaison d'un scroller : le comportement d'AVANT, désormais NOMMÉ", () => {
    const verdict = classerAtteinte(
      fait({ nom: 'Réglages', top: 1200, ecrans: [{ nom: 'MAIN#contenu', left: 0, top: 100, right: 390, bottom: 844, defileX: false, defileY: true }] }),
    );

    expect(verdict.exclu).toBe(true);
    expect(verdict.raison).toBe('écrêté par MAIN#contenu');
  });

  test("un élément DANS le cadre de son écrêteur reste mesuré — l'écrêtage n'est pas un laissez-passer", () => {
    const verdict = mesure(fait({ ecrans: [{ nom: 'MAIN#contenu', left: 0, top: 0, right: 390, bottom: 844, defileX: false, defileY: true }] }));

    expect(verdict.ok).toBe(true);
    expect(verdict.raison).toBe('atteint');
  });

  test("un écrêteur lui-même HORS du viewport N'EXCUSE PAS ce qu'il contient — sinon il suffirait d'un conteneur pour blanchir n'importe quel défaut", () => {
    expect(
      mesure(fait({ left: -200, width: 44, ecrans: [{ nom: 'DIV.rail', left: -300, top: 0, right: -100, bottom: 844, defileX: true, defileY: false }] }))
        .raison,
    ).toBe('hors viewport');
  });

  /* La remontée relève TOUS les ancêtres qui écrêtent, jamais le seul plus
     proche : un bouton DANS une page hors cadre est écarté par la PISTE. */
  test("un bouton au-delà du bord d'un rail qui défile est écarté par le RAIL, pas par sa page", () => {
    const verdict = classerAtteinte(
      fait({
        nom: 'Fermer',
        left: 560,
        width: 44,
        ecrans: [{ nom: 'DIV.rail', left: 0, top: 0, right: 390, bottom: 844, defileX: true, defileY: false }],
      }),
    );

    expect(verdict.exclu).toBe(true);
    expect(verdict.raison).toBe('écrêté par DIV.rail');
  });

  /**
   * LA BORNE QUE CE LOT A DÛ POSER — et le seul témoin de ce fichier qui a été
   * écrit APRÈS coup, parce que la première version du prédicat a BLANCHI sa
   * propre mutation.
   *
   * Mesuré sur le `dist` construit : `header a { transform: translateX(-1000px) }`
   * — le fait exact de #7037 rejoué sur le web — sortait le contrôle du
   * `DIV.flex` de l'en-tête, et cet écrêteur l'écartait du relevé. Le gate
   * rougissait quand même, mais par le PLANCHER de comptage (1 mesuré au lieu
   * de 2) : le vieux rempart, pas la mesure. Un conteneur qui écrête aurait
   * suffi à blanchir n'importe quel défaut.
   */
  test("une boîte de TRONCATURE — qui écrête sans défiler — n'excuse RIEN : ce qu'elle perd est perdu", () => {
    const verdict = mesure(
      fait({ left: -1000, ecrans: [{ nom: 'DIV.flex', left: 0, top: 48, right: 390, bottom: 92, defileX: false, defileY: false }] }),
    );

    expect(verdict.raison).toBe('hors viewport');
    expect(verdict.ok).toBe(false);
  });

  test("un écrêteur n'excuse que l'axe sur lequel il défile — sortir en X d'un scroller vertical reste un défaut", () => {
    const verdict = mesure(
      fait({ left: -1000, ecrans: [{ nom: 'MAIN#contenu', left: 0, top: 0, right: 390, bottom: 844, defileX: false, defileY: true }] }),
    );

    expect(verdict.raison).toBe('hors viewport');
  });

  test('ce que l’auteur DÉCLARE hors scène — inert, aria-hidden — s’écarte sous son propre nom', () => {
    expect(classerAtteinte(fait({ declare: 'inert' })).raison).toBe('inert');
    expect(classerAtteinte(fait({ left: -346.3, declare: 'aria-hidden' })).raison).toBe('aria-hidden');
    expect(classerAtteinte(fait({ declare: 'inert' })).exclu).toBe(true);
  });

  test("une boîte sans surface n'a pas de centre à juger", () => {
    expect(classerAtteinte(fait({ width: 0 })).raison).toBe('boîte vide');
    expect(classerAtteinte(fait({ height: 0 })).exclu).toBe(true);
  });
});

describe('ce qui était déjà mesuré garde exactement son verdict', () => {
  test('un contrôle qui retombe sur lui-même est atteint', () => {
    const verdict = mesure(fait());

    expect(verdict.ok).toBe(true);
    expect(verdict.par).toBe('BUTTON');
    expect(verdict.hauteur).toBe(44);
  });

  test("un contrôle volé par un disque flottant reste volé, et dit PAR QUOI", () => {
    const verdict = mesure(fait({ toucher: 'un autre', par: 'un disque flottant' }));

    expect(verdict.ok).toBe(false);
    expect(verdict.par).toBe('un disque flottant');
    expect(verdict.raison).toBe('volé');
  });

  test('rien sous le centre reste un échec', () => {
    expect(mesure(fait({ toucher: 'rien', par: 'rien' })).ok).toBe(false);
  });

  test("les bornes du cadre n'ont pas bougé : un centre posé EXACTEMENT sur le bord était dehors, il l'est encore", () => {
    expect(mesure(fait({ left: -22, width: 44 })).raison).toBe('hors viewport');
    expect(mesure(fait({ left: 368, width: 44 })).raison).toBe('hors viewport');
  });
});

describe("le relevé des exclusions se LIT — sinon un gate redevient aveugle en silence", () => {
  test('il compte et nomme, groupé par raison', () => {
    const resume = resumeExclusions({
      controls: [],
      texts: [],
      exclus: [
        { quoi: 'contrôle', nom: 'a', raison: 'écrêté par MAIN#contenu' },
        { quoi: 'contrôle', nom: 'b', raison: 'écrêté par MAIN#contenu' },
        { quoi: 'texte', nom: 'c', raison: 'inert' },
      ],
    });

    expect(resume).toBe('3 écartés : 2 écrêté par MAIN#contenu, 1 inert');
  });

  test("aucun écarté se dit aussi — le silence est ce qui a coûté le défaut", () => {
    expect(resumeExclusions({ controls: [], texts: [], exclus: [] })).toBe('0 écarté');
  });

  test('un seul écarté se dit au SINGULIER', () => {
    expect(resumeExclusions({ controls: [], texts: [], exclus: [{ quoi: 'contrôle', nom: 'a', raison: 'inert' }] })).toBe('1 écarté : 1 inert');
  });
});

/**
 * UNE CIBLE DE 44 SE MESURE SUR LA BOÎTE RENDUE — ET LE VERDICT NOMME LA CAUSE
 * (#24563).
 *
 * #24558 a été corrigé par deux sessions en parallèle, et la correction gardée à
 * la fusion mesure `offsetHeight` : la boîte de MISE EN PAGE, qu'aucune
 * transformation ne fait varier. Elle règle le défaut visé — une pastille qui
 * ENTRE en `pop` rend 37 pour une cible qui déclare 44 — en rendant le garde
 * aveugle à l'autre moitié de la classe : une cible DURABLEMENT transformée
 * passe à 44 en mesurant 35 sous le doigt.
 *
 * La loi des 44 pt porte sur ce que le doigt ATTEINT. Ces témoins fixent les
 * trois verdicts que cela implique, et le quatrième que la boîte rendue
 * impose : son bruit sous le pixel (#18607), qui faisait rougir une passe sur
 * deux et qu'`offsetHeight` n'avait jamais eu.
 */
describe('une cible de 44 se juge sur la boîte RENDUE, pas sur celle de mise en page', () => {
  test('une cible qui fait 44 à l’écran est atteinte', () => {
    const v = classerCible({ nom: 'Retirer Bruno', rendue: 44, miseEnPage: 44 });
    expect(v.ok).toBe(true);
    expect(v.raison).toBe('atteinte');
  });

  test("une cible DURABLEMENT réduite rougit — c'est ce qu'`offsetHeight` ne voyait plus", () => {
    const v = classerCible({ nom: 'Retirer Bruno', rendue: 35.2, miseEnPage: 44 });
    expect(v.ok).toBe(false);
    expect(v.raison).toBe('réduite par une transformation');
  });

  test('et le verdict distingue « réduite » de « trop courte », parce que cela se corrige ailleurs', () => {
    const v = classerCible({ nom: 'Fermer', rendue: 32, miseEnPage: 32 });
    expect(v.ok).toBe(false);
    expect(v.raison).toBe('trop courte');
  });

  test('la boîte rendue d’une cible à `min-h-11` flappe sous le pixel, et la tolérance l’absorbe (#18607)', () => {
    expect(classerCible({ nom: 'puce', rendue: 44.000030517578125, miseEnPage: 44 }).ok).toBe(true);
    expect(classerCible({ nom: 'puce', rendue: 43.999969482421875, miseEnPage: 44 }).ok).toBe(true);
  });

  test("mais la tolérance est un demi-pixel, pas une porte : une cible trop petite l'est de plusieurs", () => {
    expect(classerCible({ nom: 'puce', rendue: 43.5, miseEnPage: 44 }).ok).toBe(true);
    expect(classerCible({ nom: 'puce', rendue: 43.49, miseEnPage: 44 }).ok).toBe(false);
    expect(classerCible({ nom: 'puce', rendue: 40, miseEnPage: 44 }).raison).toBe('réduite par une transformation');
  });

  test('un plancher explicite remplace les 44, sans toucher à la tolérance', () => {
    expect(classerCible({ nom: 'rangée', rendue: 35.6, miseEnPage: 36, plancher: 36 }).ok).toBe(true);
    expect(classerCible({ nom: 'rangée', rendue: 35.4, miseEnPage: 36, plancher: 36 }).ok).toBe(false);
  });

  test("le résumé d'un gate dit la cause, pas seulement un nombre", () => {
    expect(resumeCibles([classerCible({ nom: 'Retirer Bruno', rendue: 35.2, miseEnPage: 44 })])).toBe(
      '["Retirer Bruno : 35 — réduite par une transformation"]',
    );
    expect(resumeCibles([classerCible({ nom: 'ok', rendue: 44, miseEnPage: 44 })])).toBe('[44]');
  });
});

/**
 * LE TÉMOIN DE COUPLAGE — les deux moitiés ne peuvent pas diverger en silence.
 *
 * #24558 est né de ce que `EN_MOUVEMENT` et les composants qui se déclarent en
 * mouvement avaient divergé sans qu'aucun témoin ne tombe. Même risque ici :
 * `ciblesAuRepos` ne vaut que parce qu'elle attend `auRepos` AVANT de mesurer la
 * boîte rendue. Retirer l'attente laisserait un garde vert qui rougit une passe
 * sur deux — exactement le défaut de départ.
 */
describe('la composition elle-même est sous témoin', () => {
  test('`ciblesAuRepos` attend le repos avant de mesurer', async () => {
    const ordre: string[] = [];
    const page = {
      waitForFunction: async () => {
        ordre.push('repos');
        return undefined;
      },
      $$eval: async () => {
        ordre.push('mesure');
        return [{ nom: 'cible', rendue: 44, miseEnPage: 44 }];
      },
    };
    const cibles = await ciblesAuRepos(page as never, '[data-cible]');
    expect(ordre).toEqual(['repos', 'mesure']);
    expect(cibles[0]?.ok).toBe(true);
  });

  test('un sélecteur sans correspondance rend un relevé VIDE — le plancher de comptage reste au gate (#7040)', async () => {
    const page = { waitForFunction: async () => undefined, $$eval: async () => [] };
    expect(await ciblesAuRepos(page as never, '[data-absent]')).toEqual([]);
  });
});

/**
 * LE REPOS A SEPT DÉFINITIONS DANS CE DÉPÔT, ET CHACUNE SE TROMPE AUTREMENT (#24609).
 *
 * Mesuré : dix-huit fichiers de `apps/web/scripts/` attendent « que ça ne bouge
 * plus », avec au moins sept prédicats distincts — `playState !== 'running'`,
 * `… || iterations === Infinity`, `… || endTime === Infinity`,
 * `!(a instanceof CSSTransition) || …`, `getAnimations().length === 0`,
 * `playState === 'finished'`. Les deux cas qui les séparent sont les deux seuls
 * qui comptent, et ils tombent de part et d'autre :
 *
 * - une animation **INFINIE** (pulsation, anneau d'attente) ne finit jamais :
 *   l'attendre, c'est attendre le délai puis mesurer quand même ;
 * - une **transition CSS** en cours est exactement ce qui fait ENTRER une
 *   couche : l'écarter rend le repos aveugle au seul mouvement qu'il attend.
 *
 * Ces témoins jouent le prédicat tel qu'il part dans la page, sur un `document`
 * simulé : c'est la même fonction, pas une relecture.
 */
const animation = (over: Record<string, unknown> = {}) => ({
  playState: 'running',
  effect: {
    target: null,
    getComputedTiming: () => ({ iterations: 1, endTime: 300, ...((over.timing as object) ?? {}) }),
    ...((over.effect as object) ?? {}),
  },
  ...over,
});

/** Une seule classe simulée, pour que `instanceof Element` tienne d'un témoin à l'autre. */
class ElementSimule {
  closest(_sel: string): object | null {
    return null;
  }
}

/** Une cible animée qui se déclare DANS la portée [sel]. */
const cibleDans = (sel: string) =>
  Object.assign(new ElementSimule(), { closest: (demande: string) => (demande === sel ? {} : null) });

const simuler = (animations: unknown[], { fantome = false } = {}) => {
  const avant = { document: globalThis.document, Element: globalThis.Element };
  Object.assign(globalThis, {
    document: {
      querySelector: (sel: string) => (sel === '[data-dialog-ghost]' && fantome ? {} : null),
      getAnimations: () => animations,
    },
    Element: ElementSimule,
  });
  return () => Object.assign(globalThis, avant);
};

describe('le repos a UNE définition, et elle tranche les deux cas qui séparaient les sept copies', () => {
  test('une animation terminée ne retient rien', () => {
    const rendre = simuler([animation({ playState: 'finished' })]);
    expect(pageAuRepos('dialog')).toBe(true);
    rendre();
  });

  test("une PULSATION est au repos — on ne l'attend pas, parce qu'elle ne finira pas", () => {
    const rendre = simuler([
      animation({ effect: { target: cibleDans('dialog'), getComputedTiming: () => ({ iterations: Number.POSITIVE_INFINITY, endTime: Number.POSITIVE_INFINITY }) } }),
    ]);
    expect(pageAuRepos('dialog')).toBe(true);
    rendre();
  });

  test("…y compris quand le navigateur ne l'exprime QUE par sa fin infinie", () => {
    const rendre = simuler([
      animation({ effect: { target: cibleDans('dialog'), getComputedTiming: () => ({ iterations: 7, endTime: Number.POSITIVE_INFINITY }) } }),
    ]);
    expect(pageAuRepos('dialog')).toBe(true);
    rendre();
  });

  test("une TRANSITION finie et en cours, dans la portée, retient la mesure — c'est le mouvement même qu'on attend", () => {
    const rendre = simuler([animation({ effect: { target: cibleDans('dialog'), getComputedTiming: () => ({ iterations: 1, endTime: 300 }) } })]);
    expect(pageAuRepos('dialog')).toBe(false);
    rendre();
  });

  test('la même animation HORS de la portée ne retient rien', () => {
    const rendre = simuler([animation({ effect: { target: cibleDans('[data-autre]'), getComputedTiming: () => ({ iterations: 1, endTime: 300 }) } })]);
    expect(pageAuRepos('dialog')).toBe(true);
    rendre();
  });

  test("le fantôme d'une modale fermée retient la mesure à lui seul (#18362)", () => {
    const rendre = simuler([], { fantome: true });
    expect(pageAuRepos('dialog')).toBe(false);
    rendre();
  });

  test('un effet sans horloge consultable ne fait pas tomber le prédicat', () => {
    const rendre = simuler([{ playState: 'running', effect: { target: cibleDans('[data-autre]') } }]);
    expect(pageAuRepos('dialog')).toBe(true);
    rendre();
  });

  test("l'attente passe le prédicat et le sélecteur à la page, et un délai épuisé n'est pas une erreur", async () => {
    const vus: unknown[] = [];
    const page = {
      waitForFunction: async (fn: unknown, arg: unknown, opts: unknown) => {
        vus.push([fn, arg, opts]);
        throw new Error('Timeout 3000ms exceeded');
      },
    };
    expect(await auRepos(page as never)).toBeUndefined();
    expect(vus[0]).toEqual([pageAuRepos, 'dialog, [data-layer-motion]', { timeout: 3000 }]);
  });

  test("un garde qui n'attend qu'une famille de couches le DIT, il ne réécrit pas le prédicat", async () => {
    const vus: unknown[] = [];
    const page = { waitForFunction: async (_fn: unknown, arg: unknown, _opts: unknown) => void vus.push(arg) };
    await auRepos(page as never, { selecteur: '[data-call-rail]' });
    expect(vus).toEqual(['[data-call-rail]']);
  });
});

/**
 * LES PUCES D'AMBIANCE — LE ROUGE NOMME LA PUCE (#18606).
 *
 * `check-calls-effects.mjs` § 8 bis mesurait la rangée `[data-call-frame-moods]`
 * dès qu'elle apparaissait : une lecture prise pendant l'entrée (fondu, montée)
 * ou avant les polices rendait une hauteur transitoire, et le gate rougissait
 * sur un couple (mode, gabarit) différent à chaque run — le diagnostic, pas
 * deux défauts. La mesure stable vit dans le gate (polices, repos ciblé sur la
 * rangée, deux lectures identiques) ; ce qui se prouve sans navigateur, c'est
 * le verdict : le plancher de 44 moins la tolérance sous-pixel déjà posée, et
 * un message qui dit quelle puce, à quelle hauteur et à quelle largeur — pour
 * distinguer 43,5 px (le seuil) de 0 px (pas encore peinte). La forme des
 * puces relevées est celle du gate : `id`, `label`, `width`, `height`.
 */
const puce = (over: Partial<PuceRelevee> = {}): PuceRelevee => ({
  id: 'classics',
  label: 'Classiques',
  width: 44,
  height: 44,
  ...over,
});

describe("les puces d'ambiance se jugent au plancher de 44 moins la tolérance sous-pixel", () => {
  test('une puce à 43,9999 px passe — le bruit sous le pixel de min-h-11 est absorbé', () => {
    expect(pucesSousPlancher([puce({ height: 43.9999 })])).toEqual([]);
    expect(resumePucesSousPlancher([puce({ height: 43.9999 })])).not.toContain('classics');
  });

  test('la borne est 43,5 : 43,5 passe, 43,49 rougit', () => {
    expect(pucesSousPlancher([puce({ height: 43.5 })])).toEqual([]);
    expect(pucesSousPlancher([puce({ height: 43.49 })])).toEqual([puce({ height: 43.49 })]);
    expect(pucesSousPlancher([puce({ width: 43.5 })])).toEqual([]);
    expect(pucesSousPlancher([puce({ width: 43.49 })])).toEqual([puce({ width: 43.49 })]);
  });

  test('une puce de 35 px est sous le plancher, et le résumé la nomme avec sa hauteur et sa largeur', () => {
    const duo = puce({ id: 'duo', label: 'Duo', width: 44, height: 35 });

    expect(pucesSousPlancher([puce(), duo])).toEqual([duo]);
    const resume = resumePucesSousPlancher([puce(), duo]);
    expect(resume).toContain('duo (Duo)');
    expect(resume).toMatch(/duo \(Duo\) : 35.*×.*44.*px/);
    expect(resume).not.toContain('classics');
  });

  test('une puce haute mais étroite de 35 px est aussi sous le plancher — la largeur compte', () => {
    const etroite = puce({ id: 'duo', label: 'Duo', width: 35, height: 44 });

    expect(pucesSousPlancher([etroite])).toEqual([etroite]);
    expect(resumePucesSousPlancher([etroite])).toMatch(/duo \(Duo\) : 44.*×.*35.*px/);
  });

  test("une puce à 0 px (pas encore peinte) est nommée avec 0, distincte du seuil de 43,5", () => {
    const pasPeinte = puce({ id: 'duo', label: 'Duo', width: 0, height: 0 });

    expect(pucesSousPlancher([pasPeinte])).toEqual([pasPeinte]);
    const resume = resumePucesSousPlancher([pasPeinte]);
    expect(resume).toContain('duo (Duo)');
    expect(resume).toMatch(/duo \(Duo\) : 0.*×.*0.*px/);
  });

  test('plusieurs puces sous le plancher gardent l’ordre du relevé, sans les puces conformes', () => {
    const petite = puce({ id: 'petite', label: 'Petite', width: 44, height: 35 });
    const conforme = puce({ id: 'conforme', label: 'Conforme', width: 44, height: 44 });
    const large = puce({ id: 'large', label: 'Large', width: 30, height: 44 });

    expect(pucesSousPlancher([petite, conforme, large])).toEqual([petite, large]);
    const resume = resumePucesSousPlancher([petite, conforme, large]);
    expect(resume.indexOf('petite (Petite)')).toBeGreaterThanOrEqual(0);
    expect(resume.indexOf('large (Large)')).toBeGreaterThan(resume.indexOf('petite (Petite)'));
    expect(resume).not.toContain('conforme');
  });

  test('un plancher explicite remplace les 44, sans toucher à la tolérance', () => {
    expect(pucesSousPlancher([puce({ height: 35.6 })], 36)).toEqual([]);
    expect(pucesSousPlancher([puce({ height: 35.4 })], 36)).toEqual([puce({ height: 35.4 })]);
    expect(pucesSousPlancher([puce({ height: 44 })], 45)).toEqual([puce({ height: 44 })]);
    expect(resumePucesSousPlancher([puce({ height: 44 })], 45)).toContain('classics (Classiques)');
    expect(resumePucesSousPlancher([puce({ height: 44 })])).not.toContain('classics');
  });

  test('une rangée vide rend un résumé « rangée instable », distinct d’une puce trop petite', () => {
    expect(pucesSousPlancher([])).toEqual([]);
    expect(resumePucesSousPlancher([])).toBe('rangée instable');
    expect(resumePucesSousPlancher([])).not.toContain('trop petite');
  });

  test('une rangée où tout passe ne nomme aucune puce et ne dit pas « rangée instable »', () => {
    const resume = resumePucesSousPlancher([puce(), puce({ id: 'duo', label: 'Duo' })]);

    expect(resume).not.toContain('classics');
    expect(resume).not.toContain('duo');
    expect(resume).not.toContain('rangée instable');
  });

  test('l’aide est pure : elle ne mute pas la liste relevée', () => {
    const relevé = [puce({ height: 35 }), puce()];

    pucesSousPlancher(relevé);
    resumePucesSousPlancher(relevé);

    expect(relevé).toEqual([puce({ height: 35 }), puce()]);
  });
});
