import type { QueryClient } from '@tanstack/react-query';
import type { ReactionUpdateEventData } from '@meeshy/shared/types/socketio-events/reaction';

import { findCachedThreadMessage, patchThreadMessages } from './messages';
import { reactionStore } from './reaction-store';
import { currentSignalRegime, servedSignalAppliesTo, type SignalRegime } from './served-signal-admission';
import type { Message } from './types';

/**
 * LE PUITS DE `reaction:added` / `reaction:removed` (#5863) — la passerelle
 * diffuse à la room de la conversation l'état ABSOLU de l'emoji touché
 * (`ReactionService.createUpdateEvent` : `aggregation = { emoji, count,
 * participantIds }`, `getBroadcastAggregation`) et l'ACTEUR (`userId`, son
 * User.id — `participantId` est un Participant.id, jamais comparable au
 * lecteur).
 *
 * **Le compte se POSE, il ne s'additionne jamais** : c'est ce qui rend l'écho
 * de MA réaction optimiste (`performReaction`, déjà `+1`) inoffensif, et une
 * double livraison idempotente. **« Ma réaction » ne bascule QUE pour le geste
 * du lecteur** (un autre de ses appareils) — même garde que `story:reacted`
 * (`reaction-realtime.ts`) et `post:liked`.
 *
 * `aggregation` est OPTIONNELLE au contrat (#20991) : **absente, elle dit « le
 * serveur n'a pas pu compter »**, pas « il n'y en a plus ». La réaction est
 * écrite en base, mais l'agrégation est une LECTURE de plus, qui peut tomber
 * après le commit — et l'événement part quand même, pour que l'entrée de file
 * hors ligne ne se perde pas avec elle. Le lecteur applique alors « ma
 * réaction » et LAISSE LE COMPTE TEL QUEL : la prochaine relecture tranchera.
 *
 * Jusqu'à ce lot, cette garde-ci était le décodeur le plus STRICT des trois
 * clients — iOS déclare `aggregation?`, Android `aggregation: … ? = null`,
 * chacun avec son chemin de delta — donc la charge dégradée était rejetée
 * ENTIÈRE sur le web, « ma réaction » comprise.
 *
 * Fail-closed, motif `realtime-attachment-reactions.ts` : fil fermé, message
 * inconnu, ou message qui se dit d'une AUTRE conversation que celle que la
 * charge nomme ⇒ rien ne change — ni le compte, ni « ma réaction ». Une
 * agrégation PRÉSENTE mais malformée reste refusée : la garde est fail-closed
 * sur la FORME, et seulement permissive sur l'ABSENCE.
 *
 * **Une ligne chiffrée de bout en bout ne reçoit rien d'ici** (#24341) : ni le
 * compte, ni « ma réaction ». Ses réactions voyagent en signaux chiffrés ; une
 * annonce en clair ne vient d'aucun membre (`served-signal-admission.ts`).
 */
export function isMessageReactionUpdate(payload: unknown): payload is ReactionUpdateEventData {
  if (typeof payload !== 'object' || payload === null) return false;
  const p = payload as Record<string, unknown>;
  if (typeof p.messageId !== 'string' || typeof p.conversationId !== 'string' || typeof p.emoji !== 'string') {
    return false;
  }
  if (p.action !== 'add' && p.action !== 'remove') return false;
  if (p.userId !== undefined && typeof p.userId !== 'string') return false;
  const aggregation = p.aggregation;
  if (aggregation === undefined) return true;
  if (typeof aggregation !== 'object' || aggregation === null) return false;
  const a = aggregation as Record<string, unknown>;
  return a.emoji === p.emoji && typeof a.count === 'number' && Number.isFinite(a.count) && a.count >= 0;
}

const withCount = (message: Message, emoji: string, count: number): Message => {
  const current = message.reactionSummary ?? {};
  if ((current[emoji] ?? 0) === count) return message;
  const { [emoji]: _dropped, ...rest } = current;
  return { ...message, reactionSummary: count === 0 ? rest : { ...rest, [emoji]: count } };
};

export function applyMessageReactionUpdate(
  queryClient: QueryClient,
  data: ReactionUpdateEventData,
  viewerId: string,
  regime: SignalRegime = currentSignalRegime(),
): void {
  const existing = findCachedThreadMessage(queryClient, data.conversationId, data.messageId);
  if (existing === undefined || existing.conversationId !== data.conversationId) return;
  if (!servedSignalAppliesTo(regime, data.conversationId, existing)) return;

  /* Posé SUR la rangée reçue, jamais sur un instantané — et même quand le
     cache le porte déjà (l'écho de MA réaction) : une relecture en vol, partie
     avant ce compte, le rejoue sur sa réponse (#18914). `withCount` rend la
     rangée elle-même quand rien ne change : aucune référence ne bouge.

     Rien n'est posé quand l'agrégation est ABSENTE (#20991) : le serveur n'a
     pas pu compter, et poser `0` sur cette foi effacerait les réactions de
     toute la conversation sur un accroc de lecture. « Ma réaction » est en
     revanche posée plus bas — elle ne dépend que de `userId` et d'`action`,
     que la charge dégradée porte toutes les deux. */
  const aggregation = data.aggregation;
  if (aggregation !== undefined) {
    patchThreadMessages(queryClient, data.conversationId, (messages) =>
      messages.map((m) => (m.id === data.messageId ? withCount(m, data.emoji, aggregation.count) : m)),
    );
  }

  if (data.userId === undefined || data.userId !== viewerId) return;
  if (data.action === 'add') reactionStore.getState().add(data.messageId, data.emoji);
  else reactionStore.getState().remove(data.messageId, data.emoji);
}
