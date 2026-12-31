/**
 * UNE PIÈCE SUPPRIMÉE NE LAISSE AUCUN DÉBUT DE FICHIER (#26838). Le rangement se charge à la demande : une suppression reçue ne
 * pèse pas sur le premier affichage. Meilleur effort : ce qui échappe ici part au refus du serveur (404), ou avec le temps.
 */
export const forgetInterruptedPieces = (mediaIds: readonly string[]): void => {
  if (mediaIds.length === 0 || typeof indexedDB === 'undefined') return;
  void import('./interrupted-downloads').then(
    ({ interruptedDownloads }) => interruptedDownloads().forgetPieces(mediaIds),
    () => undefined,
  );
};
