import { useStore } from 'zustand/react';

import { currentInterfaceLanguage } from '@/lib/interface-language';
import { closeSendSheet, sendSheetStore, type SendSheetRequest } from '@/lib/send/send-sheet-store';
import { appContentFirst } from '@/lib/view/content-first';
import { chunkView } from '@/lib/view/retryable-chunk';
import { OptionalChunk } from '@/components/optional-chunk';

/**
 * L'HÔTE DE LA FEUILLE D'ENVOI (#8884) — monté UNE fois par la coquille : toute
 * entrée (menu d'un message, visionneuse, publication, image venue d'ailleurs)
 * appelle `openSendSheet(...)` et ne monte jamais sa propre feuille.
 *
 * **La feuille ne coûte rien à la première peinture** : ce module ne porte que
 * l'abonnement au magasin. La feuille, sa géographie (`send-sheet.css`), ses
 * glyphes et son catalogue arrivent au PREMIER appel, en parallèle — comme la
 * bannière de mise à jour de `shell.tsx`, sans préchargement : on ne partage
 * qu'en ligne, quand le réseau répond.
 */
const loadSheet = () =>
  Promise.all([
    import('./send-sheet-screen'),
    import('@/lib/i18n-send-sheet-catalog').then(({ loadSendSheetCatalog }) => loadSendSheetCatalog(currentInterfaceLanguage())),
  ]).then(([module]) => ({ default: module.SendSheetScreen }));

const LazySendSheet = chunkView(loadSheet);

/* LA FILE D'ENVOI DURABLE (#10948) et son toast : chargés APRÈS la première peinture, par UNE seule frontière dynamique —
   chaque `import()` de l'entrée y paie sa liste de dépendances (#10974). Au lancement, la file relit ce qui n'était pas
   parti (IndexedDB) et le rejoue ; une file vide ne charge aucun port réseau. */
const LazySendQueue = chunkView(() =>
  appContentFirst.shown.then(() => import('./send-toast-host')).then(({ SendToastHost, startSendQueue, startOutboxDurability }) => {
    startSendQueue();
    /* Les envois du fil posés hors ligne (#14698) : relus et rejoués par la même frontière. */
    startOutboxDurability();
    return { default: SendToastHost };
  }),
);

/** Une identité par DEMANDE : une seconde demande remonte une feuille neuve
 * (sélection, légende et envoi en cours ne passent pas d'un contenu à l'autre). */
const ids = new WeakMap<SendSheetRequest, number>();
let nextId = 0;
const idOf = (request: SendSheetRequest): number => {
  const known = ids.get(request);
  if (known !== undefined) return known;
  nextId += 1;
  ids.set(request, nextId);
  return nextId;
};

export function SendSheetHost({ queue = true }: { readonly queue?: boolean } = {}) {
  const request = useStore(sendSheetStore, (state) => state.request);
  /* Ne ferme que SA demande : une feuille remplacée qui se ferme n'efface pas la suivante. */
  const onClose = () => {
    if (request !== null && sendSheetStore.getState().request === request) closeSendSheet();
  };
  return (
    <>
      {queue ? (
        <OptionalChunk>
          <LazySendQueue />
        </OptionalChunk>
      ) : null}
      {request === null ? null : (
        <OptionalChunk>
          <LazySendSheet key={idOf(request)} request={request} onClose={onClose} />
        </OptionalChunk>
      )}
    </>
  );
}
