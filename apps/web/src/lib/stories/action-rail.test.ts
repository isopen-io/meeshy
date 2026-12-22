import { describe, expect, test } from 'bun:test';

import {
  STORY_ACTION_RAIL_ORDER,
  freezeStoryActionRail,
  reconcileStoryActionRailComments,
  resolveStoryActionRailPlan,
  resolveStoryExportRailButtons,
  storyActionRailButtons,
  type StoryActionRailInputs,
} from './action-rail';

/** Le lecteur d'une story d'AUTRUI, tout allumé — chaque cas ne change qu'UNE
 * entrée, pour que le verdict nomme la porte qu'il éprouve. */
const autrui = (patch: Partial<StoryActionRailInputs> = {}): StoryActionRailInputs => ({
  storyId: 'st-1',
  isOwnStory: false,
  canReply: true,
  hasAudibleSound: true,
  commentCount: 3,
  hasTranslatableContent: true,
  ...patch,
});

describe('resolveStoryActionRailPlan — StoryActionRailPlan.resolve (StoryViewerView+Sidebar.swift:45-73)', () => {
  test('porte 1 — la story d’AUTRUI porte réagir, répondre, republier ; jamais vues', () => {
    const plan = resolveStoryActionRailPlan(autrui());
    expect(plan.showsReact).toBe(true);
    expect(plan.showsReply).toBe(true);
    expect(plan.showsRepost).toBe(true);
    expect(plan.showsViews).toBe(false);
  });

  test('porte 2 — MA story inverse exactement ces quatre-là : vues apparaît, les trois autres tombent', () => {
    const plan = resolveStoryActionRailPlan(autrui({ isOwnStory: true }));
    expect(plan.showsReact).toBe(false);
    expect(plan.showsReply).toBe(false);
    expect(plan.showsRepost).toBe(false);
    expect(plan.showsViews).toBe(true);
  });

  test('le plan suit celui d’iOS : ni « Composer » ni « Enregistrer » au rail, ils vivent au menu « … » (#25787, #25565)', () => {
    for (const plan of [resolveStoryActionRailPlan(autrui()), resolveStoryActionRailPlan(autrui({ isOwnStory: true }))]) {
      expect(Object.keys(plan)).not.toContain('showsCompose');
      expect(Object.keys(plan)).not.toContain('showsExport');
    }
    expect(STORY_ACTION_RAIL_ORDER as readonly string[]).not.toContain('compose');
    expect(STORY_ACTION_RAIL_ORDER as readonly string[]).not.toContain('share');
  });

  test('porte 3 — « répondre » exige les DEUX : une story d’autrui ET un chemin de réponse', () => {
    expect(resolveStoryActionRailPlan(autrui({ canReply: false })).showsReply).toBe(false);
    /* Le témoin de la CONJONCTION : sur MA story, `canReply` vrai ne suffit
       jamais — sans ce cas, un `showsReply: canReply` seul passerait la porte 3. */
    expect(resolveStoryActionRailPlan(autrui({ isOwnStory: true, canReply: true })).showsReply).toBe(false);
  });

  test('porte 4 — le bouton « commentaires » n’existe qu’au-dessus de ZÉRO', () => {
    expect(resolveStoryActionRailPlan(autrui({ commentCount: 0 })).showsComments).toBe(false);
    expect(resolveStoryActionRailPlan(autrui({ commentCount: 1 })).showsComments).toBe(true);
  });

  test('porte 5 — le son suit une piste AUDIBLE, les traductions un contenu traduisible, chacun le sien', () => {
    const muette = resolveStoryActionRailPlan(autrui({ hasAudibleSound: false }));
    expect(muette.showsSound).toBe(false);
    expect(muette.showsTranslations).toBe(true);

    const intraduisible = resolveStoryActionRailPlan(autrui({ hasTranslatableContent: false }));
    expect(intraduisible.showsTranslations).toBe(false);
    expect(intraduisible.showsSound).toBe(true);
  });

  test('« Envoyer » n’a aucune porte — il est du rail de TOUT LE MONDE, auteur compris', () => {
    expect(resolveStoryActionRailPlan(autrui()).showsForward).toBe(true);
    expect(resolveStoryActionRailPlan(autrui({ isOwnStory: true })).showsForward).toBe(true);
  });

  test('l’AUTEUR voit « Traductions » — aucune gate sur l’auteur (Sidebar.swift:70-74, #7114)', () => {
    expect(resolveStoryActionRailPlan(autrui({ isOwnStory: true, hasTranslatableContent: true })).showsTranslations).toBe(
      true,
    );
  });
});

describe('freezeStoryActionRail — le plan est CALCULÉ À L’ENTRÉE puis FIGÉ (directive 2026-07-10)', () => {
  test('FIXATION — un compteur qui change en cours de lecture ne change pas le plan, ni son IDENTITÉ', () => {
    const entree = freezeStoryActionRail(null, autrui({ commentCount: 3 }));
    /* Le compteur passe de 3 à 47 pendant la lecture (activité temps réel) :
       la VALEUR affichée vit, l'APPARTENANCE au rail ne bouge pas. Et le même
       objet revient — un rail qui se recompose à chaque message reçu est le
       clignotement que la directive interdit (Zero Unnecessary Re-render). */
    const pendant = freezeStoryActionRail(entree, autrui({ commentCount: 47 }));
    expect(pendant).toBe(entree);
  });

  test('FIXATION — un compteur qui tombe à ZÉRO ne RETIRE pas davantage le bouton', () => {
    const entree = freezeStoryActionRail(null, autrui({ commentCount: 3 }));
    const pendant = freezeStoryActionRail(entree, autrui({ commentCount: 0 }));
    expect(pendant.plan.showsComments).toBe(true);
  });

  test('la story SUIVANTE re-résout tout — le gel vaut pour une diapositive, jamais pour la lecture', () => {
    const entree = freezeStoryActionRail(null, autrui({ commentCount: 3 }));
    const suivante = freezeStoryActionRail(entree, autrui({ storyId: 'st-2', commentCount: 0 }));
    expect(suivante.storyId).toBe('st-2');
    expect(suivante.plan.showsComments).toBe(false);
  });

  test('le SON est la seule remontée à sens unique : il peut apparaître, jamais disparaître', () => {
    /* La piste audio d’une vidéo s’établit par un sondage ASYNCHRONE qui
       conclut souvent après le gel (`adaptiveOnChange(of: storyHasAudibleSound)`,
       `:604-608`) — sans cette remontée, une story sonore reste sans bouton
       pendant toute sa lecture. */
    const muette = freezeStoryActionRail(null, autrui({ hasAudibleSound: false }));
    expect(muette.plan.showsSound).toBe(false);
    const sonore = freezeStoryActionRail(muette, autrui({ hasAudibleSound: true }));
    expect(sonore.plan.showsSound).toBe(true);
    /* … et le retour en arrière n’existe pas : un sondage qui se contredit ne
       fait pas disparaître un bouton sous le doigt. */
    expect(freezeStoryActionRail(sonore, autrui({ hasAudibleSound: false }))).toBe(sonore);
  });

  test('la remontée du son ne ressuscite RIEN d’autre — les autres portes restent celles de l’entrée', () => {
    const entree = freezeStoryActionRail(null, autrui({ hasAudibleSound: false, commentCount: 0 }));
    const apres = freezeStoryActionRail(entree, autrui({ hasAudibleSound: true, commentCount: 12 }));
    expect(apres.plan.showsSound).toBe(true);
    expect(apres.plan.showsComments).toBe(false);
  });

  test('« hasTranslatableContent » NE FRANCHIT PAS le gel — figée `false` à l’entrée, une remontée `true` sur la MÊME story ne change rien (#7114)', () => {
    /* La disponibilité vient du corpus déjà en main (§ loi du module) : elle
       ne peut pas arriver en second temps, contrairement au son (sondage
       asynchrone) et aux commentaires (réconciliation d'ouverture). */
    const entree = freezeStoryActionRail(null, autrui({ hasTranslatableContent: false }));
    const pendant = freezeStoryActionRail(entree, autrui({ hasTranslatableContent: true }));
    expect(pendant).toBe(entree);
    expect(pendant.plan.showsTranslations).toBe(false);
  });
});

describe('reconcileStoryActionRailComments — la SECONDE remontée à sens unique (:625-645)', () => {
  test('un compteur RÉCONCILIÉ à l’ouverture peut faire apparaître le bouton', () => {
    /* Le corpus du plateau est périmé jusqu’à 72 h : une story qui a bien un
       fil de commentaires entrait à `commentCount: 0`. La réconciliation
       d’OUVERTURE — et elle seule — corrige le gel. */
    const entree = freezeStoryActionRail(null, autrui({ commentCount: 0 }));
    const reconcilie = reconcileStoryActionRailComments(entree, { storyId: 'st-1', commentCount: 5 });
    expect(reconcilie.plan.showsComments).toBe(true);
  });

  test('une réconciliation à ZÉRO, ou sur une AUTRE story, ne touche à rien', () => {
    const entree = freezeStoryActionRail(null, autrui({ commentCount: 0 }));
    expect(reconcileStoryActionRailComments(entree, { storyId: 'st-1', commentCount: 0 })).toBe(entree);
    expect(reconcileStoryActionRailComments(entree, { storyId: 'st-2', commentCount: 9 })).toBe(entree);
  });

  test('une réconciliation sur un bouton DÉJÀ présent rend le même objet', () => {
    const entree = freezeStoryActionRail(null, autrui({ commentCount: 3 }));
    expect(reconcileStoryActionRailComments(entree, { storyId: 'st-1', commentCount: 9 })).toBe(entree);
  });
});

describe('resolveStoryExportRailButtons — le rail ne garde que l’ANNEAU d’un export (StoryExportRailButtons.resolve, #25565)', () => {
  test('aucun export en cours ⇒ rien au rail', () => {
    expect(resolveStoryExportRailButtons({ saveProgress: null })).toEqual({ showsSaveProgressRing: false });
  });

  test('un export en cours ⇒ l’anneau, sur TOUTE story : le menu « … » enregistre pour tout lecteur (#13871)', () => {
    expect(resolveStoryExportRailButtons({ saveProgress: 0.4 })).toEqual({ showsSaveProgressRing: true });
    expect(resolveStoryExportRailButtons({ saveProgress: 0 })).toEqual({ showsSaveProgressRing: true });
  });

  test('l’anneau se pose à la place qu’occupait « Enregistrer », après Imager et avant Commentaires', () => {
    const plan = resolveStoryActionRailPlan(autrui());
    expect(storyActionRailButtons(plan)).not.toContain('save');
    const pendant = storyActionRailButtons(plan, { exporting: true });
    expect(pendant.indexOf('save')).toBe(pendant.indexOf('imager') + 1);
    expect(pendant.indexOf('comments')).toBe(pendant.indexOf('save') + 1);
  });
});

describe('storyActionRailButtons — l’ORDRE se lit dans la loi, il ne se recompte pas à côté', () => {
  test('le SON est en tête : il dit ce qui SE PASSE, les autres ce qu’on peut FAIRE (#4508)', () => {
    expect(STORY_ACTION_RAIL_ORDER[0]).toBe('sound');
  });

  test('la story d’autrui rend son rail dans l’ordre d’iOS, sans vues ni export ; la baguette « Imager » à la fente de « Composer » (#16333)', () => {
    expect(storyActionRailButtons(resolveStoryActionRailPlan(autrui()))).toEqual([
      'sound',
      'react',
      'reply',
      'bookmark',
      'forward',
      'repost',
      'imager',
      'comments',
      'translations',
    ]);
  });

  test('le MARQUE-PAGE est offert à tout lecteur, l’auteur compris, à la place d’iOS : après Répondre, avant Envoyer (#22636)', () => {
    expect(resolveStoryActionRailPlan(autrui()).showsBookmark).toBe(true);
    expect(resolveStoryActionRailPlan(autrui({ isOwnStory: true })).showsBookmark).toBe(true);
    const ordre = [...STORY_ACTION_RAIL_ORDER];
    expect(ordre.indexOf('bookmark')).toBe(ordre.indexOf('reply') + 1);
    expect(ordre.indexOf('forward')).toBe(ordre.indexOf('bookmark') + 1);
  });

  test('MA story rend le plan RÉDUIT : vues prend la place de réagir/répondre/republier, aucun bouton d’export', () => {
    expect(storyActionRailButtons(resolveStoryActionRailPlan(autrui({ isOwnStory: true })))).toEqual([
      'sound',
      'bookmark',
      'forward',
      'views',
      'imager',
      'comments',
      'translations',
    ]);
  });

  test('« vues » n’apparaît JAMAIS à côté de « republier » — iOS les pose dans la MÊME fente', () => {
    const boutons = storyActionRailButtons(resolveStoryActionRailPlan(autrui()));
    expect(boutons).toContain('repost');
    expect(boutons).not.toContain('views');
  });

  test('un rail sans rien d’optionnel garde « Envoyer » — jamais un rail vide', () => {
    expect(
      storyActionRailButtons(
        resolveStoryActionRailPlan(
          autrui({ isOwnStory: false, canReply: false, hasAudibleSound: false, commentCount: 0, hasTranslatableContent: false }),
        ),
      ),
    ).toEqual(['react', 'bookmark', 'forward', 'repost', 'imager']);
  });
});
