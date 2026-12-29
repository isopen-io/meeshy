import type { CanvasScene } from './document';
import { sceneLinkAddress } from './link-face';
import { sceneMentionOf } from './scene-mention';

/** Cette scène porte-t-elle un objet qui s'OUVRE au toucher (lien, publication, mention) ? L'hôte qui la couvre d'un bouton le passe alors DESSOUS. */
export const sceneHasOpenings = (scene: CanvasScene): boolean =>
  scene.objects.some(({ kind, payload }) => (kind === 'sticker' ? sceneLinkAddress(payload) !== null : kind === 'text' && sceneMentionOf(payload) !== null));
