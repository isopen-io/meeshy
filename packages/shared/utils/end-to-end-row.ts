import { SERVER_READABLE_ENCRYPTION_MODES, normalizedEncryptionMode } from './shared-translation-eligibility.js';

/**
 * LA LIGNE EST-ELLE SCELLÉE AU SERVEUR, ET CE QU'IL ANNONCE EN CLAIR SUR ELLE
 * S'APPLIQUE-T-IL ? (#24341) — sans `zod` : le web l'importe à côté de son fil.
 *
 * Modèle de menace : serveur compromis, qui fabrique la réaction ou l'épingle
 * d'un correspondant sur un message chiffré de bout en bout. En bout en bout,
 * réagir et épingler voyagent en signaux chiffrés (#13142) et les routes en
 * clair répondent `409 E2EE_SIGNAL_CHANNEL_REQUIRED`, jugées sur le régime de
 * la CONVERSATION (`services/gateway/src/services/e2ee/e2ee-signal-channel.ts`) :
 * un `reaction:added`, un `message:pinned` ou un résumé servi qui vise une
 * telle ligne ne vient d'aucun membre.
 *
 * Miroirs : Android `EndToEndRegime.sealsRow` et `ServedSignalAdmission.applies`
 * (`apps/android/core/model`). Toute évolution touche les deux.
 */

export const END_TO_END_MODE = 'e2ee';

/** Le littéral que la passerelle persiste dans `content` d'un message qu'elle ne lit pas. */
export const END_TO_END_SEALED_CONTENT = '[Encrypted]';

export type EndToEndRowMarks = {
  readonly isEncrypted?: boolean | null | undefined;
  readonly encryptionMode?: string | null | undefined;
  readonly content?: string | null | undefined;
};

/**
 * Le mode bout en bout, ou `isEncrypted` sans mode lisible par le serveur :
 * jamais le mode seul, la passerelle sert une ligne scellée sans lui. Une
 * ligne `server` / `hybrid` reste lisible par la passerelle, qui y sert
 * légitimement réactions et épingles — sauf si son contenu est le littéral
 * scellé.
 */
export function endToEndSealsRow(row: EndToEndRowMarks): boolean {
  const mode = normalizedEncryptionMode(row.encryptionMode);
  if (mode === END_TO_END_MODE) return true;
  if (row.isEncrypted !== true) return false;
  return !SERVER_READABLE_ENCRYPTION_MODES.has(mode) || row.content === END_TO_END_SEALED_CONTENT;
}

/**
 * Une réaction ou une épingle annoncée en clair s'applique-t-elle à `row` ?
 * Jamais à une ligne scellée, ni à aucune ligne d'une conversation apprise
 * chiffrée : écrite avant l'activation, elle reçoit désormais ses gestes par
 * le canal des signaux. Une ligne encore inconnue (`null`) se juge sur la
 * conversation seule.
 */
export function servedSignalApplies(input: { readonly conversationSealed: boolean; readonly row: EndToEndRowMarks | null }): boolean {
  return !input.conversationSealed && (input.row === null || !endToEndSealsRow(input.row));
}
