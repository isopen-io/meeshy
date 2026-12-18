/**
 * LE CHOIX D'UNE LANGUE D'AFFICHAGE (revue #5814, défaut majeur 12) — une
 * langue IMPOSÉE au rang 0 du Prisme, par message. Toucher la langue DÉJÀ
 * imposée l'efface (retour à la résolution ordinaire) plutôt que de la reposer
 * sans effet.
 *
 * **LE PIED DU PORTEUR CHOISIT POUR SA SUITE** (#24663, iOS
 * `onSetActiveDisplayLanguageForGroup`) : `members` porte les ids de la suite,
 * et c'est l'état du message TOUCHÉ qui décide entre imposer et effacer — une
 * suite dont un membre avait une autre langue ne se scinde pas en deux.
 */
export function pickDisplayLanguage(
  previous: ReadonlyMap<string, string>,
  pick: { readonly messageId: string; readonly code: string; readonly members?: readonly string[] },
): ReadonlyMap<string, string> {
  const members = new Set([pick.messageId, ...(pick.members ?? [])]);
  const clears = previous.get(pick.messageId) === pick.code;
  const kept = [...previous].filter(([id]) => !members.has(id));
  return new Map(clears ? kept : [...kept, ...[...members].map((id) => [id, pick.code] as const)]);
}
