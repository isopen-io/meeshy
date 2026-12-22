/**
 * UN MODULE D'ADMINISTRATION (#25657, #25664) — le critère que le graphe construit (`admin-reach.ts`) et le
 * précache (`precache-socle.ts`) partagent : les écrans `routes/admin*`, leurs composants `components/admin/*` et
 * les catalogues d'administration. Le précache l'ÉLARGIT, sans le redéclarer (`isAdminCode`), parce qu'il se
 * télécharge sans qu'aucune route ne soit visitée. `lib/admin/*` n'en est pas : l'entrée du document et les
 * réglages en lisent une partie.
 */
const ADMIN_MODULE = [
  /^src\/routes\/admin[^/]*\.[cm]?[jt]sx?$/,
  /^src\/components\/admin\//,
  /^src\/lib\/interface-catalogs\/catalog-admin-[^/]+$/,
  /^src\/lib\/interface-catalogs\/admin\//,
];

export const isAdminModule = (path: string): boolean => ADMIN_MODULE.some((pattern) => pattern.test(path));
