/**
 * LA CARTE D'UNE PUBLICATION POSÉE SUR UNE SCÈNE (#26806) — un post, un réel, une story ou
 * une humeur montré dans une autre scène : couverture, auteur, description, vues, j'aime,
 * commentaires, et un seul geste, ouvrir la publication.
 *
 * **SEULE L'ADRESSE VOYAGE.** La carte est un lien `link.card` dont l'adresse désigne un
 * contenu Meeshy et qui porte la marque `linkContent`. Auteur, description, couverture et
 * compteurs se lisent chez CHAQUE lecteur, avec ses droits : les écrire dans la scène
 * montrerait une publication privée à qui ne peut pas la voir.
 *
 * Rétrocompatible : un lecteur d'avant dessine une carte de lien (ou 🔗) qui ouvre la même
 * adresse. Fail-closed : une marque inconnue, un autre hôte ou un lien suivi non résolu
 * restent un lien ordinaire.
 *
 * Miroirs, mêmes vecteurs (`fixtures/scene-sticker/scene-sticker.vectors.json`) :
 * `SceneContentCard.swift` (MeeshySDK) et `SceneContentCard.kt` (`:core:model`).
 */

import { contentLinkTarget, contentWebUrl, isContentKind, type ContentKind } from './content-link.js';
import { SCENE_LINK_URL_SLOT } from './scene-link.js';
import { sceneLinkDisplayHost } from './scene-sticker-style.js';

export const SCENE_CONTENT_SLOT = 'linkContent' as const;
export const SCENE_LINK_HOST_SLOT = 'linkHost' as const;
export const SCENE_CONTENT_TEMPLATE = 'link.card' as const;

export type SceneContentRef = { readonly postId: string; readonly type: ContentKind };

export type SceneContentSticker = {
  readonly templateId?: string | null;
  readonly slots?: Readonly<Record<string, unknown>> | null;
};

/** Ce lien désigne-t-il une publication, quelle que soit la forme choisie ? */
export function isSceneContentLink(slots: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return contentRef(slots) !== null;
}

/** La publication dont ce sticker montre la carte ; `null` : un sticker ou un lien ordinaire. */
export function sceneContentOf(sticker: SceneContentSticker): SceneContentRef | null {
  return sticker.templateId === SCENE_CONTENT_TEMPLATE ? contentRef(sticker.slots) : null;
}

/** Les emplacements d'une carte de publication : trois chaînes, aucune donnée de la publication. */
export function sceneContentSlots(input: {
  readonly origin: string;
  readonly type: ContentKind;
  readonly postId: string;
}): Readonly<Record<string, string>> {
  const url = contentWebUrl(input.origin, input.type, input.postId);
  return {
    [SCENE_LINK_URL_SLOT]: url,
    [SCENE_LINK_HOST_SLOT]: sceneLinkDisplayHost(url),
    [SCENE_CONTENT_SLOT]: input.type,
  };
}

function contentRef(slots: Readonly<Record<string, unknown>> | null | undefined): SceneContentRef | null {
  const mark = slots?.[SCENE_CONTENT_SLOT];
  const url = slots?.[SCENE_LINK_URL_SLOT];
  if (!isContentKind(mark) || typeof url !== 'string') return null;
  const target = contentLinkTarget(url);
  return target?.kind === 'content' ? { postId: target.postId, type: target.type ?? mark } : null;
}

/**
 * La taille de la carte, en points de la scène de 1080, pour un sticker à l'échelle 1 (dont
 * le côté vaut `designSide`). Fixe : la carte ne saute pas quand la publication se charge,
 * et sa cible de toucher est juste avant même la réponse du serveur.
 */
export const SCENE_CONTENT_CARD = {
  designSide: 140,
  width: 616,
  coverHeight: 440,
  height: 614,
  cornerRadius: 36,
  padding: 24,
  descriptionFontSize: 30,
  descriptionLineHeight: 38,
  descriptionLines: 2,
  rowGap: 16,
  countFontSize: 26,
  countLineHeight: 34,
} as const;
