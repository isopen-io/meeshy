/**
 * LA BANDE AU-DESSUS DU CHAMP N'A QU'UN OCCUPANT (#24424) — jumelle de `ComposerFieldBandOccupant.resolve` (iOS) :
 * « jamais deux bandes empilées » (#22708). Le menu de la baguette (avec la barre des durées de l'éphémère, qui est SA
 * barre d'options, E3) ou le rail d'emojis ; ni l'un ni l'autre quand le panneau (+) est ouvert ou qu'une prise tourne.
 * L'hôte referme les autres outils à l'ouverture de l'un : cette loi dit ce qui se MONTRE.
 *
 * L'OFFRE DE TOUT TRADUIRE (#26427) passe après les mentions, la question de langue et le détail d'une protection, avant
 * les emojis. Sur le web, les mentions flottent au-dessus de la barre et la question est une feuille : elles n'occupent
 * pas la bande, elles y retiennent l'offre.
 */
export type BandOccupant = 'wand' | 'translationOffer' | 'emojiRail' | 'empty';

export function bandOccupant(input: {
  readonly recording: boolean;
  readonly panelOpen: boolean;
  readonly mentionsOpen: boolean;
  readonly languageAsked: boolean;
  readonly wandOpen: boolean;
  readonly translationOffered: boolean;
  readonly emojiRailOpen: boolean;
}): BandOccupant {
  if (input.recording || input.panelOpen) return 'empty';
  if (input.wandOpen) return 'wand';
  if (input.translationOffered && !input.mentionsOpen && !input.languageAsked) return 'translationOffer';
  if (input.emojiRailOpen) return 'emojiRail';
  return 'empty';
}
