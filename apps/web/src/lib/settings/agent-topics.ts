import { AGENT_TOPIC_MAX_LENGTH, AGENT_TOPICS_MAX } from '@meeshy/shared/types/agent-assistant-options';

/**
 * **UN SUJET DE L'AGENT SE JUGE AVANT DE PARTIR** (#24284) — la règle de la passerelle (`topicSchema`,
 * `@meeshy/shared/types/agent-assistant`) redite ici sans `zod`, et miroir d'`AgentTopicRule` (iOS). Son
 * témoin confronte les deux : ce que l'écran accepte, la passerelle l'accepte.
 */
const LINE_OR_CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/u;

export function cleanedAgentTopic(raw: string): string | null {
  const topic = raw.trim();
  if (topic === '' || topic.length > AGENT_TOPIC_MAX_LENGTH || LINE_OR_CONTROL.test(topic)) return null;
  return topic;
}

/** La liste avec ce sujet au bout ; `null` quand il est refusé, déjà là, ou que la liste est pleine. */
export function withAgentTopic(topics: readonly string[], raw: string): readonly string[] | null {
  const topic = cleanedAgentTopic(raw);
  if (topic === null || topics.length >= AGENT_TOPICS_MAX) return null;
  const folded = topic.toLocaleLowerCase();
  return topics.some((known) => known.toLocaleLowerCase() === folded) ? null : [...topics, topic];
}
