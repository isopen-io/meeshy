import { studioDoorAccepts } from './studio-page';

/**
 * **CE QUE LE PANNEAU « AJOUTER » REMET SE POSE, RIEN NE S'ÉCRASE** (#23033,
 * jumelle de la feuille « Ajouter à la scène » d'iOS, #22454). Le studio monte
 * le même panneau que la barre de saisie ; ce qu'on y choisit ne part pas dans
 * un message, il se pose sur la scène. La loi PURE qui dit OÙ :
 *  - un média sur une scène vide va à l'import (`studioImportPlan`) : le
 *    premier devient le fond, chaque suivant ouvre sa scène ;
 *  - une scène qui a déjà un fond reçoit le premier média PAR-DESSUS, en
 *    calque ; une scène pleine (fond et calque) n'en perd aucun, ses médias
 *    ouvrent leurs scènes ;
 *  - un son devient le son de la scène, un seul par scène ;
 *  - ce qu'aucune porte ne prend est refusé et COMPTÉ, jamais perdu en silence.
 * Une vidéo est un média, jamais un son, même au conteneur que la porte du son
 * accepte : c'est ce que l'auteur voit qui décide.
 */
export type StudioAddScene = {
  readonly background: boolean;
  readonly overlay: boolean;
  /** Une retouche d'image ne prend pas de son (#8416). */
  readonly takesSound: boolean;
};

export type StudioAddPlan<F> = {
  readonly overlay: F | null;
  readonly scenes: readonly F[];
  readonly sound: F | null;
  readonly refused: number;
};

export function studioAddPlan<F extends { readonly type: string }>(scene: StudioAddScene, files: readonly F[]): StudioAddPlan<F> {
  const visuals = files.filter((file) => studioDoorAccepts('visual', file.type));
  const sounds = files.filter((file) => !studioDoorAccepts('visual', file.type) && studioDoorAccepts('sound', file.type));
  const takesOverlay = scene.background && !scene.overlay;
  const [first, ...rest] = visuals;
  const overlay = takesOverlay ? (first ?? null) : null;
  const sound = scene.takesSound ? (sounds[0] ?? null) : null;
  const strays = files.length - visuals.length - sounds.length;
  return {
    overlay,
    scenes: overlay === null ? visuals : rest,
    sound,
    refused: strays + sounds.length - (sound === null ? 0 : 1),
  };
}
