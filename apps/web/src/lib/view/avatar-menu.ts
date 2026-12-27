import type { AuthorStoryRing } from './author-story-ring';

/**
 * **LE MENU D'UN AVATAR** (#7828, #24836) — ce que propose l'appui long sur
 * l'identité d'une personne. Miroir `AvatarPersonMenuLaw.doors` (iOS #24911) :
 * stories, photo, profil, écrire — dans cet ordre — puis les entrées de
 * l'hôte, ici « Détails de la conversation ».
 *
 * Chaque entrée n'existe que si elle a un EFFET (loi 4) : sans pseudo, pas de
 * profil (`/u/` n'est pas une adresse) ni d'écriture ; sans anneau, pas de
 * story ; sans photo servie, pas de photo ; en conversation directe ou sur
 * son propre avatar, « écrire » se tait (on y est déjà, ou c'est soi) ; sans
 * porte « écrire » de l'hôte (`hasWriteDoor: false`), « écrire » se tait
 * aussi — une entrée dont le gestionnaire est absent ne fait que refermer le
 * menu ; sa fiche déjà à l'écran, « Voir le profil » se tait. Une liste vide veut dire
 * « pas de menu » — l'appui long retombe alors sur l'hôte parent.
 *
 * Le TOUCHER reste la loi de `identityTarget` : le menu ajoute des chemins, il
 * n'en déplace aucun.
 */
export type AvatarMenuEntry =
  | { readonly kind: 'story'; readonly post: string }
  | { readonly kind: 'photo' }
  | { readonly kind: 'profile'; readonly username: string }
  | { readonly kind: 'write' }
  | { readonly kind: 'details' };

export function avatarMenuEntries(params: {
  readonly username?: string | null | undefined;
  readonly storyRing?: AuthorStoryRing | undefined;
  readonly hasPhoto?: boolean | undefined;
  readonly details: boolean;
  readonly isDirect?: boolean | undefined;
  readonly isSelf?: boolean | undefined;
  readonly profileShown?: boolean | undefined;
  /** L'hôte fournit un gestionnaire « écrire » (`onWrite`) : `false` quand il
   * n'en a pas — l'entrée se tait au lieu de refermer le menu sur un geste mort.
   * Absent : l'hôte l'assume (les hôtes sans porte le disent explicitement). */
  readonly hasWriteDoor?: boolean | undefined;
}): readonly AvatarMenuEntry[] {
  const username = typeof params.username === 'string' && params.username !== '' ? params.username : undefined;
  const post = params.storyRing?.entryStoryId;
  return [
    ...(post === undefined || post === '' ? [] : [{ kind: 'story', post } as const]),
    ...(params.hasPhoto === true ? [{ kind: 'photo' } as const] : []),
    ...(username === undefined || params.profileShown === true ? [] : [{ kind: 'profile', username } as const]),
    ...(username === undefined || params.isDirect === true || params.isSelf === true || params.hasWriteDoor === false ? [] : [{ kind: 'write' } as const]),
    ...(params.details ? [{ kind: 'details' } as const] : []),
  ];
}
