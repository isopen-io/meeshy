import { currentOwnerCredential } from '@/lib/api/client';

import { idbDeviceRecords } from './device-records';
import { createDraftPiecesStore, type DraftPiecesStore } from './draft-pieces';

/**
 * LE MAGASIN DES PIÈCES DE BROUILLON DE L'APPLICATION (#24425) — branché sur la
 * base des envois (IndexedDB) ; chargé au premier brouillon du fil et au geste
 * de déconnexion, jamais à la première peinture. N'écrit que pour le lecteur
 * CONNECTÉ : un rangement encore en vol à la déconnexion ne repose rien sous la
 * portée que la purge vient de vider.
 */
export const draftPieces: DraftPiecesStore = createDraftPiecesStore({
  records: idbDeviceRecords(),
  mayWrite: (scope) => currentOwnerCredential(scope) !== null,
});
