import type { AuthorStoryRing } from './author-story-ring';

/**
 * **LE TOUCHER ET L'APPUI LONG DE L'AVATAR DU HÉROS** (#24836, miroir iOS
 * `ProfileHeroAvatarGestures.resolve`, #24679) — le héros d'une fiche
 * d'autrui. Toucher ouvre d'abord ce qui reste à voir de ses stories ; la
 * photo de profil ne s'ouvre au toucher qu'une fois ses stories vues.
 * L'appui long suit la loi de tous les avatars : stories, photo, écrire —
 * jamais « Voir le profil », on y est déjà, ni « Écrire » depuis la
 * conversation directe avec elle. Identité grisée (fiche bloquée) : rien
 * ne s'ouvre.
 *
 * Une fonction pure, parce que la règle se teste sans DOM ni réseau : le
 * héros ne fait qu'exécuter ce qu'elle dit.
 */
export type ProfileHeroAvatarGesture = 'story' | 'photo' | 'write';

export function resolveProfileHeroAvatarGestures(params: {
  readonly hasPhoto: boolean;
  readonly storyRing?: AuthorStoryRing | undefined;
  readonly hasStoryAction?: boolean | undefined;
  readonly isMuted: boolean;
  readonly canWrite?: boolean | undefined;
  readonly isDirect?: boolean | undefined;
}): { readonly tap: ProfileHeroAvatarGesture | null; readonly menu: readonly ProfileHeroAvatarGesture[] } {
  if (params.isMuted) return { tap: null, menu: [] };
  const offersStory = params.hasStoryAction !== false && params.storyRing !== undefined && params.storyRing.entryStoryId !== '';
  const tap: ProfileHeroAvatarGesture | null = offersStory && params.storyRing?.unseen === true ? 'story' : params.hasPhoto ? 'photo' : null;
  const menu: ProfileHeroAvatarGesture[] = [];
  if (offersStory) menu.push('story');
  if (params.hasPhoto) menu.push('photo');
  if (params.canWrite === true && params.isDirect !== true) menu.push('write');
  return { tap, menu };
}
