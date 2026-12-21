import type { ReactNode } from 'react';

import { GlyphSvg, type GlyphShape } from '@/components/glyph';
import { FEED_GLYPHS } from '@/components/glyphs-feed';
import { MEDIA_TRANSPORT_GLYPHS } from '@/components/glyphs-media-transport';
import { GLYPHS } from '@/components/glyphs';
import { THREAD_MENU_GLYPHS } from '@/components/glyphs-thread-menu';
import { THREAD_STATES_GLYPHS } from '@/components/glyphs-thread-states';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import {
  resolveStoryExportRailButtons,
  storyActionRailButtons,
  type StoryActionRailButton,
  type StoryActionRailPlan,
} from '@/lib/stories/action-rail';
import { GLYPH_SIZE } from '@/components/ui-chrome';
import { impact } from '@/lib/view/haptics';
import type { StorySaveJobView } from '@/lib/stories/save-store';

import { SaveProgressRing } from './story-save-ring';
import { ViewerActionRail, type ViewerAction, type ViewerProbe } from './viewer-chrome';

/**
 * **LE RAIL D'ACTIONS DU LECTEUR DE STORIES** — miroir de
 * `StoryActionSidebarView` (`apps/ios/.../StoryViewerView+Sidebar.swift:464-836`),
 * posé sur le bord FIN de la scène, en bas.
 *
 * **LE DESSIN EST CELUI DE TOUS LES PLEIN ÉCRANS** (#8879,
 * `docs/product/visionneuse-plein-ecran.md`) : le disque de verre de 40 dans une
 * cible de 44, le compteur, l'écart de 8, la barre d'outils verticale, les
 * coupures du geste de plateau — tout cela est `ViewerActionRail`
 * (`viewer-chrome.tsx`), le MÊME rail que celui des Réels et de la visionneuse
 * de médias. Ce fichier ne garde que ce qui est PROPRE à la story : la loi
 * (quels boutons, pour qui), les tracés, les libellés, l'anneau d'export.
 *
 * **CE COMPOSANT NE DÉCIDE RIEN.** La loi vit dans `lib/stories/action-rail.ts`
 * (pure, éprouvée hors DOM) et l'ORDRE en est une donnée unique
 * (`STORY_ACTION_RAIL_ORDER`) que ce rendu PARCOURT — il n'existe nulle part
 * une seconde liste à tenir d'accord avec elle.
 *
 * **LOI 4 — UN CONTRÔLE EXISTE S'IL A UN EFFET.** Un bouton n'est rendu que si
 * la loi le dit **et** que l'hôte remet un gestionnaire (`handlers`), **et**
 * qu'un tracé existe. Les actions que la v3.1 ne sait pas encore FAIRE
 * (`repost`, `translations`) n'ont donc pas de gestionnaire, et ne sont pas là
 * (D-88) ; `views`, `share` et `save` ont rejoint le plan AUTEUR avec #7116.
 *
 * **« RÉPONDRE » N'EST PLUS UN BOUTON DU RAIL** : c'est la capsule « Répondre… »
 * de la barre basse (`ViewerBottomBar`), la même sur tous les plein écrans. Le
 * bouton reste connu de la loi — l'hôte ne lui remet simplement plus de
 * gestionnaire.
 */


type RailGlyphs = { readonly idle: GlyphShape; readonly active?: GlyphShape };

/**
 * Le glyphe de CHAQUE bouton, par sa clé — une carte, jamais une cascade de
 * ternaires au rendu. `active` n'existe que là où iOS peint un état plein
 * (le cœur, le haut-parleur).
 *
 * **UN TROISIÈME GARDE, ET IL EST STRUCTUREL.** Un bouton sans tracé ne se
 * peint pas : la carte est PARTIELLE, et ce qui n'y est pas est absent du
 * rendu exactement comme ce que la loi refuse ou ce qu'aucun gestionnaire
 * n'atteint.
 *
 * `views` (#7116) REJOINT la carte : `eye` est DÉJÀ dans le socle
 * (`glyphs.ts:39`, `extract-glyphs.mjs` le compte comme USED) — importer
 * `GLYPHS` entier coûte 0 octet de PLUS ici, ce fichier l'important déjà pour
 * `save`/`translations`. La remarque de #7112 (« son tracé vivrait dans
 * `glyphs-communities.ts`, +0,9 Ko ») décrivait un jeu D'ÉCRAN distinct —
 * périmée, mesurée le 2026-09-24 (`grep -n "  eye:" glyphs.ts`).
 */
/**
 * MESURE DU 2026-09-20 (#7121) — RETIRER LES CINQ GLYPHES QUE LE WEB NE SERT
 * PAS (`forward`, `repost`, `share`, `save`, `translations`) NE REND QUE
 * 0,05 Ko : `story_reader` passe de 9,74 à 9,69.
 *
 * La raison est STRUCTURELLE, et elle vaut pour tout candidat de cette forme :
 * ces tracés viennent de TABLES — `FEED_GLYPHS`, `GLYPHS` — importées ENTIÈRES
 * pour d'autres entrées de cette même carte (`heart`, `heartFill`,
 * `chatCircle`). Retirer une entrée ne retire pas son tracé du chunk ; seul
 * l'abandon complet d'une table y change quelque chose, et aucune n'est
 * abandonnable ici.
 *
 * Mesuré parce que la revue de #7112 les désignait comme LE poids à rendre.
 * Ils ne le sont pas. Ne pas rejouer ce nettoyage en espérant un gain.
 *
 * **`save` PORTE `GLYPHS.downloadSimple` DEPUIS LA REVUE DE #7116, MESURÉ LE
 * 2026-09-24** — miroir de `square.and.arrow.down.fill`
 * (`StoryViewerView+Sidebar.swift:788-795`), là où `archive` n'était qu'un
 * FAUX AMI sémantique (dimension 6 : « archiver » et « enregistrer sur
 * l'appareil » ne sont pas le même geste pour l'utilisateur). La même raison
 * STRUCTURELLE ci-dessus joue en sens inverse pour un AJOUT : `downloadSimple`
 * rejoint le socle (`glyphs.ts`, déjà importé ici pour `archive`/`eye`/
 * `translate`), une table PARTAGÉE dont `story_reader` ne reçoit qu'une
 * RÉFÉRENCE — `node scripts/measure-weight.mjs` rend 10,93 Ko avant et après,
 * plafond 11 Ko inchangé. Aucune arbitrage porteur n'était donc dû : la
 * revue avait mesuré un AUTRE ajout (une clé absente du socle, coûtant sa
 * table entière) et généralisé à tort à celui-ci.
 */
const GLYPH_OF: Partial<Readonly<Record<StoryActionRailButton, RailGlyphs>>> = {
  sound: { idle: MEDIA_TRANSPORT_GLYPHS.speakerSlash, active: MEDIA_TRANSPORT_GLYPHS.speakerHigh },
  react: { idle: FEED_GLYPHS.heart, active: FEED_GLYPHS.heartFill },
  reply: { idle: THREAD_STATES_GLYPHS.arrowBendUpLeft },
  bookmark: { idle: FEED_GLYPHS.bookmark, active: FEED_GLYPHS.bookmarkFill },
  forward: { idle: FEED_GLYPHS.paperPlaneTilt },
  repost: { idle: FEED_GLYPHS.arrowsClockwise },
  compose: { idle: THREAD_MENU_GLYPHS.notePencil },
  views: { idle: GLYPHS.eye },
  imager: { idle: THREAD_MENU_GLYPHS.magicWand },
  share: { idle: FEED_GLYPHS.shareNetwork },
  save: { idle: GLYPHS.downloadSimple },
  comments: { idle: FEED_GLYPHS.chatCircle },
  translations: { idle: GLYPHS.translate },
};

/**
 * UNE UNION LITTÉRALE, jamais `InterfaceCatalogKey` (le catalogue entier) —
 * `translate()` distribue ses paramètres sur CHAQUE clé du type qu'on lui
 * passe, et exigerait un troisième argument dès que le type couvre une seule
 * clé paramétrée, même si aucune de ces dix n'en porte (même piège et même
 * remède que `PostGestureMessageKey`, `lib/api/feed-gestures.ts`).
 */
type StoryActionLabelKey = Extract<
  InterfaceCatalogKey,
  | 'story.sound.off'
  | 'story.action.react'
  | 'story.action.reply'
  | 'story.action.bookmark'
  | 'story.action.forward'
  | 'story.action.repost'
  | 'media.viewer.compose'
  | 'story.action.views'
  | 'media.viewer.imager'
  | 'story.action.share'
  | 'story.action.save'
  | 'story.action.comments'
  | 'story.action.translations'
>;

const LABEL_OF: Readonly<Record<StoryActionRailButton, StoryActionLabelKey>> = {
  /* Le son garde SA clé, celle qu'il portait dans la ligne auteur : un
     libellé CONSTANT (« Muet ») avec `aria-pressed` pour l'état — un libellé
     qui change avec l'état s'annonce « Son, non enfoncé », l'inverse de ce
     qui se passe (`story-parts.tsx` § `SoundToggle`). */
  sound: 'story.sound.off',
  react: 'story.action.react',
  reply: 'story.action.reply',
  /* « Favori », jamais « Enregistrer » : sur MA story, l'export sur l'appareil
     porte déjà ce nom, et deux boutons au même nom n'en font qu'un à l'oreille. */
  bookmark: 'story.action.bookmark',
  forward: 'story.action.forward',
  repost: 'story.action.repost',
  compose: 'media.viewer.compose',
  views: 'story.action.views',
  imager: 'media.viewer.imager',
  share: 'story.action.share',
  save: 'story.action.save',
  comments: 'story.action.comments',
  translations: 'story.action.translations',
};

export type StoryActionRailHandlers = Partial<Record<StoryActionRailButton, () => void>>;

export type StoryActionRailCounts = Partial<Record<StoryActionRailButton, number | null | undefined>>;

export type StoryActionRailProps = {
  readonly plan: StoryActionRailPlan;
  readonly language: InterfaceLanguage;
  readonly handlers: StoryActionRailHandlers;
  /** Les compteurs VIVANTS — ils changent en cours de lecture, et c'est voulu :
   * seule l'APPARTENANCE est figée (`freezeStoryActionRail`). Un compteur nul
   * ou absent laisse le bouton sans chiffre, comme iOS. */
  readonly counts?: StoryActionRailCounts;
  /** Les boutons BASCULE et leur état — `aria-pressed` le porte, jamais le
   * libellé. `sound` est le seul aujourd'hui ; `react` le rejoint dès que le
   * lecteur sait qu'il a déjà réagi. */
  readonly pressed?: Partial<Record<StoryActionRailButton, boolean>>;
  /** Masqué avec le reste du chrome pendant une pause par appui long
   * (`chromeHidden`), ou recouvert par la feuille de commentaires — la même
   * opacité que l'en-tête, jamais un démontage : le rail reparaîtrait alors au
   * relâchement en refaisant sa mise en page. Il devient alors INERTE (voir le
   * rendu), parce qu'un rail qu'on ne voit plus ne doit pas rester une
   * commande. */
  readonly hidden?: boolean;
  /**
   * **L'EXPORT EN COURS** (#7116) — `null`/absent ⇒ le bouton « Enregistrer »
   * plein rend. Un job ⇒ `save` bascule vers l'anneau
   * (`StoryExportRailButtons.resolve`, `lib/stories/action-rail.ts`),
   * « Partager » restant un bouton au premier plan tout du long.
   *
   * C'est l'instantané du store (`lib/stories/save-store.ts`), SEULE source
   * de l'anneau : `progress` est la progression BRUTE du téléchargement
   * (0..1) — `null` quand le flux n'annonce pas sa longueur. Le CHIFFRE et
   * l'ARC en dérivent tous deux par `lib/stories/save-progress.ts`, jamais
   * recalculés ici.
   */
  readonly saving?: StorySaveJobView | null;
  /** Le tap sur l'anneau ANNULABLE — absent, l'anneau ne se pose pas dans un
   * bouton (loi 4 : jamais de contrôle inerte). */
  readonly onCancelSave?: (() => void) | undefined;
  /**
   * **LE BADGE DE CHAQUE BOUTON** (#7114) — `null`/absent ⇒ aucune capsule.
   * Miroir du badge de code-langue d'iOS (`displayedLanguageCode`,
   * `StoryViewerView+Sidebar.swift:848-861`) : `aria-hidden`, il ne PORTE
   * aucune information que le nom accessible du bouton n'a déjà — la vérité
   * SERVIE reste celle de `PrismPastille` (D-99) et de `lang=`.
   */
  readonly badges?: Partial<Record<StoryActionRailButton, string | null>>;
  /**
   * **LA SURFACE ANCRÉE À UN BOUTON** (#7114) — la barre rapide des langues,
   * ancrée au bouton « Traductions » comme le strip de réactions à SON bouton
   * (`Sidebar.swift:862-903`, « À GAUCHE du bouton, EXACTEMENT comme le strip
   * de réactions »). Un bouton ABSENT du rail n'ancre jamais rien : l'enveloppe
   * ne se pose qu'autour d'un bouton RENDU.
   */
  readonly anchored?: { readonly action: StoryActionRailButton; readonly node: ReactNode };
  /**
   * **LES GESTES DÉJÀ FAITS** (directive porteur 2026-10-01) — chaque bouton
   * vrai porte l'ANNEAU du cœur : commenté, envoyé, republié. Le cœur le prend
   * de lui-même quand `pressed.react` est vrai. Lu par l'hôte dans
   * `storyRailParticipated` (`lib/view/publication-participation.ts`).
   */
  readonly participated?: Partial<Record<StoryActionRailButton, boolean>>;
  /** La couleur de l'anneau — celle de l'avatar de l'auteur (`STORY_PARTICIPATION_ACCENT` par défaut). */
  readonly accent?: string;
};

/**
 * **LE HALO D'UNE ACTION ALLUMÉE** (directive porteur 2026-10-01) — les deux
 * effets que le rail de la story avait avant le chrome commun : le son OUVERT
 * rayonne d'indigo (`activeGlow: indigo400`), le cœur POSÉ du rouge qu'il porte
 * déjà (`--ios-error`). Les autres boutons n'ont pas d'état « allumé » : leur
 * effet est l'ANNEAU, quand le geste a été fait.
 */
const glowOf = (action: StoryActionRailButton, showsActive: boolean): string | undefined => {
  if (!showsActive) return undefined;
  if (action === 'sound') return 'var(--ios-indigo-400)';
  return action === 'react' ? 'var(--ios-error)' : undefined;
};

/** L'anneau par défaut : la couleur de l'avatar quand l'hôte n'en remet pas d'autre (`ViewerIdentity`). */
export const STORY_PARTICIPATION_ACCENT = 'var(--color-ios-brand)';

const probeOf = (action: StoryActionRailButton): ViewerProbe =>
  /* LA PRISE HISTORIQUE DU SON SURVIT À SON DÉMÉNAGEMENT (#4508) : le bouton a
     quitté la ligne auteur pour la tête du rail, et c'est la MÊME commande —
     `check-story-scene.mjs` la tape par `[data-story-sound-toggle]`. */
  action === 'sound' ? { 'data-story-action': action, 'data-story-sound-toggle': '' } : { 'data-story-action': action };

export function StoryActionRail({
  plan,
  language,
  handlers,
  counts,
  pressed,
  hidden,
  saving,
  onCancelSave,
  badges,
  anchored,
  participated,
  accent = STORY_PARTICIPATION_ACCENT,
}: StoryActionRailProps) {
  /* La loi d'abord, le gestionnaire ensuite — dans CET ordre, pour qu'un
     bouton sans gestionnaire ne soit pas seulement invisible mais ABSENT du
     DOM : un `disabled` annoncerait une action que le produit ne rend pas. */
  const boutons = storyActionRailButtons(plan).filter((action) => handlers[action] !== undefined && GLYPH_OF[action] !== undefined);
  if (boutons.length === 0) return null;

  const actions: readonly ViewerAction[] = boutons.map((action) => {
    /* Non-null : `boutons` ne garde que les actions dont le tracé existe. */
    const glyphs = GLYPH_OF[action] as RailGlyphs;
    const isPressed = pressed?.[action];
    /* `sound` est le seul bouton dont l'état ALLUMÉ est « pas enfoncé » :
       `aria-pressed` y dit « muet », donc le glyphe PLEIN (haut-parleur
       ouvert) correspond à `false`. Les autres suivent la règle usuelle. */
    const showsActive = action === 'sound' ? isPressed !== true : isPressed === true;
    const glyph = showsActive && glyphs.active !== undefined ? glyphs.active : glyphs.idle;
    /* **`save` A UNE SECONDE FORME** — l'anneau, quand un export est EN COURS
       pour cette story. `share` reste ici un bouton ORDINAIRE, `save` seul bascule. */
    const ring =
      action === 'save' && saving !== null && saving !== undefined
        ? resolveStoryExportRailButtons({ showsExport: plan.showsExport, saveProgress: saving.progress ?? 0 }).showsSaveProgressRing
        : false;
    return {
      action,
      label: translate(language, LABEL_OF[action]),
      glyph: <GlyphSvg glyph={glyph} size={GLYPH_SIZE.lg} />,
      onPress: () => {
        impact('light');
        handlers[action]?.();
      },
      pressed: isPressed,
      count: counts?.[action],
      badge: badges?.[action],
      /* Le cœur POSÉ prend le rouge du SDK HORS SCHÉMA (`--ios-error`), comme celui des Réels : même geste, même teinte — `--color-error` tombe à #c81e1e en clair, sous 3:1 sur le verre sombre. */
      ink: action === 'react' && isPressed === true ? 'var(--ios-error)' : undefined,
      glow: glowOf(action, showsActive),
      contour: participated?.[action] === true || ((action === 'react' || action === 'bookmark') && isPressed === true) ? accent : undefined,
      probe: probeOf(action),
      override:
        ring && saving !== null && saving !== undefined ? <SaveProgressRing job={saving} onCancel={onCancelSave} language={language} /> : undefined,
    };
  });

  return (
    <ViewerActionRail
      probe={{ 'data-story-action-rail': '' }}
      label={translate(language, 'story.action.rail')}
      actions={actions}
      hidden={hidden === true}
      {...(anchored === undefined ? {} : { anchored: { action: anchored.action, node: anchored.node } })}
    />
  );
}
