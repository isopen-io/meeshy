/**
 * LE REPOS DE LA BARRE DE SAISIE (#25394, #25553) — jumelle de `ComposerRestLaw`
 * (iOS `ComposerRestPlate.swift`, #25386). Sans focus, sans contenu, sans prise, sans panneau ni bandeau, le sticker
 * paraît à droite. Le champ, lui, garde toute la largeur restante au repos comme au focus.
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
