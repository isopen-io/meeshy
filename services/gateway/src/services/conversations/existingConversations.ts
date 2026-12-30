type Membership = { readonly conversationId: string };
type Identified = { readonly id: string };

/**
 * #26888 — les appartenances d'un compte, chacune avec SA conversation, lues en
 * deux temps. Une appartenance peut survivre à sa conversation ; la relation
 * Prisma étant requise, la demander dans la même lecture ferait rejeter la
 * liste entière pour cette seule ligne. Ici elle est écartée, les autres
 * restent servies. Le coût ne change pas : sur MongoDB, Prisma fait déjà une
 * seconde requête pour servir une relation.
 */
export async function withExistingConversations<Row extends Membership, Conversation extends Identified>(
  memberships: readonly Row[],
  read: (ids: string[]) => Promise<readonly Conversation[]>,
): Promise<(Row & { readonly conversation: Conversation })[]> {
  if (memberships.length === 0) return [];
  const conversations = await read([...new Set(memberships.map((row) => row.conversationId))]);
  const byId = new Map(conversations.map((conversation) => [conversation.id, conversation]));
  return memberships.flatMap((row) => {
    const conversation = byId.get(row.conversationId);
    return conversation === undefined ? [] : [{ ...row, conversation }];
  });
}
