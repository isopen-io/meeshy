/**
 * L'AGENT MEESHY A UN SEUL COMPTE, ET IL DIT QU'IL EST UNE IA (#24282, #24283).
 *
 * Avant ce module, l'agent publiait sous l'identité de vrais membres : 1 424 messages
 * signés de personnes qui ne les avaient pas écrits. Un message d'agent n'a désormais
 * qu'un auteur possible, et cet auteur se reconnaît à DEUX choses ensemble : ce pseudo ET
 * le rôle plateforme `AGENT`. Le pseudo seul ne suffit pas : un compte qui le porterait
 * déjà avant sa réservation resterait celui d'une personne.
 */
export const OFFICIAL_AGENT_USERNAME = 'meeshy_ia';
export const OFFICIAL_AGENT_DISPLAY_NAME = 'Meeshy';
export const OFFICIAL_AGENT_ROLE = 'AGENT';

type AgentCandidate = {
  readonly username?: string | null;
  readonly role?: string | null;
};

export const isOfficialAgentAccount = (account: AgentCandidate | null | undefined): boolean =>
  account?.username === OFFICIAL_AGENT_USERNAME && account.role === OFFICIAL_AGENT_ROLE;

const foldedUsername = (username: string): string =>
  username.normalize('NFKC').trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

const RESERVED_FOLDED = new Set([foldedUsername(OFFICIAL_AGENT_USERNAME), 'meeshyai', 'agentmeeshy', 'meeshyagent']);

/**
 * Les pseudos qu'aucune personne ne prend, à la ponctuation et à la casse près :
 * `Meeshy.IA` et `meeshy-ia` se liraient comme l'agent.
 */
export const isReservedAgentUsername = (username: string): boolean => RESERVED_FOLDED.has(foldedUsername(username));
