/**
 * LES COTES DE LA RANGÉE PLATE — DÉRIVÉES de
 * `apps/ios/Meeshy/Features/Focal/Core/FocalMetrics.swift`, gardées par
 * `scripts/check-curve.mjs` (même dispositif, même raison, que
 * `src/lib/lens/law.ts` pour `LentilleMetrics.swift` : une comparaison
 * texte-à-texte sur des LITTÉRAUX, jamais une importation de tout le SDK
 * SwiftUI dans une application de 25 Ko).
 *
 * Ce ne sont QUE des géométries (px) — aucune couleur : la charte D-4 vaut
 * pour la palette, dérivée via `packages/design-tokens`. Les tailles de
 * TEXTE (`--text-title` = 13, `--text-bubble` = 15) sont, elles, DÉJÀ des
 * jetons dérivés (`src/styles/ios.css` ← `MeeshyFont.subheadSize`/`.bodySize`
 * via `packages/design-tokens/ios.css`) — ce fichier ne les redéclare pas.
 */
import type { CSSProperties } from 'react';

import type { RowDensity, RowRhythm } from '@meeshy/shared/utils/row-rhythm';

/** `FocalMetrics.Row.paddingVertical` / `.paddingHorizontal` — `2/16` (2 depuis le resserrement du fil, 053cccb6eb). */
export const ROW_PADDING_VERTICAL = 2;
export const ROW_PADDING_HORIZONTAL = 16;

/** `FocalMetrics.Row.groupTopPadding` — respiration entre deux groupes d'expéditeur (4 depuis le resserrement du fil, #24725). */
export const GROUP_TOP_PADDING = 4;

/**
 * LE RYTHME VERTICAL DE LA RANGÉE PLATE (#25144, décision porteur du
 * 2026-12-20 : « Script = lecture dense, Focal = lecture aérée »).
 *
 * Les deux cotes ci-dessus, avec `FLAG_LINE_TUCK`, sont celles de SCRIPT : le
 * fil resserré du 2026-12-19 (#24725, #24827), inchangé, que `check-curve.mjs`
 * compare à `FocalMetrics.Row`. Les trois cotes `_AIRED` sont celles de FOCAL —
 * l'air d'avant le resserrement, tête de suite plus marquée — comparées à
 * `FocalMetrics.AiredRow`. Littéraux et non lecture de la loi, comme toute cote
 * de ce fichier : `check-curve.mjs` lit une VALEUR ; l'accord avec la loi
 * partagée (`packages/shared/utils/row-rhythm.ts`) et ses vecteurs est tenu par
 * `metrics.test.ts`.
 */
/** Ce que la ligne de drapeaux rend à la rangée en Script — la cible de la ligne est plus grande que son dessin. */
export const FLAG_LINE_TUCK = 2;
/** `FocalMetrics.AiredRow.paddingVertical` — la marge haute ET basse d'une rangée en Focal. */
export const ROW_PADDING_VERTICAL_AIRED = 3;
/** `FocalMetrics.AiredRow.groupTopPadding` — la respiration ajoutée en tête de suite en Focal. */
export const GROUP_TOP_PADDING_AIRED = 8;
/** `FocalMetrics.AiredRow.flagLineTuck` — ce que la ligne de drapeaux rend à la rangée en Focal. */
export const FLAG_LINE_TUCK_AIRED = 3;

const ROW_RHYTHMS: Readonly<Record<RowDensity, RowRhythm>> = {
  script: { paddingVertical: ROW_PADDING_VERTICAL, groupTopPadding: GROUP_TOP_PADDING, flagLineTuck: FLAG_LINE_TUCK },
  focal: { paddingVertical: ROW_PADDING_VERTICAL_AIRED, groupTopPadding: GROUP_TOP_PADDING_AIRED, flagLineTuck: FLAG_LINE_TUCK_AIRED },
};

/**
 * `rowRhythmOf` — LA colonne web de la loi `rowRhythm` (iOS : `FocalMetrics`,
 * Android : `FocalRowRhythm`). Le mode de lecture d'une rangée plate (`script`
 * ou `focal`) EST sa densité : l'hôte la calcule, la rangée la LIT ici — plus
 * aucune cote verticale d'une rangée n'est lue ailleurs.
 */
export const rowRhythmOf = (density: RowDensity): RowRhythm => ROW_RHYTHMS[density];

/**
 * LA MARGE VERTICALE D'UNE RANGÉE, en px. `paddingVertical` joue deux fois entre
 * deux rangées d'une suite (le bas de l'une, le haut de l'autre : 4 en Script, 6
 * en Focal) ; `groupTopPadding` S'AJOUTE à la marge haute d'une tête de suite
 * (8 en Script, 14 en Focal entre deux suites) — comme `FocalRow.swift` et
 * `FocalFlatRow.kt`, jamais à sa place.
 */
export function rowBlockPaddingOf(
  density: RowDensity,
  head: boolean,
): { readonly paddingBlockStart: number; readonly paddingBlockEnd: number } {
  const { paddingVertical, groupTopPadding } = rowRhythmOf(density);
  return { paddingBlockStart: paddingVertical + (head ? groupTopPadding : 0), paddingBlockEnd: paddingVertical };
}

/**
 * L'AIR AU-DESSUS DE LA LIGNE DE DRAPEAUX, en px : l'écart entre deux blocs de
 * la rangée (`paddingVertical`) plus ce que la ligne rend à la rangée
 * (`flagLineTuck`) — son dessin est plus petit que sa cible tactile, qui
 * déborde de part et d'autre. 4 en Script, comme la ligne l'a toujours porté.
 */
export const flagLineBlockStartOf = (density: RowDensity): number => {
  const { paddingVertical, flagLineTuck } = rowRhythmOf(density);
  return paddingVertical + flagLineTuck;
};

/**
 * LE FILET DE MES MESSAGES (#25144, décision porteur du 2026-12-20) — une barre
 * verticale à l'attaque de la rangée plate, dans l'accent de la conversation, qui
 * dit « c'est moi » là où il n'y a ni bulle ni alignement à droite.
 *
 * `OWN_ROW_RAIL_WIDTH` est `FocalMetrics.OwnMarker.width`, gardée par
 * `check-curve.mjs`. Le filet est CARRÉ : des bouts arrondis pinceraient la barre
 * à la jonction de deux rangées, là où elle doit se lire d'un seul tenant.
 *
 * `OWN_ROW_RAIL_SEAM` n'a pas de miroir : c'est une affaire de navigateur. Les
 * rangées du fil sont posées par une translation à la hauteur MESURÉE de la
 * précédente (arrondie), donc deux rangées qui se touchent peuvent laisser entre
 * elles une fraction de pixel que l'œil lit comme une fine rayure plus claire. Une
 * rangée de la suite qui n'est pas la dernière déborde d'un pixel sur la
 * suivante, dont le filet est de la même teinte au même endroit : rien ne se voit.
 */
export const OWN_ROW_RAIL_WIDTH = 2.5;
export const OWN_ROW_RAIL_SEAM = 1;

/**
 * OÙ LE FILET COMMENCE ET FINIT dans sa rangée, en px. Il couvre la rangée ET ses
 * marges verticales — il se prolonge d'une rangée de la suite à la suivante — mais
 * pas la respiration de TÊTE de suite (`groupTopPadding`), posée avant lui :
 * c'est elle qui le coupe entre deux suites, exactement comme `FocalRow.swift`.
 */
export function ownRowRailInsetsOf(
  density: RowDensity,
  { head, tail }: { readonly head: boolean; readonly tail: boolean },
): { readonly insetBlockStart: number; readonly insetBlockEnd: number } {
  return {
    insetBlockStart: head ? rowRhythmOf(density).groupTopPadding : 0,
    insetBlockEnd: tail ? 0 : -OWN_ROW_RAIL_SEAM,
  };
}

/** `FocalMetrics.Avatar.size` — la pastille RENDUE (22), distincte du cadre réservé (34). */
export const AVATAR_SIZE = 22;

/**
 * `FocalMetrics.Focus.textIndent` = `Focus.avatarSize`(34) + 7 = 41 —
 * « le retrait de l'élue est retenu pour TOUTES les rangées » (`FocalRow.swift:33-40`) :
 * un retrait qui varie ferait sauter la liste au changement de statut de
 * groupe. CONSTANT, jamais recalculé par rangée.
 */
export const AVATAR_FRAME = 34;
/** Littéral (et non `AVATAR_FRAME + 7`) : `scripts/check-curve.mjs` lit une VALEUR, pas une formule. */
export const TEXT_INDENT = 41;

/**
 * LE BORD GAUCHE DE LA PASTILLE dans sa colonne de `TEXT_INDENT` (elle y est
 * centrée) : c'est là que part la bande de tête (épinglé, transféré, chrome de
 * protection), au-dessus de l'avatar. DÉRIVÉE des deux cotes que
 * `check-curve.mjs` garde.
 *
 * L'ORIGINE DU CONTENU (#7995, directive porteur du 2026-09-26) — en Script et
 * en Focal, l'avatar occupe SEUL sa marge gauche ; « auteur · heure », le
 * contenu propre (texte, médias, réactions, méta, pastilles) ET toutes les
 * citations partent de la MÊME origine : la colonne du nom (`TEXT_INDENT`).
 * Aucune cote ne les en déplace : une citation se distingue par sa barre et
 * son fond teinté, jamais par un retrait. Cette règle supplante celle du
 * 2026-09-25 (#7929 : « contenu sous l'avatar, seules les citations
 * décalées »), dont `CONTENT_PULL` et `QUOTE_INDENT` ont quitté ce fichier.
 */
export const AVATAR_INSET = (TEXT_INDENT - AVATAR_SIZE) / 2;

/**
 * LA LARGEUR D'UNE CITATION VISUELLE (#7929, complément porteur du
 * 2026-09-25) — `BubbleStoryCitationCard.cardWidth` (iOS, 132) : la carte de
 * story, dans les proportions de la liste « Mes stories », jamais compactée ;
 * et la miniature d'une réponse à une image ou une vidéo UNIQUE, aussi large
 * qu'elle. UNE constante pour les deux : la carte et la miniature ne peuvent
 * pas diverger.
 */
export const QUOTED_CARD_WIDTH = 132;

/** `FocalMetrics.Quote.railWidth` — le filet de citation. */
export const QUOTE_RAIL_WIDTH = 2.5;

/** `FocalMetrics.MetaText.lightOpacity` / `.darkOpacity` — méta discrète (heure, « modifié »). */
export const META_TEXT_OPACITY = 0.55;

/**
 * L'OPACITÉ DE LA TRANSCRIPTION D'UN VOCAL (revue #5805) — PAS
 * `META_TEXT_OPACITY`.
 *
 * La transcription est du CONTENU (c'est le texte que le Prisme sert), pas
 * de la méta : lui appliquer l'opacité de l'heure la rendait illisible.
 * Mesuré au navigateur sur `/c/c-medias`, encre `--color-ios-ink` sur le fond
 * de la rangée plate : **3,74:1 en schéma clair** à 0,55 — sous le 4,5:1 de
 * l'AA pour du 13 px. À 0,7 : **6,03:1 en clair, 8,79:1 en sombre**.
 *
 * DÉRIVÉE, pas choisie : c'est l'opacité que `inlineSegmentColor(isPast:)`
 * donne au segment DÉJÀ LU (`AudioPlayerView+Transcription.swift`,
 * `white.opacity(0.7)`). iOS peut descendre à 0,25/0,35 sur les segments
 * NON LUS parce que son karaoké rallume le segment actif en pleine couleur ;
 * la v3.1 rend UN paragraphe, sans karaoké (hors tranche) — il doit donc être
 * lisible AU REPOS, et c'est la teinte « lu » qui décrit cet état-là.
 * Le gate `check-thread-states.mjs` (§ 8, médias) MESURE le rapport dans les
 * deux schémas : ce n'est pas une intention.
 */
export const TRANSCRIPT_TEXT_OPACITY = 0.7;

/**
 * `gridMaxWidth` — LA GRILLE DE VISUELS D'UN MESSAGE (#5805). Cote DÉRIVÉE,
 * mais PAS un littéral de `FocalMetrics.swift` (Q5, § 9 de la spécification
 * #5805) : elle vit dans `FocalAttachmentBlock.swift:46`
 * (`FocalMediaGridLayout.gridMaxWidth`) et `BubbleStandardLayout.swift:177`
 * (`gridMaxWidth`), les DEUX à `300`. Elle n'entre donc PAS dans
 * `FOCAL_MAPPINGS` de `scripts/check-curve.mjs` (qui ne lit que
 * `FocalMetrics.swift`) — une partie dédiée lisant `FocalAttachmentBlock.swift`
 * est laissée au lot « grille 2/3/4+ » (issue compagnon), qui y trouvera
 * quatre cotes à garder plutôt qu'une seule.
 */
export const MEDIA_GRID_MAX_WIDTH = 300;

/**
 * LES COTES DE LA SCÈNE DU FIL (#5648) — l'ÉLECTION d'une rangée au
 * défilement soutenu, DÉRIVÉES de deux sources Swift distinctes et gardées
 * par `scripts/check-curve.mjs` (PARTIE 2 pour `FocalMetrics.swift`, PARTIE 4
 * pour `FocalScrollPerspective.swift`) — même dispositif que les cotes
 * ci-dessus.
 */

/**
 * `FocalScrollPerspective.focusCardCornerRadius` / `.focusCardHorizontalInset`
 * — le rayon et le débord horizontal de la carte teintée qui encadre la
 * rangée élue. L'inset VERTICAL de la carte est `ROW_PADDING_VERTICAL`
 * (`focusCardInnerMargin = Row.paddingVertical`, :188) : pas de constante
 * séparée, la même cote sert les deux.
 */
export const FOCUS_CARD_RADIUS = 18;
export const FOCUS_CARD_HORIZONTAL_INSET = 6;

/**
 * `FocalMetrics.FocusCard.marginVertical` / `Focus.loupeGain` (#6586/#6588) —
 * la LOUPE du message élu : lui seul grandit de ce gain, ses voisins restent
 * à plat (directive 2026-08-24). Littéraux gardés par `check-curve.mjs`
 * contre `FocalMetrics.swift`, et égaux à la loi partagée
 * (`FOCAL_METRICS.loupeGain`, `metrics.test.ts`).
 *
 * #8506 (directive porteur 2026-09-28, « agrandis tout le contenu intérieur
 * par ×1,2 encore ») : 0,05 → 0,26 (1,05 × 1,2 ≈ 1,26). Le cadre de l'élu
 * grandit avec son contenu (`focus-frame.ts`) ; la marge verticale écrêtait
 * le verre fixe du message long déplié, retiré par #16464.
 */
export const FOCUS_CARD_MARGIN_VERTICAL = 8;
export const FOCUS_LOUPE_GAIN = 0.26;

/**
 * LE CADRE DE L'ÉLU (#8506) — « place les contrôleurs et détails à
 * l'intérieur du cadre, en laissant de l'espace sur les bords ». Identité,
 * bande basse et tampon vivent DANS le verre, à `FOCUS_CARD_INNER_MARGIN` de
 * ses quatre bords — une marge NON grossie depuis #8536 : seul le contenu
 * grandit, le cadre et ce qu'il porte gardent leurs cotes.
 * `FOCUS_IDENTITY_GAP` sépare la pastille d'identité d'une SUITE de groupe
 * (qui n'a pas de ligne d'identité réservée) de sa première ligne ;
 * `FOCUS_NEIGHBOUR_CLEARANCE` est l'air laissé entre le cadre grossi et les
 * voisines qui s'écartent. Cotes du web : iOS pose les siennes dans le même
 * lot (#8506), aucune garde ne les compare encore.
 */
export const FOCUS_CARD_INNER_MARGIN = 10;
export const FOCUS_IDENTITY_GAP = 4;
export const FOCUS_NEIGHBOUR_CLEARANCE = 4;

/**
 * L'AIR DU CONTENU GROSSI (#8536, directive porteur 2026-09-28 : « le bloc
 * de verre doit avoir de la marge haut et bas pour que le contenu soit
 * aéré ! ») — posé AU-DESSUS et AU-DESSOUS du seul contenu que la loupe
 * grossit : il le décolle de l'identité et de la bande basse, qui restent à
 * l'échelle 1. Cote du web ; la jumelle iOS suit dans son propre lot.
 */
export const FOCUS_CONTENT_AIR = 8;

/*
 * `FOCUS_CARD_FILL_DARK` / `_LIGHT` (la teinte d'accent de la carte) ont
 * quitté ce fichier avec #8147 : la carte de l'élue est désormais un BLOC DE
 * VERRE (`glass glass-card`, `thread-scene.css`), qui ne lit plus aucune
 * opacité de teinte.
 */

/**
 * `FocalScrollPerspective.focusChipFillOpacity(isDark:isActive:)` — les
 * QUATRE cas du switch (:206-213). Ce lot n'emploie que les deux cas
 * `isActive: false` (le voile des chips de la bande et du tampon, § D-22
 * `apps/web/decisions.md`) : l'ORDRE et l'EFFET du chip « langue
 * affichée » (`isActive: true`) restent l'écart 4 de la spécification #5648
 * (§1.5), hors périmètre — les deux constantes ACTIVE sont gardées par
 * `check-curve.mjs` dès maintenant pour que la dérivation ne se perde pas
 * d'ici que ce chantier les câble.
 */
export const FOCUS_CHIP_FILL_DARK = 0.18;
export const FOCUS_CHIP_FILL_LIGHT = 0.14;
export const FOCUS_CHIP_FILL_ACTIVE_DARK = 0.42;
export const FOCUS_CHIP_FILL_ACTIVE_LIGHT = 0.34;

/** `FocalMetrics.FocusStrip.chipHeight` / `.chipMinWidth` / `.chipInset`. */
export const FOCUS_CHIP_HEIGHT = 24;
export const FOCUS_CHIP_MIN_WIDTH = 32;
export const FOCUS_CHIP_INSET = 4;

/**
 * `FocalScrollPerspective.focusChip` — `.padding(.horizontal, 7)`
 * (`FocalRow.swift:848-864`). Cote iOS comme les autres : elle vit ICI et
 * voyage par `sceneStyleVars()`, jamais en littéral dans `app.css` — cette
 * feuille déclare n'en porter AUCUN.
 */
export const FOCUS_CHIP_PADDING_X = 7;

/** `FocalMetrics.FocusStrip.identityAvatarSize` / `.identityChipHeight` / `.identityNameSize`. */
export const IDENTITY_AVATAR_SIZE = 26;
export const IDENTITY_CHIP_HEIGHT = 34;
export const IDENTITY_NAME_SIZE = 13.5;

/*
 * `FocalMetrics.FocusStrip.overhang` / `.identityOverhang` ont quitté ce
 * fichier avec #8506 : la bande basse et l'identité ne chevauchent plus les
 * lignes du cadre, elles vivent à l'intérieur (`FOCUS_CARD_INNER_MARGIN`).
 */

/**
 * `FocalMetrics.Scene.restDelay` / `.flattenDuration` / `.enterDuration` —
 * SECONDES côté Swift, ×1000 ici. `enterDuration` (#5694, écart 2) est
 * PARTAGÉE avec la Lentille : `LentilleSceneActivity.noteScroll` anime
 * littéralement `withAnimation(.easeOut(duration:
 * FocalMetrics.Scene.enterDuration))` — la Lentille ne porte pas sa PROPRE
 * cote d'entrée, elle réutilise celle du Fil (`lens/scene.ts` l'importe
 * d'ici plutôt que d'en recopier une jumelle).
 */
export const SCENE_REST_DELAY_MS = 4500;
export const SCENE_FLATTEN_DURATION_MS = 450;
export const SCENE_ENTER_DURATION_MS = 250;

/** `FocalMetrics.Pill.fadeDurationMs` — le fondu du révélé (heure, coches). */
export const REVEAL_FADE_DURATION_MS = 280;

/**
 * LE STICKER (#5936) — DEUX sources Swift distinctes, comme la SCÈNE
 * ci-dessus (PARTIE 2 vs PARTIE 4 de `check-curve.mjs`) : `Sticker.side`
 * vit dans `FocalMetrics.swift:222-223` (rangée plate), `side`/`emojiBox`
 * dans `BubbleSticker.swift:38,44` (bulle — HORS `FocalMetrics`, une
 * SECONDE source que `check-curve.mjs` PARTIE 9 lit séparément).
 */
export const STICKER_SIDE = 140;
export const BUBBLE_STICKER_SIDE = 200;
export const STICKER_EMOJI_BOX = 80;

/**
 * UNE SEULE COTE DE STICKER SUR LES DEUX CLIENTS (#10705, décision porteur
 * 2026-10-15) : le web peint à la cote d'iOS — `BUBBLE_STICKER_SIDE` (~200) en
 * bulle, `STICKER_SIDE` (proportionnelle, 140) en Focal, en rangée plate et en
 * commentaire. Elle remplace les cotes propres du web (224 / 320, #9319), que
 * la décision contredit ; `check-curve.mjs` garde les deux côtés ensemble.
 */

/** `FocalScrollPerspective.FocalMagnificationLaw.sustainedScrollMs` / `.highVelocityThreshold`. */
export const SUSTAINED_SCROLL_MS = 4000;
export const HIGH_VELOCITY_THRESHOLD = 1200;

/**
 * LE CHROME DU FIL (#5774, travail 3/3) — DÉRIVÉES de
 * `Focal/Chrome/EdgeHiddenChrome.swift` + `Focal/Core/FocalMetrics.swift:278-286`
 * (`HiddenChrome`) : la course et la durée de l'escamotage vers SON bord
 * (en-tête, composeur, bouton « revenir en bas »). `opacityEnd` (0) n'entre
 * PAS ici — un état pleinement transparent n'est pas une cote à dériver,
 * `thread-scene.css` l'écrit en dur comme il le fait déjà pour `.focal-meta`
 * au repos (ligne 40).
 */
export const HIDDEN_CHROME_EDGE_TRAVEL = 28;
export const HIDDEN_CHROME_EASE_OUT_MS = 250;

/**
 * `MessageDayStickyPlacement.topOffset` (`MessageDayStickyOverlay.swift:19`)
 * — « 60 = padding haut du header (8) + rangée de contrôles (~44) + marge
 * (8) — la pill démarre SOUS le header ». Son fondu suit le jeton `rise` du
 * kit (`.meeshyMotion(.rise, …)`, 360 ms dans `MeeshyMotionRecipe.swift`).
 */
export const DAY_PILL_TOP = 60;
export const DAY_PILL_FADE_MS = 360;

/**
 * L'ARITHMÉTIQUE iOS EST REDEVENUE ENTIÈRE (#6213) — et la constante qui
 * décrivait sa divergence a disparu avec sa cause.
 *
 * Ce fichier a porté, de #5774 à #6213, un `DAY_PILL_MARGIN = DAY_PILL_TOP −
 * 8 − 44` justifié ainsi : « l'en-tête de la v2.0 est EN FLUX, celui d'iOS
 * FLOTTE au-dessus de la liste, et c'est toute la différence — l'enveloppe du
 * défileur COMMENCE déjà au bord bas du header, cette hauteur est donc DÉJÀ
 * DÉPENSÉE. » Le raisonnement était juste ; sa PRÉMISSE ne l'est plus. Le
 * défileur couvre maintenant l'écran entier et la bande flotte au-dessus de
 * lui, exactement comme sur iOS, donc `topOffset` se pose ENTIER — depuis le
 * haut du cadre, l'encoche comprise (`threadInsets().dayPillTop`,
 * `lib/view/thread-insets.ts`).
 *
 * Une soustraction qui n'existait que pour compenser un écart de pose est le
 * genre de constante qu'il faut RETIRER quand l'écart tombe, jamais garder
 * « au cas où » : elle redescendrait la pilule 52 px trop haut.
 */

/**
 * LA SEULE PORTE par laquelle une cote de la scène atteint le CSS — posée
 * sur `<main>` par `thread.tsx`, elle descend par héritage de variable CSS à
 * toute la sous-arborescence (`focal-focus-overlays.tsx`, `app.css`).
 *
 * `--focus-fill-*` et `--focus-chip-fill-*` (et non un `color-mix` calculé en
 * JS) parce que la teinte doit rester REACTIVE au basculement clair/sombre
 * SANS repasser par React : `scheme.ts` bascule une classe sur `<html>`, et
 * `app.css` choisit la variable par sélecteur (`:root.light …`) — exactement
 * le dispositif que ce fichier documente pour `.focus-card` (§5.6 de la
 * spécification #5648). Un composant qui lirait `currentScheme()` en JS
 * resterait figé sur l'ancien schéma tant qu'aucun autre état ne le
 * re-rend — le défaut « bascule à chaud non répercutée » (§ shells, écart c
 * de la mission) que ce lot ne doit pas réintroduire ailleurs dans le fil.
 */
export function sceneStyleVars(): CSSProperties {
  return {
    '--focus-chip-fill-dark': String(FOCUS_CHIP_FILL_DARK),
    '--focus-chip-fill-light': String(FOCUS_CHIP_FILL_LIGHT),
    '--focus-card-radius': `${FOCUS_CARD_RADIUS}px`,
    '--focus-card-inset-x': `${ROW_PADDING_HORIZONTAL - FOCUS_CARD_HORIZONTAL_INSET}px`,
    '--focus-card-margin': `${FOCUS_CARD_INNER_MARGIN}px`,
    '--scene-flatten-ms': `${SCENE_FLATTEN_DURATION_MS}ms`,
    '--reveal-fade-ms': `${REVEAL_FADE_DURATION_MS}ms`,
    '--focus-chip-h': `${FOCUS_CHIP_HEIGHT}px`,
    '--focus-chip-minw': `${FOCUS_CHIP_MIN_WIDTH}px`,
    '--focus-chip-inset': `${FOCUS_CHIP_INSET}px`,
    '--focus-chip-pad-x': `${FOCUS_CHIP_PADDING_X}px`,
    /* Les superpositions sont ANCRÉES sur la colonne de contenu (le seul
       ancêtre positionné de la rangée) alors qu'iOS les pose sur le CORPS de
       la rangée, gouttière d'avatar comprise : ce retrait les y ramène
       (`FocalRow.swift:195-212`, overlays de `standardBody`). Sans lui, la
       bande de focus atterrissait SOUS la dernière ligne de texte (mesuré :
       9 px de recouvrement) au lieu de la gouttière, et le chip d'identité
       se posait 41 px à droite de la pastille qu'il remplace. */
    '--focus-text-indent': `${TEXT_INDENT}px`,
    '--focus-identity-h': `${IDENTITY_CHIP_HEIGHT}px`,
    '--focus-identity-gap': `${FOCUS_IDENTITY_GAP}px`,
  } as CSSProperties;
}

/**
 * LES COTES DU CHROME DU FIL (#5774, travail 3/3) — porte SÉPARÉE de
 * `sceneStyleVars()` : le chrome (en-tête, composeur) vit HORS de `<main>`
 * (des FRÈRES, jamais des descendants — `routes/thread.tsx`), donc ces
 * variables se posent sur l'HÔTE COMMUN des trois (le conteneur d'écran qui
 * porte déjà `--accent`, `withAccent()`), jamais sur `<main>` : une variable
 * CSS personnalisée n'atteint que la sous-arborescence de l'élément qui la
 * déclare.
 */
export function chromeStyleVars(): CSSProperties {
  return {
    '--chrome-edge-travel': `${HIDDEN_CHROME_EDGE_TRAVEL}px`,
    '--chrome-ease-out-ms': `${HIDDEN_CHROME_EASE_OUT_MS}ms`,
    /* `--day-pill-top` n'est PLUS posée ici (#6213) : elle dépend désormais de
       l'ENCOCHE, que seule une lecture du document connaît — `useThreadInsets`
       la pose sur le même hôte, à partir de `DAY_PILL_TOP` ci-dessus. Une cote
       qui a besoin d'une mesure n'est plus une constante de dérivation. */
    '--day-pill-fade-ms': `${DAY_PILL_FADE_MS}ms`,
  } as CSSProperties;
}
