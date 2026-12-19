/**
 * **UNE COMMUNAUTÉ GARDE-T-ELLE SES SALONS ?** (#16704, #18139) — la loi que la
 * passerelle applique au départ d'un membre, et que les clients lisent pour
 * annoncer ce départ.
 *
 * Une communauté privée n'admet dans ses salons que ses membres
 * (`planSalonEntry`), et une communauté désactivée les referme : n'en être plus
 * membre, c'est n'en être plus occupant. Une communauté publique vivante laisse
 * ses salons ouverts à quiconque : la quitter ne fait sortir de rien.
 *
 * Un champ non lu (`undefined`) ne déclenche rien côté serveur : la sortie est un
 * EFFET, elle ne part que sur une communauté dont la route a lu la forme.
 */
export type CommunitySalonState = {
  readonly isPrivate?: boolean | null;
  readonly isActive?: boolean | null;
};

export function communityGuardsItsSalons(community: CommunitySalonState): boolean {
  return community.isPrivate === true || community.isActive === false;
}

/**
 * Ce que la confirmation « Quitter la communauté » peut PROMETTRE : rester dans
 * les conversations rejointes. Seule une communauté connue publique et vivante le
 * permet ; une confidentialité inconnue annonce la perte, la promesse inverse
 * pouvant être démentie par le serveur.
 */
export function leavingCommunityKeepsItsConversations(community: CommunitySalonState): boolean {
  return community.isPrivate === false && community.isActive !== false;
}
