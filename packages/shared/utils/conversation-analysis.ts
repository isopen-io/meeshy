/**
 * Ce que l'assistant a le droit de GARDER d'une conversation (#26374).
 *
 * Un résumé, des sujets, un instantané d'analyse ou un profil observé RACONTENT
 * les messages : rangés, ils leur survivent. Une conversation qui a une durée de
 * vie (#26334) ne laisse donc rien ranger, et l'assistant n'y apprend rien.
 */

/**
 * La seule colonne que la loi interroge. Elle est requise : une lecture qui ne la
 * projette pas ne compile pas, et ce qui arriverait quand même sans elle vaut
 * « durée inconnue », donc rien à garder.
 */
export type ConversationLifetimeSetting = { readonly messageLifetimeSeconds: number | null };

export const CONVERSATION_LIFETIME_SELECT = { messageLifetimeSeconds: true } as const;

/** Une analyse de cette conversation peut-elle être rangée, ou servie si elle l'est déjà ? */
export const conversationMayKeepAnalysis = (conversation: ConversationLifetimeSetting | null | undefined): boolean =>
  conversation?.messageLifetimeSeconds === null;

/** Les sujets que l'assistant a déjà abordés, bornés à la vie des messages qui les portent. */
export function analysisTopicsWithinLifetime<T extends { readonly timestamp: number }>(
  topics: readonly T[],
  conversation: ConversationLifetimeSetting | null | undefined,
  now: Date,
): T[] {
  if (conversationMayKeepAnalysis(conversation)) return [...topics];
  const lifetimeSeconds = conversation?.messageLifetimeSeconds;
  if (lifetimeSeconds == null) return [];
  return topics.filter(({ timestamp }) => timestamp + lifetimeSeconds * 1000 > now.getTime());
}
