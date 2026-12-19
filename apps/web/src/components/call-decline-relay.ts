/**
 * LE RELAIS DU REFUS AVEC MESSAGE — la feuille atteint le chemin d'envoi (`sendAction` : outbox, bulle optimiste,
 * file hors ligne), et un `import()` laisse dans le chunk qui l'écrit la liste de préchargement de TOUT ce que sa cible
 * atteint. Écrit dans l'écran d'appel, cet `import()` faisait grossir `call_overlay` de chaque découpage du composeur
 * (21,01 Ko au run 50466141557, sans une ligne d'appel changée). Écrit ici, la liste vit dans ce petit chunk, chargé au
 * toucher de « Message » comme la feuille elle-même.
 */
export const loadConnectedCallDeclineSheet = () =>
  import('./call-decline-entry').then((module) => ({
    default: module.ConnectedCallDeclineSheet,
  }));
