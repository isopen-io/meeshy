/**
 * LES CHOIX DE L'AGENT MEESHY (#24284), sans `zod` : le web les lit sans embarquer le
 * validateur de la passerelle. `agent-assistant.ts` les réexporte et les valide.
 */
export const AGENT_TONES = ['friendly', 'direct', 'funny', 'calm'] as const;
export type AgentTone = (typeof AGENT_TONES)[number];

export const AGENT_REPLY_LENGTHS = ['short', 'medium', 'long'] as const;
export type AgentReplyLength = (typeof AGENT_REPLY_LENGTHS)[number];

export const AGENT_TOPIC_MAX_LENGTH = 60;
export const AGENT_TOPICS_MAX = 10;
