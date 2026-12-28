import { logger } from '../utils/logger';

/**
 * LA GARDE QUI REND L'IMITATION IMPOSSIBLE (#24282).
 *
 * L'ancien agent publiait sous l'identité de vrais membres, et la passerelle signait ce
 * qu'il demandait. Une réponse ou une réaction d'agent n'a plus qu'un auteur possible : le
 * compte officiel. Compte absent ou illisible ⇒ refus : ne rien publier se rattrape, mettre
 * des mots dans la bouche de quelqu'un, non.
 */
export async function agentMaySignAs(params: {
  readonly officialAgentId: () => Promise<string | null>;
  readonly asUserId: string;
  readonly kind: 'response' | 'reaction';
  readonly conversationId: string;
}): Promise<boolean> {
  const { asUserId, kind, conversationId } = params;
  try {
    const agentId = await params.officialAgentId();
    if (agentId !== null && agentId === asUserId) return true;
    logger.warn(`[Agent] ${kind} refusée : l'auteur n'est pas le compte officiel — conv=${conversationId}`);
    return false;
  } catch (error) {
    logger.error(`[Agent] ${kind} refusée : compte officiel illisible — conv=${conversationId}`, error);
    return false;
  }
}
