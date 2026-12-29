import { isSafeSceneLinkUrl, SCENE_LINK_URL_SLOT } from '@meeshy/shared/utils/scene-link';

import type { CanvasScene } from './document';
import { sceneMentionOf } from './scene-mention';

export type SceneStickerPayload = Readonly<Record<string, unknown>>;

const LINK_FAMILY = 'link.';

export const slotsOf = (payload: SceneStickerPayload): SceneStickerPayload =>
  typeof payload.slots === 'object' && payload.slots !== null ? (payload.slots as SceneStickerPayload) : {};

export const templateOf = (payload: SceneStickerPayload): string => (typeof payload.templateId === 'string' ? payload.templateId : '');

/** L'adresse que le toucher peut ouvrir ; `null` : pas un lien, ou une adresse refusée. */
export function sceneLinkAddress(payload: SceneStickerPayload): string | null {
  if (!templateOf(payload).startsWith(LINK_FAMILY)) return null;
  const url = slotsOf(payload)[SCENE_LINK_URL_SLOT];
  return typeof url === 'string' && isSafeSceneLinkUrl(url) ? url : null;
}

/**
 * Cette scène porte-t-elle un objet qui s'OUVRE au toucher (lien, publication, mention) ? L'hôte qui la couvre d'un
 * bouton le passe alors DESSOUS. Le fil le demande hors ligne : rien ici ne lit le DESSIN d'un lien (`link-face.ts`).
 */
export const sceneHasOpenings = (scene: CanvasScene): boolean =>
  scene.objects.some(({ kind, payload }) => (kind === 'sticker' ? sceneLinkAddress(payload) !== null : kind === 'text' && sceneMentionOf(payload) !== null));
