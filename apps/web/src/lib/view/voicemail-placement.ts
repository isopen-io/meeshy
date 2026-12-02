import type { Message } from '@/lib/api/types';

import { metadataOf } from './message-metadata';

/**
 * **LA MESSAGERIE SE RANGE SOUS SON APPEL** (#21180, planche
 * `docs/product/planche-origine-et-audios.html` § 5) — une pièce que la
 * passerelle a gardée `voicemail` porte l'appel qu'elle suit
 * (`voicemailCallId`) ; le fil la pose juste sous le résumé de CET appel, dans
 * l'ordre où elles sont arrivées. Sans résumé chargé, ou rétrogradée en vocal
 * ordinaire, elle reste à son heure.
 */

const noticedCallOf = (message: Message): string | null => {
  const metadata = metadataOf(message);
  return metadata?.kind === 'call' && typeof metadata.callId === 'string' && metadata.callId !== '' ? metadata.callId : null;
};

const followedCallOf = (message: Message): string | null =>
  (message.attachments ?? []).find((piece) => piece.audioKind === 'voicemail' && typeof piece.voicemailCallId === 'string' && piece.voicemailCallId !== '')
    ?.voicemailCallId ?? null;

export function voicemailsUnderTheirCall(messages: readonly Message[]): readonly Message[] {
  const noticed = new Set(messages.map(noticedCallOf).filter((callId): callId is string => callId !== null));
  if (noticed.size === 0) return messages;
  const tucked = messages.filter((message) => {
    const callId = followedCallOf(message);
    return callId !== null && noticed.has(callId);
  });
  if (tucked.length === 0) return messages;
  const tuckedIds = new Set(tucked.map((message) => message.id));
  return messages
    .filter((message) => !tuckedIds.has(message.id))
    .flatMap((message) => {
      const callId = noticedCallOf(message);
      return callId === null ? [message] : [message, ...tucked.filter((voicemail) => followedCallOf(voicemail) === callId)];
    });
}
