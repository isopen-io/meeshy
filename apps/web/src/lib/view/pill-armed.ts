import { createStore } from 'zustand/vanilla';

/**
 * CE QUI ARME LA PASTILLE, EN BOOLÉENS — chacun tenu par son magasin, chargé après la première peinture : la file des
 * annonces (`sync-pill-announcements.ts`, #14147), la file d'envoi (`outbox-store.ts`), la frappe (`typing-store.ts`,
 * #25339). Tant qu'un magasin n'est pas chargé, il n'a rien à dire. L'entrée lit ces trois-là et ne porte aucun magasin.
 */
export const pillAnnouncementArmed = createStore<boolean>(() => false);
export const pillSendingArmed = createStore<boolean>(() => false);
/* La loi décidera si la pastille dit la frappe (destination, conversation ouverte, réglages) ; ici, seule la matière compte. */
export const pillTypingArmed = createStore<boolean>(() => false);
