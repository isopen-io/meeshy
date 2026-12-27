import { isDisplayGateOpen, translationDisplayGate, type TranslationDisplayGateInput } from '@meeshy/shared/utils/translation-display-gate';

import { limitPrism } from '@/lib/api/prism';

/**
 * LA PORTE D'AFFICHAGE, À LA FORME DU WEB (#26314) — la loi partagée
 * `translation-display-gate` dit ce qu'un écran a le droit de montrer sans
 * geste ; ici la liste est annotée de ce qu'elle laisse passer, que `served`
 * relit au moment de choisir. Le Prisme du lecteur (`useReaderLanguages`) reste
 * entier : il sert à proposer des langues et à composer.
 */
export function displayPrism(input: TranslationDisplayGateInput): readonly string[] {
  const gate = translationDisplayGate(input);
  return gate.rules === null ? gate.languages : limitPrism(gate.languages, (content) => isDisplayGateOpen(gate, content));
}
