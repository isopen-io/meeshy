import { readFileSync } from 'node:fs';

import { readSwiftDesignTokens, SWIFT_VALUE } from './swift-design-tokens.mjs';

/**
 * PARTIE 11 — LA GRILLE DE MÉDIAS DU FIL (#6169, § 5 étape d de la
 * spécification « grille de médias »). Des sources Swift, jamais importées
 * (même raison que le reste du fichier — Prisma/zod hors d'une application
 * de 40 Ko) : la largeur de la boîte et le plafond de la vidéo SEULE
 * (`FocalAttachmentBlock.swift`), la hauteur d'une image seule sans dimensions
 * (`BubbleSoloImageFrame`, `BubbleStandardLayout+Media+TileParts.swift`), la pellicule
 * (`ConversationMediaFilmstrip.swift`), le chrome de la visionneuse
 * (`ConversationMediaGalleryView+Geometry.swift`) et le zoom/seuil de
 * fermeture (`ConversationMediaGalleryView+Pages.swift`).
 *
 * **LA GÉOMÉTRIE 2/3/4+ N'EST PLUS ICI (#25144, décision porteur du
 * 2026-12-20 : « les grilles de médias suivent les ratios de leurs pièces »).**
 * Elle a quitté cette garde en quittant son miroir Swift : les hauteurs fixes
 * (180, 240), la part de la colonne gauche du triplet (0,6) et l'écart entre
 * cases n'existent plus nulle part — la loi est UNE fonction partagée,
 * `@meeshy/shared/utils/media-grid`, que le web CONSOMME
 * (`mediaGridPlan`, `media-grid-layout.ts`) et que chaque plateforme rejoue sur
 * les mêmes vecteurs (`media-grid.vectors.json`, dont `media-grid-layout.test.ts`
 * rejoue les dix-neuf cas). Comparer un littéral Swift à une constante web n'a
 * plus de sens quand il n'y a plus de constante web : ce que cette garde
 * protège désormais de ce côté, c'est que le web NE LA RÉÉCRIVE PAS — la
 * première cote ci-dessous exige que `media-grid-layout.ts` lise la loi
 * partagée et ne redéclare aucune hauteur de rangée.
 *
 * Ce qui reste gardé par comparaison Swift, parce que la loi partagée ne le
 * porte pas : la LARGEUR de la boîte, le SOLO (hauteur d'une image sans
 * dimensions, plafond de hauteur d'une vidéo seule), le voile « +N », le bouton
 * de lecture, la pellicule, le chrome et le zoom de la visionneuse.
 *
 * **LA HAUTEUR D'UNE IMAGE SEULE SANS DIMENSIONS SE LIT À SA VRAIE SOURCE.** Elle
 * vivait dans le `case 1` de `FocalMediaGridLayout.slots(for:)` ; iOS a retiré ce
 * littéral (#26598) — une pièce seule n'est pas une grille, `slots(ratios:maxWidth:)`
 * rend [] — et la cote n'a jamais cessé d'être celle de `BubbleSoloImageFrame`
 * (`fallbackHeight`), la case que la bulle ET le Fil partagent pour une image
 * seule. Le contrôle lit cette cote-là, bornée à son `enum` : lire le nom nu
 * dans tout le fichier rendrait la première occurrence venue.
 *
 * `swiftNumber` lit `nom: CGFloat = valeur` OU `nom = valeur` (motif
 * PARTIE 9 `bubbleStickerNumber`, généralisé) — les cinq fichiers écrivent
 * les deux formes. Les cotes SANS nom côté Swift (le voile
 * `Color.black.opacity(0.5)` + `relative(24`, `solo ? 64 : 44`) sont lues par
 * une regex DÉDIÉE, ancrée sur le contexte qui les rend uniques dans le fichier
 * (le motif déjà employé par `emojiBoxSwift` dans `check-curve.mjs` pour une
 * formule sans nom).
 *
 * EXTRAITE de `check-curve.mjs` (revue #6169) : l'hôte franchissait le seuil
 * de 1 000 lignes en l'accueillant. Elle REND ses défauts plutôt que de
 * pousser dans un tableau de l'hôte — l'hôte reste le SEUL à les imprimer.
 */
/** Les cotes que cette partie compare (18 chiffres Swift) plus la consommation de la loi partagée (1). */
export const MEDIA_GRID_COTES = 19;

export function mediaGridCurveFailures({ root, count }) {
  const failures = [];
  const focalAttachmentSwift = readFileSync(
    `${root}apps/ios/Meeshy/Features/Focal/Row/FocalAttachmentBlock.swift`,
    'utf8',
  );
  const bubbleMediaSwift = readFileSync(
    `${root}apps/ios/Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Media.swift`,
    'utf8',
  );
  const bubbleTilePartsSwift = readFileSync(
    `${root}apps/ios/Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Media+TileParts.swift`,
    'utf8',
  );
  const downloadBadgeSwift = readFileSync(
    `${root}apps/ios/Meeshy/Features/Main/Views/DownloadBadgeView.swift`,
    'utf8',
  );
  const filmstripSwift = readFileSync(
    `${root}apps/ios/Meeshy/Features/Main/Views/ConversationMediaFilmstrip.swift`,
    'utf8',
  );
  const galleryGeometrySwift = readFileSync(
    `${root}apps/ios/Meeshy/Features/Main/Views/ConversationMediaGalleryView+Geometry.swift`,
    'utf8',
  );
  const galleryPagesSwift = readFileSync(
    `${root}apps/ios/Meeshy/Features/Main/Views/ConversationMediaGalleryView+Pages.swift`,
    'utf8',
  );
  // Le zoom de la page image a quitté `+Pages.swift` pour la règle du SDK (MediaZoomState, lot galerie du 2026-12-21).
  const mediaZoomRuleSwift = readFileSync(
    `${root}packages/MeeshySDK/Sources/MeeshyUI/Fullscreen/MediaZoomRule.swift`,
    'utf8',
  );
  const metricsDerived3 = readFileSync(`${root}apps/web/src/lib/reading-mode/metrics.ts`, 'utf8');
  const mediaGridLayoutDerived = readFileSync(`${root}apps/web/src/lib/view/media-grid-layout.ts`, 'utf8');
  const mediaStageDerived = readFileSync(`${root}apps/web/src/lib/view/media-stage.ts`, 'utf8');

  /** `nom: CGFloat = valeur` ou `nom = valeur` — motif PARTIE 9 (`bubbleStickerNumber`), généralisé aux cinq sources d'ici. */
  const tokens = readSwiftDesignTokens(root);
  const swiftNumber = (text, name) => {
    const m = new RegExp(`\\b${name}\\s*(?::\\s*\\w+\\s*)?=\\s*${SWIFT_VALUE}`).exec(text);
    return m === null ? null : tokens.value(m[1]);
  };

  const check = (what, swiftValue, derivedValue) => {
    if (swiftValue === null) failures.push(`${what} : introuvable côté Swift`);
    else if (derivedValue === null) failures.push(`${what} : introuvable côté dérivé`);
    else if (swiftValue !== derivedValue) failures.push(`${what} : Swift ${swiftValue}, dérivée ${derivedValue}`);
  };

  // --- FocalMediaGridLayout (parité déclarée avec BubbleStandardLayout+Media.swift) ---
  check(
    'grille de médias : largeur max (FocalMediaGridLayout.gridMaxWidth)',
    swiftNumber(focalAttachmentSwift, 'gridMaxWidth'),
    count(metricsDerived3, 'MEDIA_GRID_MAX_WIDTH'),
  );
  check(
    'grille de médias : plafond de hauteur vidéo solo (soloVideoMaxHeightRatio)',
    swiftNumber(focalAttachmentSwift, 'soloVideoMaxHeightRatio'),
    count(mediaGridLayoutDerived, 'MEDIA_GRID_SOLO_VIDEO_MAX_HEIGHT_RATIO'),
  );

  /* BORNÉE À SON `enum` : `fallbackHeight` est un nom courant, et un enum voisin du fichier pourrait en déclarer un autre. */
  const soloImageFrameSwift = /enum BubbleSoloImageFrame\s*\{[\s\S]*?\n\}/.exec(bubbleTilePartsSwift)?.[0] ?? '';
  check(
    "grille de médias : hauteur d'une image SEULE sans dimensions (BubbleSoloImageFrame.fallbackHeight)",
    swiftNumber(soloImageFrameSwift, 'fallbackHeight'),
    count(mediaGridLayoutDerived, 'MEDIA_GRID_SOLO_IMAGE_HEIGHT'),
  );

  // --- La loi PARTAGÉE de la grille : le web la lit, il ne la réécrit pas (#25144) ---
  const readsSharedLaw = /from\s+'@meeshy\/shared\/utils\/media-grid'/.test(mediaGridLayoutDerived);
  if (!readsSharedLaw) {
    failures.push(
      "grille de médias : media-grid-layout.ts ne lit pas la loi partagée (`@meeshy/shared/utils/media-grid`) — " +
        'la géométrie 2/3/4+ y est réécrite, donc libre de diverger des deux autres plateformes (#25144)',
    );
  }
  const rewrittenRowConstants = ['MEDIA_GRID_SPACING', 'MEDIA_GRID_PAIR_HEIGHT', 'MEDIA_GRID_TRIPLE_LEFT_RATIO'].filter((name) =>
    new RegExp(`export\\s+const\\s+${name}\\b`).test(mediaGridLayoutDerived),
  );
  if (rewrittenRowConstants.length > 0) {
    failures.push(
      `grille de médias : media-grid-layout.ts redéclare ${rewrittenRowConstants.join(', ')} — ` +
        'ces cotes vivent dans la loi partagée (#25144), jamais en double côté web',
    );
  }

  // --- Le voile `+N` (BubbleStandardLayout+Media.swift § overflowOverlay) ---
  // Depuis #11569, la bulle et le Fil délèguent le dessin à UNE vue,
  // `MediaTileOverflowLabel` (DownloadBadgeView.swift) : le site qui la monte
  // ne porte plus de cote, on suit la délégation jusqu'à la vue qui la dessine.
  const overflowOverlaySwift = (() => {
    const m = /private var overflowOverlay:[\s\S]*?\n\s*\}\n\s*\}/.exec(bubbleMediaSwift);
    const site = m === null ? '' : m[0];
    if (!/\bMediaTileOverflowLabel\(/.test(site)) return site;
    const label = /\nstruct MediaTileOverflowLabel: View \{[\s\S]*?\n\}/.exec(downloadBadgeSwift);
    return label === null ? '' : label[0];
  })();
  const overflowOpacitySwift = (() => {
    const literal = new RegExp(`Color\\.black\\.opacity\\(${SWIFT_VALUE}\\)`).exec(overflowOverlaySwift);
    if (literal !== null) return tokens.value(literal[1]);
    const veil = /^\s*(MeeshyColors\.\w+)\s*$/m.exec(overflowOverlaySwift);
    return veil === null ? null : tokens.veilOpacity(veil[1]);
  })();
  const overflowLabelSizeSwift = (() => {
    const m = new RegExp(`relative\\(${SWIFT_VALUE},\\s*weight:\\s*\\.bold\\)`).exec(overflowOverlaySwift);
    return m === null ? null : tokens.value(m[1]);
  })();
  check(
    'grille de médias : opacité du voile « +N » (overflowOverlay)',
    overflowOpacitySwift,
    count(mediaGridLayoutDerived, 'OVERFLOW_VEIL_OPACITY'),
  );
  check(
    'grille de médias : taille du libellé « +N » (overflowOverlay)',
    overflowLabelSizeSwift,
    count(mediaGridLayoutDerived, 'OVERFLOW_LABEL_SIZE'),
  );

  // --- Le bouton de lecture inline (`playButtonDiameter: solo ? 64 : 44`) ---
  const playDiameterSwift = /playButtonDiameter:\s*solo\s*\?\s*(-?[0-9.]+)\s*:\s*(-?[0-9.]+)/.exec(bubbleMediaSwift);
  check(
    'grille de médias : diamètre du bouton de lecture, SOLO',
    playDiameterSwift === null ? null : Number(playDiameterSwift[1]),
    count(mediaGridLayoutDerived, 'PLAY_DIAMETER_SOLO'),
  );
  check(
    'grille de médias : diamètre du bouton de lecture, EN GRILLE',
    playDiameterSwift === null ? null : Number(playDiameterSwift[2]),
    count(mediaGridLayoutDerived, 'PLAY_DIAMETER_MULTI'),
  );

  // --- ConversationMediaFilmstrip.FilmstripMetrics ---
  const FILMSTRIP_MAPPINGS = [
    ['itemSide', 'itemSide'],
    ['spacing', 'spacing'],
    ['verticalPadding', 'verticalPadding'],
    ['bottomPadding', 'bottomPadding'],
    ['trailingInset', 'trailingInset'],
  ];
  for (const [swiftName, derivedKey] of FILMSTRIP_MAPPINGS) {
    check(
      `pellicule de la visionneuse : ${swiftName} (FilmstripMetrics)`,
      swiftNumber(filmstripSwift, swiftName),
      count(mediaStageDerived, derivedKey),
    );
  }

  // --- ConversationMediaGalleryView+Geometry.MediaGalleryStage ---
  const STAGE_MAPPINGS = [
    ['topCorridorHeight', 'topCorridorHeight'],
    ['gutter', 'gutter'],
    ['cornerRadius', 'cornerRadius'],
    ['overlayHeight', 'overlayHeight'],
  ];
  for (const [swiftName, derivedKey] of STAGE_MAPPINGS) {
    check(
      `chrome de la visionneuse : ${swiftName} (MediaGalleryStage)`,
      swiftNumber(galleryGeometrySwift, swiftName),
      count(mediaStageDerived, derivedKey),
    );
  }

  // --- MediaZoomRule (zoom) et ConversationMediaGalleryView+Pages (seuil de fermeture) ---
  check(
    'page de la visionneuse : zoom maximal (maxScale)',
    swiftNumber(mediaZoomRuleSwift, 'maxScale'),
    count(mediaStageDerived, 'MAX_SCALE'),
  );
  check(
    'page de la visionneuse : seuil de fermeture (dismissThreshold)',
    swiftNumber(galleryPagesSwift, 'dismissThreshold'),
    count(mediaStageDerived, 'DISMISS_THRESHOLD'),
  );
  return failures;
}
