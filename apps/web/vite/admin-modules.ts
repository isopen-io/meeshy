/**
 * UN MODULE D'ADMINISTRATION (#25657, #25664) — le critère que le graphe construit (`admin-reach.ts`) et le
 * précache (`precache-socle.ts`) partagent : les écrans `routes/admin*`, leurs composants `components/admin/*`,
 * les catalogues d'administration et leur chargeur, les clients de l'API d'administration (`lib/api/admin-*`) et
 * la bibliothèque des écrans d'administration (`lib/admin/**`). Le précache l'ÉLARGIT, sans le redéclarer
 * (`isAdminCode`), parce qu'il se télécharge sans qu'aucune route ne soit visitée.
 *
 * `lib/admin` et `lib/api` sont jugés FERMÉS par défaut : un module qu'on y ajoute est de l'administration tant
 * qu'on ne l'a pas ouvert ici, et un écran public qui l'importe fait échouer la construction. Les modules ouverts
 * sont ceux que le graphe construit montre atteints hors de `/adm…` (mesuré le 2026-12-22 sur `apps/web`), chacun
 * pour une raison de produit.
 */
const ADMIN_MODULE = [
  /^src\/routes\/admin[^/]*\.[cm]?[jt]sx?$/,
  /^src\/components\/admin\//,
  /^src\/lib\/interface-catalogs\/catalog-admin-[^/]+$/,
  /^src\/lib\/interface-catalogs\/admin\//,
  /^src\/lib\/i18n-admin[^/]*$/,
  /^src\/lib\/api\/admin[^/]*$/,
  /^src\/lib\/admin\//,
];

export const PUBLIC_ADMIN_NEIGHBOURS: Readonly<Record<string, string>> = {
  'src/lib/admin/admin-route-key.ts': "la garde de session de l'entrée reconnaît une clé d'administration à son nom (#25590)",
  'src/lib/admin/sections.ts': 'la porte « Administration » des réglages et du menu flottant, pour un compte qui y a droit',
  'src/lib/admin/admin-routes.ts': 'la table des sections, que `sections.ts` lit pour cette porte',
  'src/lib/admin/interpret/html-text.ts': 'le texte d’un HTML servi, que `lib/api/communities.ts` lit pour tout membre',
  'src/lib/api/admin.ts': 'le rôle du LECTEUR (`GET /me` et ses permissions), que la ligne de liste lit pour tout membre',
  'src/lib/api/admin-post-gestures.ts': 'le changement de visibilité par la modération de plateforme, depuis le menu « … » public ; chargé à l’acceptation (#26974)',
};

export const isAdminModule = (path: string): boolean =>
  !Object.hasOwn(PUBLIC_ADMIN_NEIGHBOURS, path) && ADMIN_MODULE.some((pattern) => pattern.test(path));
