/**
 * Plafond d'ÉCRITURE d'accusés par requête, aligné sur `MarkReadBodySchema.messageIds`.
 * Module sans import : la diffusion et les services le lisent sans charger les contrats de route ni leurs schémas.
 */
export const RECEIPTS_MAX_WRITE_MESSAGE_IDS = 200;
