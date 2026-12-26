import { unsetOrNull } from '../../utils/prisma-unset';

// A MongoDB ObjectId hex string is chronologically sortable only to the SECOND
// (leading 4 bytes = creation timestamp); its next 5 bytes are per-process
// random. Two messages created in the same second on DIFFERENT gateway
// processes therefore sort by string in an order unrelated to real recency, so
// the cursor-advance freshness guard orders by the message's `createdAt`
// (millisecond precision) instead — see `buildCursorFreshnessGuard`. Only
// applied when the candidate id looks like a real ObjectId — non-conforming ids
// (tests, legacy data) skip the guard so behavior is unchanged for callers that
// don't use ObjectIds (matches the field's pre-atomic-guard behavior).
export const OBJECT_ID_RE = /^[0-9a-f]{24}$/i;

export type CursorIdField = "lastDeliveredMessageId" | "lastReadMessageId";
type CursorCreatedAtField =
  | "lastDeliveredMessageCreatedAt"
  | "lastReadMessageCreatedAt";

export const CREATED_AT_FIELD_FOR: Record<CursorIdField, CursorCreatedAtField> = {
  lastDeliveredMessageId: "lastDeliveredMessageCreatedAt",
  lastReadMessageId: "lastReadMessageCreatedAt",
};

/**
 * Builds the `OR` half of the cursor-advance `updateMany` WHERE — the atomic
 * freshness guard that decides whether an incoming receipt is newer than what
 * the cursor already records. Ordering is by the message's `createdAt`, NOT its
 * ObjectId hex order (which is only second-accurate and diverges across gateway
 * processes; see `OBJECT_ID_RE`).
 *
 * « Rien d'enregistré » s'écrit `unsetOrNull`, jamais `{ champ: null }`.
 * `_advanceCursor` CRÉE la ligne de curseur avec les seules colonnes de la
 * moitié qu'il avance : un curseur né d'un accusé de REMISE n'a aucune clé
 * `lastReadMessageId` ni `lastReadMessageCreatedAt`, et sur MongoDB une égalité
 * à `null` n'apparie pas une colonne ABSENTE (`utils/prisma-unset.ts`). Les
 * trois branches manquaient alors toutes les trois — la troisième aussi, un
 * `lt` n'appariant jamais une absence — et l'avance de lecture était rejetée
 * comme PÉRIMÉE sur un curseur qui n'avait jamais rien lu : `lastReadMessageId`
 * restait vide et le badge ne retombait pas (#7345, mesuré sur staging).
 *
 * Returns `null` when no guard applies (the caller then matches on
 * participant+conversation alone):
 *   - non-ObjectId ids (tests / legacy data), preserving the historical
 *     pre-guard behavior;
 *   - an ObjectId whose message could not be resolved to a `createdAt`, which
 *     falls back to the historical ObjectId-order guard rather than dropping it.
 */
export function buildCursorFreshnessGuard(params: {
  idField: CursorIdField;
  createdAtField: CursorCreatedAtField;
  messageId: string;
  messageCreatedAt: Date | null;
}): { OR: Array<Record<string, unknown>> } | null {
  const { idField, createdAtField, messageId, messageCreatedAt } = params;
  if (!OBJECT_ID_RE.test(messageId)) return null;

  if (!messageCreatedAt) {
    return { OR: [unsetOrNull(idField), { [idField]: { lt: messageId } }] };
  }

  return {
    OR: [
      // Brand-new cursor: nothing recorded yet.
      { AND: [unsetOrNull(createdAtField), unsetOrNull(idField)] },
      // Legacy cursor written before createdAt was tracked: fall back to the
      // ObjectId order it was recorded under, until this advance upgrades it.
      { AND: [unsetOrNull(createdAtField), { [idField]: { lt: messageId } }] },
      // The recorded message is strictly older (correct to the millisecond). A
      // same-instant sibling from another process is left for the next later
      // receipt to carry — a transient stall, never a rollback.
      { [createdAtField]: { lt: messageCreatedAt } },
    ],
  };
}

/**
 * La même garde pour la REMISE, en filtre MongoDB : une commande brute juge et écrit chaque curseur d'un seul geste, là
 * où l'`updateMany` de Prisma relit puis écrit tout le lot dans une transaction (#26466). `null` y apparie l'absence.
 */
export const deliveredCursorBehind = (messageId: string, createdAt: Date) => ({
  $or: [
    { lastDeliveredMessageCreatedAt: null, $or: [{ lastDeliveredMessageId: null }, { lastDeliveredMessageId: { $lt: { $oid: messageId } } }] },
    { lastDeliveredMessageCreatedAt: { $lt: { $date: createdAt.toISOString() } } },
  ],
});
