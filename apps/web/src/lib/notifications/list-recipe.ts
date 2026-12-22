import type { NotificationCategory } from './categories';

/**
 * **LA CLOCHE SUIT LE KIT** (#25786) — miroir de `NotificationListRecipe`
 * (`packages/MeeshySDK/Sources/MeeshyUI/Notifications/NotificationListRecipe.swift`,
 * #25399). Ce que la vue montre se décide ici : le compte des non lues se lit
 * SUR la puce « Non lues », une seule place à l'écran, et une cloche vide a
 * toujours une sortie.
 */

export type NotificationEmptyExit = 'showAll' | 'refresh';

/** La puce « Non lues » seule, et seulement quand il reste une non lue. */
export const notificationChipCount = (category: NotificationCategory, unread: number): number | null =>
  category === 'unread' && unread > 0 ? unread : null;

/** Revenir à « Toutes » depuis un filtre, actualiser quand « Toutes » est vide. */
export const notificationEmptyExit = (category: NotificationCategory): NotificationEmptyExit => (category === 'all' ? 'refresh' : 'showAll');
