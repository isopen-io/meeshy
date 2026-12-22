export type CallEndedChoice = 'retry' | 'leaveMessage' | 'settings' | 'close';

type CallEndedFacts = { readonly canRetry: boolean; readonly offersVoicemail: boolean; readonly offersSettings: boolean };

/**
 * **CE QUE LA RANGÉE DE FIN PROPOSE** (#24221) — iOS `CallEndedChoices.resolve` :
 * UNE rangée, l'action utile à gauche et « Fermer » toujours à droite ; la
 * messagerie prime sur « Réessayer ». « Réglages » (refus définitif du micro)
 * ne cohabite avec aucune autre action : la permission n'est ni un échec
 * passager ni un appel sans réponse. Contrairement à iOS, une fin ordinaire
 * garde « Fermer » (D-273).
 */
export function callEndedChoices({ canRetry, offersVoicemail, offersSettings }: CallEndedFacts): readonly CallEndedChoice[] {
  if (offersVoicemail) return ['leaveMessage', 'close'];
  if (canRetry) return ['retry', 'close'];
  if (offersSettings) return ['settings', 'close'];
  return ['close'];
}
