/**
 * L'ACCORD DONNÉ À L'AGENT MEESHY (#24284) — la loi unique, lue avant chaque envoi au modèle.
 *
 * La personne accepte un TEXTE (la politique) et un DESTINATAIRE (le fournisseur nommé à
 * l'écran). Si l'un des deux change, son accord ne vaut plus et l'écran le redemande.
 */
export type AgentConsentTerms = {
  readonly policyVersion: string;
  /** `null` : le service ne répond pas, on ne sait pas qui lirait les messages. */
  readonly provider: string | null;
};

type StoredAgentConsent = {
  readonly consentedAt: Date | string | null | undefined;
  readonly version: string | null | undefined;
};

/** La version servie par `GET /me/agent`, citée par `PUT /me/agent` et gardée avec l'accord. */
export const agentConsentVersion = ({ policyVersion, provider }: AgentConsentTerms): string =>
  provider ? `${policyVersion}:${provider}` : policyVersion;

/** Fournisseur inconnu : la politique seule décide. Rien ne part au modèle dans cet état. */
export const isAgentConsentCurrent = ({ consentedAt, version }: StoredAgentConsent, terms: AgentConsentTerms): boolean => {
  if (!consentedAt || !version) return false;
  return terms.provider ? version === agentConsentVersion(terms) : version.startsWith(`${terms.policyVersion}:`);
};
