import { AvatarCirclesHost } from './avatar-circles-host';

/**
 * L'HÔTE DES CERCLES DES AVATARS, ARMÉ DANS LE CHROME DIFFÉRÉ (spec 2026-12-06 § 3) — sur toutes les routes d'un
 * compte connecté. Le chrome différé est déjà un chunk à la demande : l'hôte y vit sans chunk à lui, dont le nom
 * entrerait dans les listes de préchargement du module d'entrée.
 */
export function AvatarCirclesMount({ signedIn }: { readonly signedIn: boolean }) {
  if (!signedIn) return null;
  return <AvatarCirclesHost />;
}
