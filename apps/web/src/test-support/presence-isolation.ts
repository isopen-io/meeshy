import { afterEach } from 'bun:test';

import { presenceStore } from '@/lib/api/presence-store';

/**
 * LA PRÉSENCE VIVANTE NE TRAVERSE PAS LES TÉMOINS (#18644) — jumelle de
 * `end-to-end-regime-isolation.ts`, pour le même genre de singleton et le même
 * genre de rouge.
 *
 * `presenceStore` est un magasin de MODULE, et `usePresence` lui donne la
 * PRIORITÉ sur la charge servie (`livePresenceOf(state, key, now) ??
 * presenceOf(participant, now)`, #10571 — la règle est voulue). Une entrée
 * laissée en ligne par un fichier fait donc mentir, dans un fichier SUIVANT,
 * tout témoin qui sert le même identifiant hors ligne : `bun test` joue les
 * 2 520 fichiers dans UN SEUL processus.
 *
 * Ce qui rend la fuite coûteuse, c'est qu'elle dépend de la CHARGE, pas d'un
 * fichier fautif : les deux moitiés de `src/components` passent séparément et
 * le tout échoue. Mesuré au cycle 163 — ajouter DEUX témoins `expect(1).toBe(1)`
 * dans `src/lib/api/socket.test.ts` suffisait à faire rougir
 * `focal-row.test.tsx` et `lens-row.test.tsx`, que le lot ne touchait pas.
 *
 * **L'isolation ne peut donc pas rester à la discipline de chaque fichier.**
 * Quatre des cinq écrivains nettoyaient déjà chez eux, et c'était sans effet
 * sur le symptôme : il suffit du cinquième, ou d'un futur. Le nettoyage est ici
 * pour que le prochain lot qui ajoute un témoin n'ait pas à payer une CI rouge
 * qu'il n'a pas causée.
 */
/**
 * UN ABONNÉ LAISSÉ MONTÉ NE FAIT PAS TOMBER LE TÉMOIN SUIVANT (#21424).
 *
 * `clear()` (zustand) pose l'état d'abord, puis notifie ses abonnés — la carte
 * est donc déjà vidée même si un abonné réagit mal à la notification. Un
 * composant qu'un fichier précédent a laissé monté (son `unmount()` n'a pas
 * désabonné `usePresence`, ou le DOM global happy-dom qu'il utilisait a déjà
 * été désenregistré par ce fichier) lève alors `window.event` au cœur de
 * React (`resolveUpdatePriority`) : mesuré en CI le 2026-12-03, 1367 témoins
 * rouges en cascade dans le job « Tests · web », sur un dépôt par ailleurs
 * vert. Cette garde est un filet, pas un correctif de la fuite elle-même —
 * elle empêche l'abonné fautif d'emporter tous les témoins qui le suivent.
 */
export function clearLeakedPresence(): void {
  try {
    presenceStore.getState().clear();
  } catch {
    return;
  }
}

afterEach(clearLeakedPresence);
