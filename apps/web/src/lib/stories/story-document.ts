import type { CanvasV3, ObjectV3 } from '@meeshy/shared/types/canvas-v3';
import type { MediaCropRect } from '@meeshy/shared/utils/media-crop';

import type { StoryFilterId } from '@/lib/canvas/media-filter';
import { sceneTransitionWire, type SceneTransition } from '@/lib/canvas/scene-transition';
import { DEFAULT_SCENE_BACKDROP, DEFAULT_SCENE_FIT_MODE, type SceneBackdrop, type SceneFitMode } from '@/lib/canvas/backdrop';
import { parseCanvasDocument, type CanvasDocument } from '@/lib/canvas/document';
import type { MosaicLayoutMode } from '@/lib/feed/mosaic-layout';

import type { StudioMediaTrim } from './studio-page';
import type { StudioPose } from './studio-pose';
import { textLayerPayload, type StudioLink, type StudioTextLayer, type StudioTiming } from './studio-text';

/**
 * LE DOCUMENT D'UNE STORY COMPOSÉE (#6900, élargi au PLATEAU par #6943) — le
 * studio pose désormais **plusieurs objets texte** (chacun avec sa pose, sa
 * langue et son style), **un fond**, **un calque d'avant-plan** et **un son**
 * qui se place en fond OU sur la scène. `composeStoryCanvas` en écrit la
 * forme EXACTE que
 * `StoryViewModel+PublicationUpload.swift:330-391` publie, corrigée des deux
 * faits mesurés au § 0 de la spécification :
 *
 *  - le fond voyage en `plane: 'content'` + `payload.isBackground: true`,
 *    JAMAIS `plane: 'bg'` — `CanvasV3Migration.swift:776-780` ne lit un objet
 *    `bg` que comme une COULEUR, jamais un média ; écrit en `bg`, ce fond
 *    serait invisible sur iOS (miroir web : `isBackground()`,
 *    `lib/feed/scene-framing.ts:51-52`) ;
 *  - `payload.mediaType` est `"image"` / `"video"` (le mot), jamais un MIME
 *    (`StoryModels.swift:129-132`).
 *
 * **UN SEUL composeur pour l'aperçu et la publication** (loi 6 relue « le
 * PLAYER est l'aperçu », `meeshy-reader-modele.md`) : les deux ne diffèrent
 * que par l'ADRESSE d'un média — l'URL locale tant que le fichier est en
 * main, l'identité serveur (`postMediaId` + `fileUrl`) une fois monté. Deux
 * constructions parallèles avaient déjà divergé (le texte d'aperçu perdait
 * `textStyle` et `fontFamily`) : ce que l'auteur voit ne serait plus ce qui
 * part.
 */
export type StudioMediaKind = 'image' | 'video';

export type StudioReadyAsset = {
  readonly postMediaId: string;
  readonly fileUrl: string;
  /** L'empreinte de l'ACCUSÉ TUS (`tus-handler.ts:457-472`) — placeholder que
   * les quatre surfaces du fil affichent avant l'arrivée du média (§ 0 de la
   * spécification, défaut 7). Absente : la passerelle en génère une, mais un
   * document publié SANS elle n'en profite jamais. */
  readonly thumbHash?: string;
};

/** Où un média se LIT : `mediaURL` toujours, `postMediaId` une fois monté,
 * `thumbHash` dès que l'accusé TUS en porte une — les trois clés que
 * `SceneFraming.declaredAspect`/`scene-framing.ts#declaredAspect` et les
 * quatre surfaces de placeholder relisent SANS rien télécharger. */
export type StoryMediaAddress = {
  readonly mediaURL: string;
  readonly postMediaId?: string;
  readonly thumbHash?: string;
};

/** LE PLAN D'UN MÉDIA — le vocabulaire du modèle (`meeshy-composer-modele.md`
 * § « Les trois plans ») : `background` est le FOND (un visuel, un son),
 * `foreground` ce qui se POSE dessus. Le fil abrège en `bg | content | fg`,
 * mais un fond IMAGE voyage en `content` avec `payload.isBackground`, jamais
 * en `bg` — `CanvasV3Migration.swift:776-780` ne lit un objet `bg` que comme
 * une COULEUR. */
export type StudioPlane = 'background' | 'foreground';

export type StoryVisual = {
  readonly address: StoryMediaAddress;
  readonly mediaType: StudioMediaKind;
  /** Largeur / hauteur du FICHIER LOCAL (§ 0, défaut 7) — connu dès la
   * sélection, IDENTIQUE dans l'aperçu et la publication (contrairement à
   * `thumbHash`, qui n'existe qu'une fois l'accusé TUS reçu). Sans lui, un
   * fond paysage n'est plus cadré sur sa bande côté lecteur
   * (`declaredAspect`, `scene-framing.ts:57-61`). */
  readonly aspectRatio?: number;
  /** LE CADRE d'un FOND (#8414, `lib/canvas/backdrop.ts`) — Ajuster ou
   * Remplir, et ce qui se peint autour. Absent ⇒ ajusté, flou. */
  readonly frame?: StoryFrame;
  /** LE FILTRE de CE média (lot 7, #8474) — `payload.filter` de SON objet,
   * aux valeurs de `StoryFilter` ; il ne peint que lui. */
  readonly filter?: StoryFilterId;
  /** LES ÉDITIONS DE BASE d'une pièce retouchée (#9136) — la coupe et le son
   * coupé d'une vidéo, le recadrage d'une image : `sourceStart`/`sourceEnd`,
   * `muted`, `cropX…cropH` de SON objet. */
  readonly trim?: StudioMediaTrim;
  readonly muted?: true;
  readonly crop?: MediaCropRect;
  /** LE QUART DE TOUR d'un fond retouché (#9160) — `transform.rotation` de
   * SON objet, là où `CanvasV3Migration` iOS écrit `StoryMediaObject.rotation`. */
  readonly rotation?: number;
};

export type StoryFrame = { readonly fitMode: SceneFitMode; readonly backdrop: SceneBackdrop };

export type StoryComposition = {
  /** Les objets TEXTE, dans leur ordre de pose — leur `z` en découle, comme
   * `zIndex = 0` signifie « ordre d'insertion » côté iOS. Un texte VIDE ne
   * devient jamais un objet : il n'aurait rien à peindre ni à traduire. */
  readonly texts: readonly StudioTextLayer[];
  readonly background?: StoryVisual;
  /** LE CALQUE D'AVANT-PLAN — un second visuel, posé SUR le fond, avec sa
   * propre pose. C'est lui qui répond à « ajouter des images en fond **ou
   * front** » (directive porteur 2026-09-17). */
  readonly overlay?: StoryVisual & { readonly pose: StudioPose; readonly timing?: StudioTiming };
  /** LA DURÉE d'une scène animée (#8415) — `SceneV3.timelineDuration`. */
  readonly duration?: number;
  /** L'ENTRÉE et la SORTIE de la scène (#8792) — `SceneV3.opening` / `.closing`. */
  readonly opening?: SceneTransition;
  readonly closing?: SceneTransition;
  /** LE SON — `background` : la bande-son de la scène, élue par
   * `electBackgroundTrack` (`payload.isBackground === true`) ; `foreground` :
   * un son POSÉ, que cette élection ignore. Deux rôles, un seul fichier. */
  readonly sound?: { readonly address: StoryMediaAddress; readonly plane: StudioPlane };
};

export function studioMediaKindOf(mimeType: string): StudioMediaKind {
  return mimeType.startsWith('video') ? 'video' : 'image';
}

/**
 * LE FOND D'UNE STORY SANS VISUEL — le texte du studio naît BLANC
 * (`newTextLayer`, le défaut du composer iOS) ; sans fond, le lecteur web peint
 * l'aplat de carte (`BlankBackground`, `--color-ios-card`), CLAIR en schéma
 * clair : une story texte seul y devenait illisible. La couleur est la
 * première de la palette de fonds d'iOS (`StoryBackgroundPalette.colors[0]`,
 * `StoryComposerSupportTypes.swift:13`), écrite dans un objet `bg` de
 * couleur — la forme que `CanvasV3Migration.swift:830-833` relit en
 * `background`. Une DONNÉE du document, pas une couleur d'interface.
 */
export const STORY_PLAIN_BACKGROUND = '0F0C29';
const CENTER = { t: 'free', x: 0.5, y: 0.5 } as const;
const IDENTITY = { scale: 1, rotation: 0, opacity: 1 } as const;

/** `timelineDuration` d'une scène ANIMÉE — absente d'une scène statique. */
const durationOf = (input: { readonly duration?: number }): { readonly timelineDuration?: number } =>
  input.duration !== undefined && input.duration > 0 ? { timelineDuration: input.duration } : {};

/** `opening` / `closing` d'une scène — `{ type }`, la forme d'iOS (#8792). */
const transitionsOf = (input: {
  readonly opening?: SceneTransition;
  readonly closing?: SceneTransition;
}): { readonly opening?: { readonly type: SceneTransition }; readonly closing?: { readonly type: SceneTransition } } => ({
  ...(input.opening !== undefined ? { opening: sceneTransitionWire(input.opening) } : {}),
  ...(input.closing !== undefined ? { closing: sceneTransitionWire(input.closing) } : {}),
});

function frameTransform(frame: StoryFrame | undefined): Record<string, string> {
  const fitMode = frame?.fitMode ?? DEFAULT_SCENE_FIT_MODE;
  const backdrop = frame?.backdrop ?? DEFAULT_SCENE_BACKDROP;
  return { videoFitMode: fitMode, ...(backdrop !== DEFAULT_SCENE_BACKDROP ? { backdrop } : {}) };
}

function addressPayload(address: StoryMediaAddress): Record<string, string> {
  return {
    ...(address.postMediaId !== undefined ? { postMediaId: address.postMediaId } : {}),
    mediaURL: address.mediaURL,
    ...(address.thumbHash !== undefined ? { thumbHash: address.thumbHash } : {}),
  };
}

/** L'ANCRE et le TRANSFORM d'un objet POSÉ — la pose du studio, telle que
 * `CanvasV3` la porte : l'ancre sur l'enveloppe, l'échelle et la rotation à
 * côté. Une seule conversion, partagée par les textes et le calque : deux
 * copies auraient divergé dès le premier ajustement de bornes. */
function posed(pose: StudioPose): Pick<ObjectV3, 'anchor' | 'transform'> {
  return {
    anchor: { t: 'free', x: pose.x, y: pose.y },
    transform: { scale: pose.scale, rotation: pose.rotation, opacity: 1 },
  };
}

/** UN objet TEXTE du studio — l'éditeur posé sur la carte en relit la couleur
 * et la taille par le MÊME résolveur que le player (`resolveSceneText` sur un
 * document composé ici), jamais par une seconde règle de dimensionnement.
 *
 * La LANGUE part en `locale` sur l'ENVELOPPE, jamais dans le `payload` : c'est
 * la place que `CanvasV3Migration.swift:273` lui donne pour `sourceLanguage`,
 * et celle que `resolveSceneText` relit (`object.locale`). */
function storyTextObject(layer: StudioTextLayer, z: number): ObjectV3 {
  return {
    id: layer.id,
    kind: 'text',
    ...posed(layer.pose),
    ...(layer.timing !== undefined ? { timing: { start: layer.timing.start, end: layer.timing.end } } : {}),
    plane: 'fg',
    z,
    locale: layer.language,
    payload: textLayerPayload(layer),
  };
}

/** UN LIEN POSÉ (#26804) — un sticker à gabarit ; 🔗 est ce qu'un lecteur qui
 * ne connaît pas la forme montre à sa place. */
const storyLinkObject = (layer: StudioTextLayer, link: StudioLink, z: number): ObjectV3 => {
  const { locale: _locale, ...object } = storyTextObject(layer, z);
  return { ...object, kind: 'sticker', payload: { emoji: '🔗', templateId: link.templateId, slots: link.slots } };
};

function composeObjects(input: StoryComposition): ObjectV3[] {
  const { background, overlay, sound } = input;
  const texts = input.texts.filter((layer) => layer.text.trim() !== '');
  const mutesVideo = background?.mediaType === 'video' && sound !== undefined;
  const content = [
    ...(background !== undefined
      ? [
          {
            id: 'background',
            kind: 'media',
            anchor: CENTER,
            plane: 'content',
            z: 0,
            transform: background.rotation !== undefined ? { ...IDENTITY, rotation: background.rotation } : IDENTITY,
            payload: {
              ...addressPayload(background.address),
              mediaType: background.mediaType,
              isBackground: true,
              // Chaque média garde SON format (maquette plein écran, #8370) :
              // le fond part AJUSTÉ, comme le composer iOS le pose déjà ; le
              // panneau Cadre (#8414) choisit Remplir et le fond d'autour. Le
              // FLOU est l'absence de `backdrop` — le contrat commun à iOS.
              transform: frameTransform(background.frame),
              ...(background.aspectRatio !== undefined ? { aspectRatio: background.aspectRatio } : {}),
              ...(background.filter !== undefined ? { filter: background.filter } : {}),
              ...(mutesVideo || background.muted === true ? { muted: true, volume: 0 } : {}),
              ...(background.trim !== undefined ? { sourceStart: background.trim.start, sourceEnd: background.trim.end } : {}),
              ...(background.crop !== undefined
                ? { cropX: background.crop.x, cropY: background.crop.y, cropW: background.crop.width, cropH: background.crop.height }
                : {}),
            },
          } satisfies ObjectV3,
        ]
      : []),
    ...(sound !== undefined
      ? [
          {
            id: 'sound',
            kind: 'audio',
            anchor: CENTER,
            // Le PLAN suit le rôle : un son de fond reste sur le porteur
            // (`content`), un son POSÉ monte en `fg` comme tout ce qui se pose.
            plane: sound.plane === 'background' ? 'content' : 'fg',
            z: 1,
            transform: IDENTITY,
            payload: {
              ...addressPayload(sound.address),
              // **LE SEUL DISCRIMINANT QUI COMPTE** : `electBackgroundTrack`
              // (`lib/canvas/background-sound.ts:59`) élit l'audio dont
              // `payload.isBackground === true`, et `placement` est déclaré
              // legacy côté iOS (« kept for backward compat; no longer drives
              // rendering », `StoryModels.swift:141`). On l'écrit quand même,
              // à la valeur COHÉRENTE — un corpus qui se contredirait sur deux
              // clés est pire qu'un corpus qui n'en porte qu'une.
              isBackground: sound.plane === 'background',
              placement: sound.plane,
              volume: 1,
            },
          } satisfies ObjectV3,
        ]
      : []),
    ...(overlay !== undefined
      ? [
          {
            id: 'overlay',
            kind: 'media',
            ...posed(overlay.pose),
            ...(overlay.timing !== undefined ? { timing: { start: overlay.timing.start, end: overlay.timing.end } } : {}),
            // `fg` SANS `isBackground` : `isBackground()`
            // (`lib/feed/scene-framing.ts:51-52`) rend alors faux, donc ce
            // visuel ne vole ni le cadrage ni la bande du fond.
            plane: 'fg',
            z: 2,
            payload: {
              ...addressPayload(overlay.address),
              mediaType: overlay.mediaType,
              ...(overlay.aspectRatio !== undefined ? { aspectRatio: overlay.aspectRatio } : {}),
              ...(overlay.filter !== undefined ? { filter: overlay.filter } : {}),
            },
          } satisfies ObjectV3,
        ]
      : []),
    // Les textes PAR-DESSUS tout le reste, dans leur ordre de pose.
    ...texts.map((layer, index) => (layer.link === undefined ? storyTextObject(layer, 3 + index) : storyLinkObject(layer, layer.link, 3 + index))),
  ];
  if (content.length === 0 || background !== undefined) return content;
  const plain: ObjectV3 = {
    id: 'bg',
    kind: 'media',
    anchor: CENTER,
    plane: 'bg',
    z: 0,
    transform: IDENTITY,
    payload: { background: STORY_PLAIN_BACKGROUND },
  };
  return [plain, ...content];
}

/** LE composeur — `null` quand rien n'a de contenu (un post ne se publie
 * jamais sans texte NI média, `core.ts:327-365`). */
export function composeStoryCanvas(input: StoryComposition): CanvasV3 | null {
  const objects = composeObjects(input);
  return objects.length === 0 ? null : { v: 3, scenes: [{ id: 'scene-0', objects, ...durationOf(input), ...transitionsOf(input) }] };
}

/**
 * LE DOCUMENT À PUBLIER — chaque média y porte son identité SERVEUR, que le
 * type exige (`StudioReadyAsset`). Validé par `publishStory`
 * (`CanvasV3Schema.safeParse`, `lib/api/stories-publish.ts`) AVANT tout envoi.
 */
/** Un emplacement du studio, tel que les DEUX constructeurs le décrivent —
 * seule l'ADRESSE change entre eux (identité serveur ou URL locale), d'où le
 * paramètre. C'est la loi 6 relue « le PLAYER est l'aperçu » : une seconde
 * description aurait divergé, et ce que l'auteur voit ne serait plus ce qui
 * part (le texte d'aperçu y avait déjà perdu `textStyle` et `fontFamily`). */
type VisualSlot<A> = {
  readonly source: A;
  readonly mediaType: StudioMediaKind;
  readonly aspectRatio?: number | undefined;
  readonly frame?: StoryFrame;
  readonly filter?: StoryFilterId | undefined;
  readonly trim?: StudioMediaTrim;
  readonly muted?: true;
  readonly crop?: MediaCropRect;
  readonly rotation?: number;
};
type OverlaySlot<A> = VisualSlot<A> & { readonly pose: StudioPose; readonly timing?: StudioTiming | undefined };
type SoundSlot<A> = { readonly source: A; readonly plane: StudioPlane };

/** Un emplacement du studio CONVERTI en `StoryComposition` — l'ADRESSE
 * (identité serveur ou URL locale) est le SEUL point qui varie entre l'aperçu
 * et la publication (loi 6, « le PLAYER est l'aperçu »). Partagée par
 * `compose` (une scène) et `composeStoryCanvasPages` (plusieurs) : deux
 * conversions auraient divergé au premier ajustement. */
function storyCompositionOf<A>(
  params: {
    readonly texts: readonly StudioTextLayer[];
    readonly background?: VisualSlot<A>;
    readonly overlay?: OverlaySlot<A>;
    readonly sound?: SoundSlot<A>;
    readonly duration?: number;
    readonly opening?: SceneTransition;
    readonly closing?: SceneTransition;
  },
  addressOf: (source: A) => StoryMediaAddress,
): StoryComposition {
  const visual = (slot: VisualSlot<A>): StoryVisual => ({
    address: addressOf(slot.source),
    mediaType: slot.mediaType,
    ...(slot.aspectRatio !== undefined ? { aspectRatio: slot.aspectRatio } : {}),
    ...(slot.frame !== undefined ? { frame: slot.frame } : {}),
    ...(slot.filter !== undefined ? { filter: slot.filter } : {}),
    ...(slot.trim !== undefined ? { trim: slot.trim } : {}),
    ...(slot.muted !== undefined ? { muted: slot.muted } : {}),
    ...(slot.crop !== undefined ? { crop: slot.crop } : {}),
    ...(slot.rotation !== undefined ? { rotation: slot.rotation } : {}),
  });
  return {
    texts: params.texts,
    ...(params.background !== undefined ? { background: visual(params.background) } : {}),
    ...(params.overlay !== undefined
      ? { overlay: { ...visual(params.overlay), pose: params.overlay.pose, ...(params.overlay.timing !== undefined ? { timing: params.overlay.timing } : {}) } }
      : {}),
    ...(params.duration !== undefined ? { duration: params.duration } : {}),
    ...(params.opening !== undefined ? { opening: params.opening } : {}),
    ...(params.closing !== undefined ? { closing: params.closing } : {}),
    ...(params.sound !== undefined ? { sound: { address: addressOf(params.sound.source), plane: params.sound.plane } } : {}),
  };
}

function compose<A>(
  params: {
    readonly texts: readonly StudioTextLayer[];
    readonly background?: VisualSlot<A>;
    readonly overlay?: OverlaySlot<A>;
    readonly sound?: SoundSlot<A>;
    readonly duration?: number;
    readonly opening?: SceneTransition;
    readonly closing?: SceneTransition;
  },
  addressOf: (source: A) => StoryMediaAddress,
): CanvasV3 | null {
  return composeStoryCanvas(storyCompositionOf(params, addressOf));
}

export function buildStoryCanvasEffects(params: {
  readonly texts: readonly StudioTextLayer[];
  readonly background?: VisualSlot<StudioReadyAsset>;
  readonly overlay?: OverlaySlot<StudioReadyAsset>;
  readonly sound?: SoundSlot<StudioReadyAsset>;
  readonly duration?: number;
  readonly opening?: SceneTransition;
  readonly closing?: SceneTransition;
}): CanvasV3 | null {
  return compose(params, (ready) => ({
    postMediaId: ready.postMediaId,
    mediaURL: ready.fileUrl,
    ...(ready.thumbHash !== undefined ? { thumbHash: ready.thumbHash } : {}),
  }));
}

/**
 * L'APERÇU — le MÊME composeur, sur des URL LOCALES : l'aperçu ne dépend
 * jamais de la montée (§1.4, « adapté »), et se RELIT par le parseur du
 * player (`parseCanvasDocument`), jamais par une troisième forme.
 */
export function buildPreviewCanvasDocument(params: {
  readonly texts: readonly StudioTextLayer[];
  readonly background?: VisualSlot<string>;
  readonly overlay?: OverlaySlot<string>;
  readonly sound?: SoundSlot<string>;
  readonly duration?: number;
  readonly opening?: SceneTransition;
  readonly closing?: SceneTransition;
}): CanvasDocument | null {
  const composed = compose(params, (previewUrl) => ({ mediaURL: previewUrl }));
  return composed === null ? null : parseCanvasDocument(composed);
}

/** Les `postMediaId` que le document RÉFÉRENCE — miroir minimal côté client
 * de `unclaimedCanvasMediaIds` (`services/gateway/.../storyEffectsV3.ts`),
 * élargi à `audio` : la passerelle ne le vérifie pas, mais le claim en a
 * besoin (§ 3.3). `postMediaId` d'abord, `mediaId` en alias. */
export function referencedStoryMediaIds(effects: CanvasV3): readonly string[] {
  const ids = (effects.scenes ?? []).flatMap((scene) =>
    scene.objects.map((object) => object.payload.postMediaId ?? object.payload.mediaId).filter((id): id is string => typeof id === 'string' && id !== ''),
  );
  return [...new Set(ids)];
}

/** Ce que le document adresse et que `mediaIds` ne PORTE PAS — un post publié
 * avec cette liste non vide pointerait dans le vide (§3.3 : `MEDIA_NOT_CLAIMED`). */
export function unclaimedStoryMediaIds(effects: CanvasV3, mediaIds: readonly string[]): readonly string[] {
  return referencedStoryMediaIds(effects).filter((id) => !mediaIds.includes(id));
}

/** L'ORDRE que `POST /posts` attend — le fond D'ABORD, puis ce qui se pose
 * dessus (miroir `mediaIds: [uploadResult.id] + foregroundMediaIds`,
 * `StoryViewModel+PublicationUpload.swift:336-338`).
 *
 * **Le calque d'avant-plan DOIT y figurer** : un objet qui adresse un
 * `postMediaId` absent de cette liste fait refuser la publication entière
 * (`MEDIA_NOT_CLAIMED`, `core.ts:146-158`, rejouée par `publishStory`).
 *
 * **`pages` (#7684)** — l'ordre est PAGE PAR PAGE, fond → calque → son sur
 * chacune, dans l'ordre des pages : miroir de `StoryViewModel+
 * PublicationUpload.swift:336-338` étendu à plusieurs slides. */
export function studioMediaIds(
  pages: readonly {
    readonly background?: StudioReadyAsset | undefined;
    readonly overlay?: StudioReadyAsset | undefined;
    readonly sound?: StudioReadyAsset | undefined;
  }[],
): readonly string[] {
  return pages.flatMap((page) =>
    [page.background?.postMediaId, page.overlay?.postMediaId, page.sound?.postMediaId].filter((id): id is string => id !== undefined),
  );
}

/**
 * **PLUSIEURS PAGES, PLUSIEURS SCÈNES, UN SEUL DOCUMENT** (#7684, §1.1) —
 * miroir de `publishedSlide` (`ComposerStoryCanvas.swift:184-199`) : une page
 * du studio EST une scène, dans l'ORDRE où l'auteur les a posées, sous SON
 * PROPRE identifiant de PAGE (jamais `scene-0` littéral). `layout` ne voyage
 * que si le document porte AU MOINS DEUX scènes ET qu'un mode a été CHOISI —
 * miroir de « une mosaïque d'un élément n'en est pas une »
 * (`canvas-v3.ts:212-214`) et de `layout: MosaicLayoutMode?` posé SEULEMENT
 * quand `scenes.length ≥ 2` (`ComposerStoryCanvas.swift:191-195`).
 *
 * Une page SANS matière (texte vide, aucun média) ne produit AUCUNE scène —
 * ni un cadre vide, ni un trou dans la numérotation ; si TOUTES les pages
 * sont ainsi, le document ENTIER est `null` (même contrat que
 * `composeStoryCanvas` pour une page seule — d'ailleurs réutilisé ici :
 * une SEULE page produit exactement le document qu'il aurait produit).
 */
export type StoryPageComposition = StoryComposition & { readonly id: string };

export function composeStoryCanvasPages(pages: readonly StoryPageComposition[], layout: MosaicLayoutMode | null): CanvasV3 | null {
  const scenes = pages
    .map((page) => ({ id: page.id, objects: composeObjects(page), ...durationOf(page), ...transitionsOf(page) }))
    .filter((scene) => scene.objects.length > 0);
  if (scenes.length === 0) return null;
  return { v: 3, scenes, ...(scenes.length >= 2 && layout !== null ? { layout } : {}) };
}

/** LE DOCUMENT À PUBLIER, à PLUSIEURS pages — chaque média y porte son
 * identité SERVEUR (`StudioReadyAsset`), comme `buildStoryCanvasEffects`. */
export function buildStoryCanvasEffectsPages(
  pages: readonly {
    readonly id: string;
    readonly texts: readonly StudioTextLayer[];
    readonly background?: VisualSlot<StudioReadyAsset>;
    readonly overlay?: OverlaySlot<StudioReadyAsset>;
    readonly sound?: SoundSlot<StudioReadyAsset>;
    readonly duration?: number;
    readonly opening?: SceneTransition;
    readonly closing?: SceneTransition;
  }[],
  layout: MosaicLayoutMode | null,
): CanvasV3 | null {
  const addressOf = (ready: StudioReadyAsset): StoryMediaAddress => ({
    postMediaId: ready.postMediaId,
    mediaURL: ready.fileUrl,
    ...(ready.thumbHash !== undefined ? { thumbHash: ready.thumbHash } : {}),
  });
  const compositions: StoryPageComposition[] = pages.map((page) => ({ id: page.id, ...storyCompositionOf(page, addressOf) }));
  return composeStoryCanvasPages(compositions, layout);
}
