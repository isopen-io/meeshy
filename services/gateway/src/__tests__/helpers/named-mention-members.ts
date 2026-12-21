/**
 * Un double de `participant.findMany` pour qui veut que les NOMMÉS d'une
 * mention soient des participants vivants (#24377) : il rend une ligne par
 * `User.id` du rétrécissement `userId: { in: [...] }` que porte la lecture
 * des destinataires de `mention:created`, et rien aux autres lectures — dont
 * celle des demandes de message en attente, qui ne retient donc personne.
 *
 * Depuis #24377, un nommé sans participation ne reçoit rien d'une conversation
 * qui ne se lit pas sans y participer : un harnais qui veut voir partir
 * `mention:created` doit donc dire que le nommé est membre, au lieu de rendre
 * une liste vide à toute lecture.
 */
export function namedMentionMembers(args: unknown): Array<{ id: string; userId: string }> {
  const where = JSON.stringify((args as { where?: unknown } | undefined)?.where ?? {});
  if (where.includes('"messageRequestAt"')) return [];
  const match = /"userId":\{"in":(\[[^\]]*\])\}/.exec(where);
  if (!match) return [];
  const ids = JSON.parse(match[1]) as string[];
  return ids.map((userId) => ({ id: `p-${userId}`, userId }));
}
