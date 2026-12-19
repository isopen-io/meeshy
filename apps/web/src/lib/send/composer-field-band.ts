/**
 * LA BANDE AU-DESSUS DU CHAMP N'A QU'UN OCCUPANT (#24424) — jumelle de `ComposerFieldBandOccupant.resolve` (iOS) :
 * « jamais deux bandes empilées » (#22708). Le menu de la baguette (avec la barre des durées de l'éphémère, qui est SA
 * barre d'options, E3) ou le rail d'emojis ; ni l'un ni l'autre quand le panneau (+) est ouvert ou qu'une prise tourne.
 * L'hôte referme les autres outils à l'ouverture de l'un : cette loi dit ce qui se MONTRE.
 */
export type BandOccupant = 'wand' | 'emojiRail' | 'empty';

export function bandOccupant(input: {
  readonly recording: boolean;
  readonly panelOpen: boolean;
  readonly wandOpen: boolean;
  readonly emojiRailOpen: boolean;
}): BandOccupant {
  if (input.recording || input.panelOpen) return 'empty';
  if (input.wandOpen) return 'wand';
  if (input.emojiRailOpen) return 'emojiRail';
  return 'empty';
}
