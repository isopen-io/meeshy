/**
 * LA LOI DU DÉCLENCHEMENT des réponses suggérées (#22902) : suggérer peu, et se taire
 * pour une raison NOMMÉE. Elle ne dépend d'aucun moteur : le plancher et les modèles du
 * système se taisent dans les mêmes situations, ce que les vecteurs
 * `fixtures/suggested-replies/plan.vectors.json` prouvent sur les trois plateformes.
 *
 * Elle se tait, dans cet ordre, quand : la fonction est coupée ; la conversation est en
 * lecture seule ; le fil est vide ; le dernier élément est un événement système ou le
 * mien ; il est supprimé ou expiré ; il est chiffré et illisible ici ; il est protégé et
 * pas encore ouvert par ce lecteur ; il n'est pas à l'écran ; le composer n'est pas
 * vide ; on ignore la langue du lecteur ; il touche un sujet sensible ; le groupe est
 * trop grand, ou le message ne s'adresse pas au lecteur (ni mention, ni réponse, ni
 * question).
 *
 * Sinon elle rend l'ancre, la langue où l'on propose d'écrire (le rang 1 du Prisme du
 * lecteur, D1 #22883), la situation reconnue, le plancher (vide si la langue n'est pas
 * au catalogue) et le contexte que recevra un modèle.
 */
import type {
  SuggestedRepliesPlan,
  SuggestedRepliesPlanInput,
  SuggestedReply,
  SuggestedReplySituation,
} from '../../types/suggested-replies.js';
import { SUGGESTED_REPLY_LIMITS, SUGGESTED_REPLY_PHRASES, isSuggestedReplyLanguage } from './catalog.js';
import {
  buildSuggestedReplyContext,
  isSuggestedReplyItemAdmitted,
  isSuggestedReplyItemExpired,
} from './context.js';
import { classifySuggestedReplySituation, isSuggestedReplySensitive } from './situation.js';
import { suggestedReplyBaseLanguage } from './text.js';

const QUESTIONS: ReadonlySet<SuggestedReplySituation> = new Set([
  'how-are-you',
  'time-question',
  'invitation',
  'place-question',
  'open-question',
  'yes-no-question',
]);

/** Les trois phrases du plancher pour une situation, dans la langue demandée, ou rien. */
export const suggestedReplyFloor = (
  situation: SuggestedReplySituation | null,
  language: string | null,
): readonly SuggestedReply[] => {
  const base = suggestedReplyBaseLanguage(language);
  if (situation === null || !isSuggestedReplyLanguage(base)) return [];
  return SUGGESTED_REPLY_PHRASES[situation][base].map(([stance, text]) => ({ stance, text }));
};

export const planSuggestedReplies = (input: SuggestedRepliesPlanInput): SuggestedRepliesPlan => {
  if (!input.enabled) return { kind: 'silent', reason: 'disabled' };
  if (input.readOnly) return { kind: 'silent', reason: 'read-only' };
  const last = input.items[input.items.length - 1];
  if (!last) return { kind: 'silent', reason: 'empty-thread' };
  if (last.role === 'system') return { kind: 'silent', reason: 'last-is-system' };
  if (last.role === 'me') return { kind: 'silent', reason: 'last-is-mine' };
  if (last.deleted === true || isSuggestedReplyItemExpired(last, input.now)) {
    return { kind: 'silent', reason: 'last-unavailable' };
  }
  if (last.endToEnd === true && !(input.witness.decrypted ?? []).includes(last.id)) {
    return { kind: 'silent', reason: 'last-unreadable-e2ee' };
  }
  if (!isSuggestedReplyItemAdmitted(last, input.witness, input.now)) {
    return { kind: 'silent', reason: 'last-unopened-protected' };
  }
  if (!input.anchorDisplayed) return { kind: 'silent', reason: 'anchor-not-displayed' };
  if (!input.composerEmpty) return { kind: 'silent', reason: 'composer-not-empty' };
  const replyLanguage = suggestedReplyBaseLanguage(input.readerLanguage);
  if (replyLanguage === null) return { kind: 'silent', reason: 'no-language' };
  if (isSuggestedReplySensitive(last.text)) return { kind: 'silent', reason: 'sensitive-topic' };

  const situation = classifySuggestedReplySituation({
    text: last.text ?? null,
    kind: last.kind ?? 'text',
    language: last.language ?? replyLanguage,
  });

  if (input.isGroup) {
    if ((input.activeMembers ?? 0) > SUGGESTED_REPLY_LIMITS.groupMembers) {
      return { kind: 'silent', reason: 'group-too-large' };
    }
    const asked = situation !== null && QUESTIONS.has(situation);
    if (last.addressesMe !== true && !asked) return { kind: 'silent', reason: 'group-not-addressed' };
  }

  return {
    kind: 'suggest',
    anchorId: last.id,
    replyLanguage,
    situation,
    floor: suggestedReplyFloor(situation, replyLanguage),
    context: buildSuggestedReplyContext({ items: input.items, witness: input.witness, now: input.now }),
  };
};
