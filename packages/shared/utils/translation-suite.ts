import { isSameLanguage } from './language-normalize.js';
import type { TranslationAction } from './translation-display.js';

/**
 * LA MARQUE D'UNE SUITE DE MESSAGES (lois 3 et 4, #26433) — une suite est le
 * groupe de messages consécutifs d'une même personne ; elle porte UNE marque.
 *
 * Le porteur est le dernier membre qui a une action, demandes comprises : une
 * demande que plus aucun moteur ne peut refaire, ou une langue choisie dans la
 * feuille, se dit comme le reste. La marque dit l'action du porteur, sauf quand
 * un autre membre a échoué et que rien ne court ni n'attend le réseau dans la
 * suite : elle dit alors « Réessayer », parle de ce membre et ne relance que lui.
 *
 * L'hôte remet `none` pour un message protégé, voilé, supprimé ou scellé.
 *
 * Miroirs : Swift et Kotlin `TranslationSuite` ; vecteurs communs
 * `fixtures/reading-modes/translation-suite.vectors.json`.
 */
export type TranslationSuiteMember = { readonly id: string; readonly action: TranslationAction };

export type ShownTranslationAction = Exclude<TranslationAction, { readonly action: 'none' }>;

export type TranslationSuiteMark = {
  readonly bearer: string;
  /** Le membre dont la marque parle : lui seul se relance et s'explique quand ce n'est pas le porteur. */
  readonly about: string;
  readonly action: ShownTranslationAction;
};

type ShownMember = { readonly id: string; readonly action: ShownTranslationAction };

const isShown = (member: TranslationSuiteMember): member is ShownMember => member.action.action !== 'none';
const stateOf = ({ action }: ShownMember) => (action.action === 'translate' ? action.state : null);

export function translationSuiteMark(members: readonly TranslationSuiteMember[]): TranslationSuiteMark | null {
  const shown = members.filter(isShown).reverse();
  const [bearer] = shown;
  if (bearer === undefined) return null;
  const isUnderWay = shown.some((member) => stateOf(member) === 'pending' || stateOf(member) === 'waiting');
  const about = (isUnderWay ? undefined : shown.find((member) => stateOf(member) === 'failed')) ?? bearer;
  return { bearer: bearer.id, about: about.id, action: about.action };
}

/**
 * Ce membre suit-il le toucher de la marque ? `asked` : la langue demandée, ou
 * `null` pour « Voir l'original ». Chacun prend la version que sa PROPRE action
 * propose ; l'original se rend à qui est traduit, et retire le choix de qui
 * attend encore. Un message que le lecteur sait lire ne bouge pas.
 */
export function followsTranslationSuiteTap({ action, isChosen }: { readonly action: TranslationAction; readonly isChosen: boolean }, asked: string | null): boolean {
  if (action.action === 'translate') return asked === null ? isChosen : isSameLanguage(action.language, asked);
  return action.action === 'show-original' && asked === null;
}
