/**
 * QUI PEUT ÉCRIRE UN SIGNAL CHIFFRÉ DANS CETTE CONVERSATION (#13142, #24660).
 *
 * Un signal est une ÉCRITURE comme un message : il ne passe ni dans une
 * conversation fermée, ni dans un tête-à-tête bloqué (`messages-send.ts` pose les
 * mêmes refus à l'envoi). Le membre se contrôle AVANT le régime : un étranger
 * n'apprend pas si la conversation est chiffrée. Site unique des deux relais qui
 * écrivent sans message — les signaux par paire et les points de position en
 * direct chiffrés par Sender Keys.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { E2EE_ERROR_CODES } from '@meeshy/shared/types/e2ee-directory';
import { E2eeRelayRefusedError } from './e2ee-relay-errors';
import { isEndToEndMode } from '../messaging/e2eePlaintextAdmission';
import { isConversationClosed } from '../messaging/conversationWriteAdmission';

export type SignalAdmissionPrisma = Pick<PrismaClient, 'conversation' | 'participant'>;

export type SignalAdmissionDeps = {
  readonly prisma: SignalAdmissionPrisma;
  /** L'un des deux comptes a-t-il bloqué l'autre ? */
  readonly blockedBetween: (userIdA: string, userIdB: string) => Promise<boolean>;
};

const regimeChanged = () =>
  new E2eeRelayRefusedError(E2EE_ERROR_CODES.REGIME_CHANGED, 409, 'Cette conversation n’est pas chiffrée de bout en bout');

const notAMember = () =>
  new E2eeRelayRefusedError(E2EE_ERROR_CODES.SIGNAL_FORBIDDEN, 403, 'Seul un membre de la conversation y envoie un signal chiffré');

const closedConversation = () =>
  new E2eeRelayRefusedError(E2EE_ERROR_CODES.SIGNAL_FORBIDDEN, 403, 'Cette conversation est fermée : plus personne n’y écrit');

const blockedPeer = () =>
  new E2eeRelayRefusedError(E2EE_ERROR_CODES.SIGNAL_FORBIDDEN, 403, 'Ce tête-à-tête est bloqué : aucun signal n’y passe');

const DIRECT_TYPES: ReadonlySet<string> = new Set(['direct', 'dm']);

type SignalConversation = {
  readonly encryptionMode: string | null;
  readonly type: string | null;
  readonly isActive: boolean | null;
  readonly closedAt: Date | null;
};

async function assertMember(prisma: SignalAdmissionPrisma, conversationId: string, userId: string): Promise<void> {
  const member = await prisma.participant.findFirst({
    where: { conversationId, userId, isActive: true },
    select: { id: true },
  });
  if (!member) throw notAMember();
}

async function assertEndToEnd(prisma: SignalAdmissionPrisma, conversationId: string): Promise<SignalConversation> {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { encryptionMode: true, type: true, isActive: true, closedAt: true },
  });
  if (!conversation || !isEndToEndMode(conversation.encryptionMode)) throw regimeChanged();
  return conversation;
}

async function assertNotBlocked(
  deps: SignalAdmissionDeps,
  conversationId: string,
  senderUserId: string,
  conversation: SignalConversation,
): Promise<void> {
  if (!DIRECT_TYPES.has(conversation.type ?? '')) return;
  const members = await deps.prisma.participant.findMany({
    where: { conversationId, isActive: true },
    select: { userId: true },
  });
  const peers = members.map((member) => member.userId).filter((userId): userId is string => !!userId && userId !== senderUserId);
  const verdicts = await Promise.all(peers.map((peer) => deps.blockedBetween(senderUserId, peer)));
  if (verdicts.some(Boolean)) throw blockedPeer();
}

/** Lève le refus de la première admission qui tombe ; ne rend rien quand l'écriture est admise. */
export async function admitSignalWriter(
  deps: SignalAdmissionDeps,
  params: { readonly conversationId: string; readonly senderUserId: string },
): Promise<void> {
  const { conversationId, senderUserId } = params;
  await assertMember(deps.prisma, conversationId, senderUserId);
  const conversation = await assertEndToEnd(deps.prisma, conversationId);
  if (isConversationClosed(conversation)) throw closedConversation();
  await assertNotBlocked(deps, conversationId, senderUserId, conversation);
}
