/**
 * **UNE LÉGENDE PEUT-ELLE PORTER UN LIEN ?** (#21307, #19363) — le filtre bon
 * marché qu'un lecteur (story, réel) passe AVANT de charger la carte d'un
 * contenu à la demande : une légende sans adresse ne paie ni le module de la
 * carte ni ses requêtes. Le tri fin (quel lien est un contenu) reste à
 * `contentLinksIn`, dans le module chargé.
 */
const MAY_CARRY_LINK = /https?:\/\//i;

export const mayCarryLink = (text: string): boolean => MAY_CARRY_LINK.test(text);
