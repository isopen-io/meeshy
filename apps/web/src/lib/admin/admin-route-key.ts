/**
 * **UNE CLÉ D'ADMINISTRATION SE RECONNAÎT À SON NOM** (#25590) — `adm` ou
 * `admin`, seuls ou suivis d'un mot (`admPosts`, `adminUser`). La garde de
 * session (`session-guard.ts`) n'a besoin que de cette loi, pas de la table des
 * sections (`admin-routes.ts`), qui reste avec les écrans d'administration : le
 * premier pixel ne la paie plus. Une section ajoutée à la table est privée sans
 * qu'on ait à y penser (#8876) ; `admin-route-key.test.ts` garde l'accord entre
 * la loi, la table et le routeur.
 */
export const isAdminRouteKey = (key: string): boolean => /^adm(?:in)?(?:[A-Z]|$)/.test(key);
