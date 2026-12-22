import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * CE QUE LA PASTILLE QUALIFIE (#7141). « Afficher le message dans sa langue
 * d'origine » sur un commentaire serait traduit et FAUX : le vocabulaire fait
 * partie de la justesse, pas de la décoration. Trois sujets, neuf clés plates —
 * l'accord (« traduit » / « traduite ») ne se paramètre pas d'une langue à
 * l'autre.
 */
export type PrismSubject = 'message' | 'comment' | 'post';

/* Des tables FERMÉES (`Record<PrismSubject, …>`) plutôt qu'une clé composée :
   un sujet de plus fait rougir `tsc` ICI, au lieu de rendre une clé absente que
   le catalogue servirait telle quelle. */
export const TRANSLATED_KEY = {
  message: 'prism.translated.message',
  comment: 'prism.translated.comment',
  post: 'prism.translated.post',
} as const satisfies Record<PrismSubject, string>;

const SHOW_KEY = {
  message: 'prism.original.show.message',
  comment: 'prism.original.show.comment',
  post: 'prism.original.show.post',
} as const satisfies Record<PrismSubject, string>;

const HIDE_KEY = {
  message: 'prism.original.hide.message',
  comment: 'prism.original.hide.comment',
  post: 'prism.original.hide.post',
} as const satisfies Record<PrismSubject, string>;

export function prismToggleLabel(language: InterfaceLanguage, subject: PrismSubject, originalShown: boolean): string {
  return translate(language, (originalShown ? HIDE_KEY : SHOW_KEY)[subject]);
}
