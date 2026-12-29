/**
 * CE QU'EST UN EMOJI, pour refuser un prénom ou un nom qui en porte (#6331).
 *
 * UN SEUL SITE, lu des deux côtés du fil : la passerelle l'applique dans
 * `updateUserProfileSchema` (`validation-user.ts`), le web avant d'envoyer
 * (`apps/web/src/lib/api/profile.ts`). Module sans dépendance, pour que le
 * client le lise sans embarquer `validation.ts` et son `zod` complet.
 */
export const EMOJI_REGEX = /[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE00}-\u{FE0F}\u{1F1E6}-\u{1F1FF}]/u;

export function containsEmoji(text: string): boolean {
  return EMOJI_REGEX.test(text);
}
