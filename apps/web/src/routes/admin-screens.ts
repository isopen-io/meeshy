import type { ComponentType } from 'react';

import { currentAdminLanguage, loadAdminInterfaceCatalog } from '@/lib/i18n-admin-catalog';

/**
 * **LE RELAIS DES ÉCRANS D'ADMINISTRATION** (#25590) — les chargeurs des écrans
 * `/adm…` et `/admin…` vivaient dans le module d'entrée, avec leurs listes de
 * préchargement : chaque lecteur les payait avant le premier pixel, et un
 * lecteur sur cent mille ouvre l'administration. Ils vivent ici, dans un chunk
 * que la table des routes charge par `import()` (`adminRelay`).
 *
 * CHACUN charge AUSSI le catalogue d'interface d'ADMINISTRATION (#6871,
 * #6834), en PARALLÈLE de son chunk d'écran : `translateAdmin` LÈVE sur un
 * catalogue non chargé. La langue chargée est celle de l'ADMINISTRATION
 * (`currentAdminLanguage`, fr · en · es · pt — les autres interfaces la lisent
 * en anglais, D-162), et `loadAdminInterfaceCatalog` charge avec elle le
 * catalogue commun de cette langue, que le cadre lit aussi.
 * `admin-catalog-loading.test.ts` garde cette discipline.
 */
type AdminScreenModule = { readonly default: ComponentType };

const ADMIN_SCREENS = {
  'admin': () => import('@/routes/admin'),
  'admin-agent': () => import('@/routes/admin-agent'),
  'admin-analytics': () => import('@/routes/admin-analytics'),
  'admin-anonymous': () => import('@/routes/admin-anonymous'),
  'admin-anonymous-one': () => import('@/routes/admin-anonymous-one'),
  'admin-audit': () => import('@/routes/admin-audit'),
  'admin-broadcast': () => import('@/routes/admin-broadcast'),
  'admin-broadcasts': () => import('@/routes/admin-broadcasts'),
  'admin-communities': () => import('@/routes/admin-communities'),
  'admin-community': () => import('@/routes/admin-community'),
  'admin-conversation': () => import('@/routes/admin-conversation'),
  'admin-conversations': () => import('@/routes/admin-conversations'),
  'admin-engagement-scale': () => import('@/routes/admin-engagement-scale'),
  'admin-invitation': () => import('@/routes/admin-invitation'),
  'admin-invitations': () => import('@/routes/admin-invitations'),
  'admin-languages': () => import('@/routes/admin-languages'),
  'admin-monitoring': () => import('@/routes/admin-monitoring'),
  'admin-operations': () => import('@/routes/admin-operations'),
  'admin-post': () => import('@/routes/admin-post'),
  'admin-posts': () => import('@/routes/admin-posts'),
  'admin-ranking': () => import('@/routes/admin-ranking'),
  'admin-report': () => import('@/routes/admin-report'),
  'admin-reports': () => import('@/routes/admin-reports'),
  'admin-settings': () => import('@/routes/admin-settings'),
  'admin-share-link': () => import('@/routes/admin-share-link'),
  'admin-share-links': () => import('@/routes/admin-share-links'),
  'admin-tracking-link': () => import('@/routes/admin-tracking-link'),
  'admin-tracking-links': () => import('@/routes/admin-tracking-links'),
  'admin-user': () => import('@/routes/admin-user'),
  'admin-users': () => import('@/routes/admin-users'),
} satisfies Record<string, () => Promise<AdminScreenModule>>;

export type AdminScreenName = keyof typeof ADMIN_SCREENS;

export const ADMIN_SCREEN_NAMES = Object.keys(ADMIN_SCREENS) as readonly AdminScreenName[];

export const loadAdminScreen = (name: AdminScreenName): Promise<AdminScreenModule> =>
  Promise.all([ADMIN_SCREENS[name](), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
