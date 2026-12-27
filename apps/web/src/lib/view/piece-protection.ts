import { endToEndRegimeLedger, endToEndSealed } from '@/lib/end-to-end-regime-ledger';

/**
 * SAIT-ON CE QUE L'AUTEUR IMPOSE À CETTE PIÈCE ? (#26446).
 *
 * Hors bout en bout, la ligne servie fait foi. De bout en bout, un serveur compromis peut taire « vue unique » ou « flou » :
 * seule la protection scellée dans le pointeur chiffré compte, et le web ne la lit pas encore. Elle est donc inconnue, et une
 * pièce inconnue ne se garde ni ne sort. Le jour où le web la lit, c'est ici qu'on rouvre (`effectiveE2EEAttachmentProtection`,
 * `known`). Une conversation qui ne se nomme pas ferme aussi.
 *
 * Ce n'est pas la seule porte du web : seule l'offre de la visionneuse (`viewer-page-offers`) l'interroge aujourd'hui. Toute
 * autre surface qui garde ou fait sortir une pièce l'interroge elle-même.
 */
export const pieceProtectionIsKnown = ({ conversationId }: { readonly conversationId?: string | null }): boolean =>
  typeof conversationId === 'string' && conversationId !== '' && !endToEndSealed(endToEndRegimeLedger.getState(), { conversationId });
