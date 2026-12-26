import { z } from 'zod';

/**
 * L'AGENT MEESHY EN PRIVÉ (#24284) — le contrat entre la passerelle et les trois clients.
 *
 * Chacun l'active dans ses réglages : rien ne part vers le fournisseur d'IA avant l'accord
 * `ai-agent`. Aucun réglage n'est obligatoire, et aucun ne change ce que l'agent a le droit
 * de lire : ils ne disent que la manière de répondre.
 */
export const AGENT_TONES = ['friendly', 'direct', 'funny', 'calm'] as const;
export type AgentTone = (typeof AGENT_TONES)[number];

export const AGENT_REPLY_LENGTHS = ['short', 'medium', 'long'] as const;
export type AgentReplyLength = (typeof AGENT_REPLY_LENGTHS)[number];

/** Questions répondues par personne et par jour. */
export const AGENT_ASSISTANT_DAILY_LIMIT = 30;

export const AGENT_TOPIC_MAX_LENGTH = 60;
export const AGENT_TOPICS_MAX = 10;

const topicSchema = z
  .string()
  .trim()
  .min(1)
  .max(AGENT_TOPIC_MAX_LENGTH)
  .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u);

const settingsShape = {
  tone: z.enum(AGENT_TONES),
  length: z.enum(AGENT_REPLY_LENGTHS),
  language: z.string().regex(/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/).nullable(),
  interests: z.array(topicSchema).max(AGENT_TOPICS_MAX),
  avoid: z.array(topicSchema).max(AGENT_TOPICS_MAX),
} as const;

export const AgentSettingsSchema = z.object(settingsShape);
export type AgentSettings = z.infer<typeof AgentSettingsSchema>;

export const AgentSettingsPatchSchema = AgentSettingsSchema.partial().strict();
export type AgentSettingsPatch = z.infer<typeof AgentSettingsPatchSchema>;

/** `language: null` : la langue du message auquel l'agent répond. */
export const AGENT_SETTINGS_DEFAULTS: AgentSettings = {
  tone: 'friendly',
  length: 'short',
  language: null,
  interests: [],
  avoid: [],
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Les réglages stockés, défaut par défaut : une valeur illisible ne retire que la sienne. */
export function readAgentSettings(stored: unknown): AgentSettings {
  if (!isRecord(stored)) return AGENT_SETTINGS_DEFAULTS;
  const tone = settingsShape.tone.safeParse(stored.tone);
  const length = settingsShape.length.safeParse(stored.length);
  const language = settingsShape.language.safeParse(stored.language);
  const interests = settingsShape.interests.safeParse(stored.interests);
  const avoid = settingsShape.avoid.safeParse(stored.avoid);
  return {
    tone: tone.success ? tone.data : AGENT_SETTINGS_DEFAULTS.tone,
    length: length.success ? length.data : AGENT_SETTINGS_DEFAULTS.length,
    language: language.success ? language.data : AGENT_SETTINGS_DEFAULTS.language,
    interests: interests.success ? interests.data : AGENT_SETTINGS_DEFAULTS.interests,
    avoid: avoid.success ? avoid.data : AGENT_SETTINGS_DEFAULTS.avoid,
  };
}

/** Ce que `GET /me/agent` rend, et que chaque écriture de cette famille rend aussi. */
export type AgentAssistantState = {
  /** `false` : coupé par l'administration, ou pas encore déployé. L'écran le dit, sans interrupteur mort. */
  readonly available: boolean;
  /** Le sous-traitant d'IA qui lira les messages (`anthropic`, `openai`), dit AVANT l'accord ; `null` si inconnu. */
  readonly provider: string | null;
  readonly granted: boolean;
  readonly grantedAt: string | null;
  /** La version de politique qu'un accord doit citer (`PUT /me/agent`). */
  readonly policyVersion: string;
  /** Le tête-à-tête avec l'agent ; `null` tant que la personne ne l'a pas activé. */
  readonly conversationId: string | null;
  readonly quota: { readonly limit: number; readonly remaining: number };
  readonly settings: AgentSettings;
};
