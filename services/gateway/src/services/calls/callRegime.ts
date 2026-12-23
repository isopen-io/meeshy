/**
 * **QUI LIT CE QU'UN APPEL FAIT SORTIR DE SES APPAREILS** (#12963, #13720, #9224).
 *
 * Le régime d'un appel est celui de sa conversation. Un enregistrement comme un
 * sous-titre part en CLAIR à la passerelle : dans une conversation `e2ee`, rien
 * de cela n'est reçu. L'unique lecture des deux portes (`callRecording.ts`,
 * `callRecordingLink.ts`, `socketio/call-captions-admission.ts`).
 *
 * Fail-closed : une conversation absente, un régime non servi, un mode inconnu
 * ou une lecture qui échoue valent `unreadable`, et ferment. Seuls le clair
 * (mode nul ou vide) et les modes que le serveur lit déjà (`server`, `hybrid`)
 * ouvrent — la même lecture que la traduction partagée, jamais une seconde liste.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { sharedTranslationServerReadsMessage } from '@meeshy/shared/utils/shared-translation-eligibility';
import { isEndToEndMode } from '../messaging/e2eePlaintextAdmission';

export type CallRegime = 'server-readable' | 'e2ee' | 'unreadable';

export function callRegimeOf(encryptionMode: string | null | undefined): CallRegime {
  if (encryptionMode === undefined) return 'unreadable';
  if (isEndToEndMode(encryptionMode)) return 'e2ee';
  const serverReads = sharedTranslationServerReadsMessage({
    conversationEncryptionMode: encryptionMode,
    messageIsEncrypted: false,
    messageEncryptionMode: null,
  });
  return serverReads ? 'server-readable' : 'unreadable';
}

/** Lit le régime de la conversation d'un appel ; ne lève jamais. */
export async function readCallRegime(prisma: Pick<PrismaClient, 'callSession'>, callId: string): Promise<CallRegime> {
  try {
    const call = await prisma.callSession.findUnique({
      where: { id: callId },
      select: { conversation: { select: { encryptionMode: true } } },
    });
    return callRegimeOf(call?.conversation ? call.conversation.encryptionMode : undefined);
  } catch {
    return 'unreadable';
  }
}
