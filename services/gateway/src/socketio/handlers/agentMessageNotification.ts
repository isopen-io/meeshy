import { contentStaysInMeeshy, type MessageProtectionInput } from '@meeshy/shared/utils/message-protection';
import { messageRowSealedFromServer } from '../../services/messaging/e2eePlaintextAdmission';
import { revealAtRest, type AtRestKeyring, type AtRestReadableRow } from '../../services/messaging/serverAtRest';
import { agentSenderIdentity, type AgentSenderSource } from './agentSenderIdentity';

/**
 * CE QUE L'AGENT IA APPREND D'UN MESSAGE ENVOYÉ (`agent:new-message`), site
 * unique des deux tuyaux socket (`handleMessageSend`,
 * `handleMessageSendWithAttachments`).
 *
 * Décision porteur du 2026-11-01 (directive #9224 : « sans E2EE, toutes les
 * features serveur ») — l'agent revient dans les conversations `server` /
 * `hybrid`, que #12822 l'en avait retiré. Il y reçoit le texte DÉCHIFFRÉ par
 * la passerelle (`agentReadableMessage`, sur `revealAtRest`) : une ligne au
 * repos porte `content: ''`, et la chaîne vide ne part jamais.
 *
 * Il reste ABSENT de tout message que le serveur ne lit pas — `e2ee`, ou
 * chiffré sans régime connu (`messageRowSealedFromServer`, la loi partagée de
 * la traduction) : le placeholder d'un relais e2ee ne part pas non plus. Et
 * ABSENT de tout message à vue unique, flouté ou éphémère (#26387) : ce qui
 * promet de disparaître ne sort pas de Meeshy (#9572).
 *
 * Hors du modèle de menace du repos, et assumé par la décision : le texte
 * transmis se pose chez `services/agent` (fenêtre Redis, fournisseur LLM,
 * résumés MongoDB), que le chiffrement au repos de la passerelle ne couvre pas.
 */
export type AgentNotifiedRow = AtRestReadableRow & MessageProtectionInput & {
  readonly id: string;
  readonly conversationId: string;
  readonly senderId: string | null;
  readonly sender?: AgentSenderSource | null;
  readonly originalLanguage: string | null;
  readonly encryptionMode?: string | null;
  readonly replyToId?: string | null;
  readonly validatedMentions?: readonly string[] | null;
  readonly createdAt: Date;
};

export type AgentEventSink = {
  sendEvent(event: Record<string, unknown>): Promise<void>;
};

const agentMayReadMessage = (row: AgentNotifiedRow): boolean =>
  !messageRowSealedFromServer({ isEncrypted: row.isEncrypted ?? null, encryptionMode: row.encryptionMode ?? null }) &&
  !contentStaysInMeeshy(row);

/**
 * Annonce à l'agent la LIGNE écrite. Il en reçoit le texte ouvert par la
 * passerelle si elle est encore scellée au repos ; une ligne qu'aucune clé
 * n'ouvre ressort `content` vide, et ne part donc pas.
 */
export async function notifyAgentOfMessage({ agent, row, keyring, mentionedUserIds, onError }: {
  readonly agent: AgentEventSink | null;
  readonly row: AgentNotifiedRow;
  readonly keyring: AtRestKeyring;
  readonly mentionedUserIds: (usernames: readonly string[]) => Promise<readonly string[]>;
  readonly onError: (error: unknown) => void;
}): Promise<void> {
  if (!agent || !agentMayReadMessage(row)) return;
  const message = await revealAtRest(row, keyring);
  if (!message.senderId || !message.content) return;
  agent.sendEvent({
    type: 'agent:new-message',
    conversationId: message.conversationId,
    messageId: message.id,
    senderId: message.senderId,
    ...agentSenderIdentity(message.sender),
    content: message.content,
    originalLanguage: message.originalLanguage ?? 'fr',
    replyToId: message.replyToId ?? undefined,
    mentionedUserIds: [...(await mentionedUserIds(message.validatedMentions ?? []))],
    timestamp: message.createdAt.getTime(),
  }).catch(onError);
}
