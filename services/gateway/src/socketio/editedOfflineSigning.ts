import { offlineSignedPayload, type OfflineSignedDecision } from './offlineSignedPayload';
import type { ReaderSignedPlan } from './readerSignedDelivery';
import type { PlanOutcome } from './planOutcome';
import { sealedQuoteReaders, sealedQuoteVariant, type SealedQuoteAudience } from './quotedEphemeralAudience';

/**
 * **Ce que la FILE fait d'une ÉDITION dont une pièce se lit PAR LECTEUR**
 * (#19939).
 *
 * `handleMessageEdit` calcule un plan signé et le remet à `emitEditedToReaders` :
 * chaque lecteur CONNECTÉ reçoit un `fileUrl` / `thumbnailUrl` signés pour SA
 * ligne `Participant` (#9646). L'enfilage hors ligne, quarante lignes plus bas,
 * posait la charge GÉNÉRIQUE — non signée — et n'interrogeait pas
 * `PLAN_UNAVAILABLE`.
 *
 * La file est pourtant le canal le PLUS exposé des deux : son entrée vit jusqu'à
 * 48 h (`DELIVERY_QUEUE_TTL_SECONDS`), donc elle SURVIT à la fenêtre pendant
 * laquelle la protection d'une pièce peut changer. `offlineSignedPayload`
 * (#18619) énonce la règle ; elle avait quatre consommateurs, et aucun transport
 * d'édition.
 *
 * ─── Les DEUX autres raisons de ne rien enfiler, rapatriées ici ──────────────
 *
 * Elles vivaient en commentaire au site d'appel, dans `handleMessageEdit`, et
 * c'est le site qui décide le MOINS de ce qu'elles disent :
 *
 * - **l'EXCLUSION** (`excludedQueueKeys`) — sans elle, le texte d'un message
 *   hors du plancher d'historique d'un invité l'attendait dans Redis sous SA
 *   clé, pendant 48 h, alors qu'aucune route ne le lui sert ;
 * - **`'unknown'`** — quand la loi de lecture ne conclut pas, rien n'entre : on
 *   ne sait NI qui est bloqué, NI qui est autorisé, et un contenu persisté deux
 *   jours chez qui n'y a pas droit coûte plus qu'une remise perdue dont la base
 *   garde la vérité.
 *
 * Les trois raisons gouvernent la MÊME décision — enfiler ou non — et elles se
 * lisent donc ensemble, là où la décision se prend.
 *
 * ─── Pourquoi `PLAN_UNAVAILABLE` ferme les DEUX canaux ───────────────────────
 *
 * `planOutcome.ts` l'écrit pour la diffusion : « l'adresse nue d'une pièce
 * peut-être protégée partirait à toute la room ». **La phrase vaut mot pour mot
 * d'une entrée adressée à un destinataire NOMMÉ** — ce qui disqualifie une
 * diffusion n'est pas l'audience, c'est de remettre une adresse dont on ne sait
 * pas si elle est protégée. Ce qu'on perd est une REMISE, que la relecture du
 * fil sert de toute façon sous les mêmes lois (`signReaderAttachmentsIn`).
 *
 * ─── La citation se retire AVANT la signature (#26094) ───────────────────────
 *
 * La base d'un lecteur dépend de sa clé dès que ce que l'édition cite est échu
 * ou masqué pour lui (`sealedQuoteVariant`) : signer d'abord laisserait une
 * adresse valide sur ce qu'on vient de retirer. Un résumé d'appel ne cite rien.
 */
export function offlineSignedEdit(params: {
  readonly plan: PlanOutcome<ReaderSignedPlan>;
  readonly payload: object;
  readonly quote: SealedQuoteAudience;
}): OfflineSignedDecision {
  const { quote } = params;
  return offlineSignedPayload({
    plan: params.plan,
    base: (queueKey) => sealedQuoteVariant(quote, queueKey, params.payload) as Record<string, unknown>,
    basePerReader: sealedQuoteReaders(quote).size > 0,
  });
}

/**
 * Les champs que la décision ajoute à l'enfilage — UN seul hook par lecteur,
 * composé par la décision, jamais deux qui s'excluraient au site d'appel.
 */
export function queueSigningFields(
  decision: OfflineSignedDecision,
): { resolvePayloadForReader?: (queueKey: string, participantId: string) => Record<string, unknown> } {
  return decision.kind === 'per-reader' ? { resolvePayloadForReader: decision.resolve } : {};
}
