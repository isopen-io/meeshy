import type { Message } from './types';

/**
 * **LE PSEUDO DE L'EXPÉDITEUR, SOUS LA FORME QUE LE FIL LIT** (#7991).
 *
 * Le fil lit le pseudo sous `sender.user.username` (`Participant`,
 * `packages/shared/types/participant.ts`). AUCUN transport ne le sert ainsi :
 * la LISTE REST (`messageSchema.sender` est `userMinimalSchema`) et
 * `message:new` (`buildSenderPayload`, `SocketIOMessageSender`, #24665)
 * portent `username` à la RACINE. Sans ce repli, ni l'historique ni le
 * premier message d'un nouveau venu ne menaient au profil.
 *
 * **Jamais pour un anonyme** : son `username` à plat est le pseudo `ano_…` de
 * sa session, pas l'adresse d'un profil (`resolveAnonymousSenderIdentity`,
 * gateway). Sans `userId`, aucun compte n'est derrière : rien à replier.
 */
type WireSender = NonNullable<Message['sender']> & { readonly username?: string | null };

export function withSenderAccount<T extends Message>(message: T): T {
  /* La charge REST est PLUS LARGE que le type déclaré : `username` à la racine
     n'existe que sur le fil, jamais dans `Participant`. */
  const sender = message.sender as WireSender | undefined;
  if (sender === undefined || sender === null) return message;
  if (typeof sender.user?.username === 'string' && sender.user.username !== '') return message;
  if (sender.type === 'anonymous' || typeof sender.userId !== 'string') return message;
  if (typeof sender.username !== 'string' || sender.username === '') return message;
  return {
    ...message,
    sender: { ...sender, user: { ...sender.user, id: sender.user?.id ?? sender.userId, username: sender.username } },
  };
}
