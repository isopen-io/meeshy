/**
 * LA BARRE DE SAISIE SE FAIT PETITE AU REPOS (#25394, directive porteur du 2026-12-21) — jumelle de `ComposerRestLaw`
 * (iOS `ComposerRestPlate.swift`, #25386). Sans focus, sans contenu, sans prise, sans panneau ni bandeau, elle n'est
 * plus qu'un champ compact au centre, flanqué de portes rondes qui flottent — (+) à gauche, la caméra, le micro et le
 * sticker à droite. Au focus, la plaque paraît sous eux et les rassemble en UN composant, sur toute la largeur.
 */
export type ComposerRestContext = {
  /** Le champ a le focus, ou un menu de la ligne le retient. */
  readonly engaged: boolean;
  readonly hasContent: boolean;
  readonly recording: boolean;
  readonly panelOpen: boolean;
  /** Une réponse, une modification ou un aperçu de pièces jointes accompagne le message. */
  readonly accompanied: boolean;
  /** Une bande se tient au-dessus de la ligne : emojis, baguette, protection armée. */
  readonly bandOpen: boolean;
};

export function composerAtRest(context: ComposerRestContext): boolean {
  return !(context.engaged || context.hasContent || context.recording || context.panelOpen || context.accompanied || context.bandOpen);
}

/** Au repos, le champ prend au plus la moitié de la largeur offerte. */
export const COMPOSER_REST_FIELD_SHARE = 0.5;
