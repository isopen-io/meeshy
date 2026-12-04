/** Les destinataires d'un partage temporaire de position et leur échéance (#18205). */
import type { SharedLocationState } from './sharedLocationStore';

export const recipientOf = (state: Pick<SharedLocationState, 'recipients'>, readerId: string) =>
  state.recipients.find((recipient) => recipient.userId.toLowerCase() === readerId.toLowerCase());

/** L'échéance de `readerId` : la sienne si elle est plus proche que le terme, sinon le terme (#18205). */
export const deadlineOf = (state: Pick<SharedLocationState, 'recipients' | 'expiresAt'>, readerId: string | undefined): string => {
  const own = readerId === undefined ? undefined : recipientOf(state, readerId)?.expiresAt;
  return own !== undefined && Date.parse(own) < Date.parse(state.expiresAt) ? own : state.expiresAt;
};

/** Les destinataires dont l'échéance n'est pas passée : les seuls que la passerelle sert encore. */
export const liveRecipients = (state: SharedLocationState, now: number): SharedLocationState['recipients'] =>
  state.recipients.filter((recipient) => Date.parse(deadlineOf(state, recipient.userId)) > now);
