/**
 * UN MEMBRE REVIENT DANS UN TÊTE-À-TÊTE QUE LE SERVEUR NE LIT PAS : la voix en
 * clair de la paire s'arrête (#18035, #23438).
 *
 * La porte du talkie juge la paire par ses tête-à-tête chiffrés ACTIFS des deux
 * côtés (`END_TO_END_DIRECT_CONVERSATION`, `directPair.ts`). Toute écriture qui
 * rallume une participation dans un tel fil refait passer la paire en bout en
 * bout : restaurer pour soi, lever un bannissement, réadmettre par ajout ou par
 * lien. Sans coupure, une voix en clair continuait jusqu'au rejugement
 * d'arrière-plan. Ce site est le seul que ces portes appellent, comme
 * l'activation et la création appellent `cutTalkiesOnEndToEnd` (#14490).
 *
 * Rien n'est coupé quand :
 * - le fil n'est pas un tête-à-tête, ou le serveur le lit (`serverReadsMode`, la
 *   même liste positive que la porte) ;
 * - il est obsolète (#14643) : la porte ne le compte pas ;
 * - pour une paire (celui qui revient, un autre membre actif inscrit) qui avait
 *   DÉJÀ un autre tête-à-tête chiffré actif : la porte refusait déjà la voix en
 *   clair, et couper tuerait une voix scellée légitime.
 *
 * La coupure vise CHAQUE paire que le retour rend chiffrée pour la porte, et
 * seulement elles (audit de #23438, M1) : la porte ne compte pas les membres, si
 * bien qu'un tête-à-tête à trois membres actifs (mode inconnu, que
 * `newMemberRefusal` laisse entrer, #23439) rend chiffrées les deux paires du
 * revenant. Les paires entre membres déjà présents l'étaient avant le retour :
 * leur voix, scellée, n'est pas touchée.
 *
 * DEUX RENTRÉES SIMULTANÉES de la même paire dans deux tête-à-tête aveugles
 * (#23572) : jugée sur l'état d'APRÈS l'écriture, chaque coupure voyait l'AUTRE
 * fil déjà rallumé et s'abstenait, alors qu'avant les deux rentrées la paire
 * parlait en clair. On ne s'abstient donc que si la paire était chiffrée AVANT
 * l'écriture (capturé par l'appelant, `pairsSealedBeforeReturn`) ET l'est
 * encore APRÈS : deux captures ne peuvent pas voir chacune l'écriture de
 * l'autre (chacune précède sa propre écriture), donc une coupure au moins part ;
 * et un départ concurrent de l'autre fil (la paire, déchiffrée entre la capture
 * et l'écriture, a pu ouvrir une voix en clair) fait partir la coupure par
 * l'état d'après (audit de #23572, B1). La capture juge chaque membre du fil,
 * ACTIF OU NON : quatre rentrées croisées dans deux fils (A et B dans X et Y)
 * ne laissent ainsi aucune paire sans verdict d'avant (audit, M1). Seul un
 * membre dont la ligne n'existait pas à la capture se juge sur l'état d'après.
 * Une capture qui échoue vaut « rien n'était chiffré » : la coupure part — au
 * pire une voix scellée est coupée une fois et se rouvre. Une voix scellée
 * ouverte par l'autre fil après la capture peut de même être coupée : la
 * coupure de cet autre fil pouvait tomber dans la même fenêtre.
 *
 * `deletedAt` non lu par l'appelant (`undefined`) se relit ici, et seulement pour
 * un tête-à-tête chiffré. Une coupure qui ne s'écrit pas ne défait pas l'entrée :
 * le rejugement prend le relais, et l'échec est journalisé.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { cutTalkiesOnEndToEnd, talkieCutDepsOf } from '../talkie/talkieCut';
import { otherEndToEndDirectOf, pairOfMembers, serverReadsMode, type DirectPair } from './directPair';

const logger = enhancedLogger.child({ module: 'EndToEndReturnTalkieCut' });

export type ReturnedConversation = {
  readonly type: string | null | undefined;
  readonly encryptionMode: string | null | undefined;
  readonly deletedAt?: Date | null;
};

async function isObsolete(
  prisma: Pick<PrismaClient, 'conversation'>,
  params: { readonly conversationId: string; readonly conversation: ReturnedConversation },
): Promise<boolean> {
  if (params.conversation.deletedAt !== undefined) return params.conversation.deletedAt !== null;
  const row = await prisma.conversation.findUnique({ where: { id: params.conversationId }, select: { deletedAt: true } });
  return !row || row.deletedAt != null;
}

const MEMBER_READ_CAP = 16;

const blindDirect = (conversation: ReturnedConversation | null | undefined): conversation is ReturnedConversation =>
  !!conversation && conversation.type === 'direct' && !serverReadsMode(conversation.encryptionMode);

/**
 * Les membres du fil jugés AVANT l'écriture (`'all'` quand la lecture a échoué :
 * tous jugés, aucun chiffré), et ceux avec qui le revenant avait déjà un autre
 * tête-à-tête chiffré.
 */
export type PairsSealedBeforeReturn = {
  readonly judgedPeers: ReadonlySet<string> | 'all';
  readonly sealedPeers: ReadonlySet<string>;
};

const UNREAD_BEFORE: PairsSealedBeforeReturn = { judgedPeers: 'all', sealedPeers: new Set() };

/**
 * À appeler AVANT l'écriture qui rallume la participation (#23572). `undefined`
 * quand rien ne sera coupé (fil lisible, pas un tête-à-tête, pas de revenant).
 */
export async function pairsSealedBeforeReturn(
  prisma: Pick<PrismaClient, 'participant' | 'conversation'>,
  params: {
    readonly conversationId: string;
    readonly conversation: ReturnedConversation | null | undefined;
    readonly returningUserId: string | null | undefined;
  },
): Promise<PairsSealedBeforeReturn | undefined> {
  const { conversationId, conversation, returningUserId } = params;
  if (!returningUserId || !blindDirect(conversation)) return undefined;
  try {
    const members = await prisma.participant.findMany({
      where: { conversationId },
      select: { userId: true },
      take: MEMBER_READ_CAP,
    });
    const peers = members
      .map((member) => pairOfMembers([returningUserId, member.userId]))
      .filter((pair): pair is DirectPair => pair !== null);
    const sealed = await Promise.all(peers.map(async (pair) => (await otherEndToEndDirectOf(prisma, { conversationId, pair })) ? pair.peerId : null));
    return {
      judgedPeers: new Set(peers.map((pair) => pair.peerId)),
      sealedPeers: new Set(sealed.filter((peerId): peerId is string => peerId !== null)),
    };
  } catch (error) {
    logger.warn('pairs before an end-to-end return were not read; the clear talkie will be cut', {
      conversationId,
      error: error instanceof Error ? error.message : String(error),
    });
    return UNREAD_BEFORE;
  }
}

async function hadSealedDirect(
  prisma: Pick<PrismaClient, 'conversation' | 'participant'>,
  params: { readonly conversationId: string; readonly pair: DirectPair; readonly sealedBefore: PairsSealedBeforeReturn | undefined },
): Promise<boolean> {
  const { sealedBefore, pair } = params;
  const judged = sealedBefore !== undefined && (sealedBefore.judgedPeers === 'all' || sealedBefore.judgedPeers.has(pair.peerId));
  if (judged && !sealedBefore.sealedPeers.has(pair.peerId)) return false;
  return (await otherEndToEndDirectOf(prisma, params)) !== null;
}

export async function cutClearTalkieOnEndToEndReturn(
  prisma: Pick<PrismaClient, 'participant' | 'conversation'>,
  params: {
    readonly conversationId: string;
    readonly conversation: ReturnedConversation | null | undefined;
    readonly returningUserId: string | null | undefined;
    readonly sealedBefore?: PairsSealedBeforeReturn;
  },
): Promise<void> {
  const { conversationId, conversation, returningUserId, sealedBefore } = params;
  if (!returningUserId || !blindDirect(conversation)) return;
  try {
    if (await isObsolete(prisma, { conversationId, conversation })) return;
    const members = await prisma.participant.findMany({
      where: { conversationId, isActive: true },
      select: { userId: true },
      take: MEMBER_READ_CAP,
    });
    if (!members.some((member) => member.userId === returningUserId)) return;
    const pairs = members
      .map((member) => pairOfMembers([returningUserId, member.userId]))
      .filter((pair): pair is DirectPair => pair !== null);
    for (const pair of pairs) {
      if (await hadSealedDirect(prisma, { conversationId, pair, sealedBefore })) continue;
      await cutTalkiesOnEndToEnd(talkieCutDepsOf(), { userIds: [pair.userId, pair.peerId] });
    }
  } catch (error) {
    logger.warn('member returned to an end-to-end direct but the talkie cut was not written', {
      conversationId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
