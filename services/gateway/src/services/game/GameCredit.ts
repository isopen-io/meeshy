import type { Prisma } from '@meeshy/shared/prisma/client';
import type { EngagementAxisKey } from '@meeshy/shared/types/engagement';

/**
 * LE SCEAU D'UN CRÉDIT (#13375) — l'écriture qui dit « ce crédit-là est versé », posée DANS la transaction du crédit.
 *
 * Une réclamation (le coffre d'un jour, une halte du Voyage) se pose d'abord, puis se paie, et se rend quand le
 * paiement échoue. Sur MongoDB, un commit peut réussir et rendre une erreur (issue de commit incertaine) : la
 * réclamation rendue, un nouvel essai payait une seconde fois. Le sceau s'écrit avec le crédit ou pas du tout :
 * il départage après coup un paiement fait d'un paiement manqué, et un crédit rejoué (le réessai d'un conflit
 * d'écriture, ou une seconde requête) qui ne trouve plus rien à sceller ne crédite rien.
 *
 * Il rend `true` quand il vient de sceller, `false` quand le crédit l'était déjà.
 */
export type GameCreditSeal = (tx: Prisma.TransactionClient) => Promise<boolean>;

export type GameCreditOptions = { readonly seal?: GameCreditSeal };

/** Crédite des points de jeu au score et à un axe — `EngagementService.creditGamePoints`. */
export type CreditGamePoints = (userId: string, points: number, axisKey: EngagementAxisKey, options?: GameCreditOptions) => Promise<void>;
