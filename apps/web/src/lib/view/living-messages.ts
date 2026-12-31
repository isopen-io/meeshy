import { EPHEMERAL_BURN_FULL_MS } from '@meeshy/shared/utils/ephemeral-burn-duration';
import type { EphemeralDeadline } from '@meeshy/shared/utils/ephemeral-deadline';

import type { Message } from '@/lib/api/types';

import { deadlineThroughQuotes, lookupOf } from './quote-cascade';

/**
 * **LA LOI D'UN ÉPHÉMÈRE PARTI, SANS SES CROCHETS** (#7468, #8900) — le cache persisté la lit au démarrage
 * (`lib/api/ephemeral-cache.ts`), donc dans la première peinture. Les crochets, les minuteries et l'annonce de la
 * combustion ne servent qu'au fil : ils restent dans `ephemeral-destruction.ts` et `ephemeral-gone.ts`.
 */

/**
 * La fenêtre de la LOI (#17938, #18556) — `EPHEMERAL_BURN_FULL_MS`, partagée
 * avec iOS et Android. La phase pure la lit telle quelle : c'est la borne
 * haute, celle d'une combustion complète.
 */
export const DESTRUCTION_MS = EPHEMERAL_BURN_FULL_MS;

export type DestructionPhase = 'visible' | 'destroying' | 'gone';

/**
 * LA PHASE D'UNE RANGÉE ÉPHÉMÈRE — pure, et **sans état**, ce qui n'est pas un
 * détail de style : c'est ce qui ferme la course.
 *
 * Entre l'instant de l'échéance et le tic suivant de l'horloge partagée,
 * l'écran peut se rendre pour une raison étrangère — une frappe, un
 * défilement qui bouge le virtualiseur. Si la phase se lisait d'un ensemble
 * alimenté par le seul rappel du chrome, ce rendu-là couperait la rangée net,
 * sans effet, exactement le défaut qu'on corrige. En comparant l'échéance à
 * MAINTENANT, la fenêtre répond « en destruction » quel que soit celui qui
 * demande, et sans que personne ait eu à l'annoncer.
 *
 * L'ordre des trois causes porte chacune sa raison :
 * 1. `expired` — le retrait a DÉJÀ eu lieu, il n'y a plus de sujet ;
 * 2. `destroying` — une annonce (`message:expired`) peut précéder l'échéance
 *    que le client a calculée : horloges qui dérivent, destruction anticipée
 *    côté serveur. L'annonce gagne sur l'arithmétique, sinon la rangée
 *    partirait sans effet par le chemin qui deviendra le plus fréquent ;
 * 3. la fenêtre — et passée la fenêtre, `gone` : **on n'assiste pas à une
 *    destruction passée.** Un fil rouvert des heures plus tard ne rejoue pas
 *    la combustion de chaque éphémère échu ; ce serait raconter un fait auquel
 *    le lecteur n'était pas.
 */
export function destructionPhaseOf(input: {
  readonly deadline: EphemeralDeadline;
  readonly now: number;
  readonly destroying: boolean;
  readonly expired: boolean;
}): DestructionPhase {
  if (input.expired) return 'gone';
  if (input.destroying) return 'destroying';
  if (input.deadline.state !== 'scheduled') return 'visible';
  const since = input.now - input.deadline.expiresAtMs;
  if (since < 0) return 'visible';
  return since < DESTRUCTION_MS ? 'destroying' : 'gone';
}

export type LivingInput<M extends Message> = {
  readonly messages: readonly M[];
  readonly isMine: (message: Message) => boolean;
  readonly now: number;
  readonly destroyingIds: ReadonlySet<string>;
};

/**
 * Le fil SANS ses rangées parties — la MÊME identité quand rien ne part : le
 * `useMemo` de `place()` et le `memo` des rangées tiennent. Une réponse part
 * avec ce qu'elle cite (#10433) : chaque maillon se lit dans ce même fil.
 */
export function livingMessages<M extends Message>(
  input: LivingInput<M> & { readonly expiredIds: ReadonlySet<string>; readonly lookup?: ReadonlyMap<string, Message> },
): readonly M[] {
  const lookup = input.lookup ?? lookupOf(input.messages);
  const gone = (message: M): boolean =>
    destructionPhaseOf({
      deadline: deadlineThroughQuotes(message, { isMine: input.isMine, now: input.now, lookup }),
      now: input.now,
      destroying: input.destroyingIds.has(message.id),
      expired: input.expiredIds.has(message.id),
    }) === 'gone';
  return input.messages.some(gone) ? input.messages.filter((message) => !gone(message)) : input.messages;
}
