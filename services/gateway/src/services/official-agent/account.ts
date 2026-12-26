import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { OFFICIAL_AGENT_ROLE, OFFICIAL_AGENT_USERNAME } from '@meeshy/shared/utils/official-agent';

/**
 * QUI est l'agent (#24282, #24283) — la réponse unique, lue par les ponts qui publient en
 * son nom, par la conversation privée et par les portes qui l'écartent.
 *
 * Trouvé, il se garde cinq minutes par client Prisma : un compte désactivé par l'administration
 * fait donc taire l'agent sans redémarrage. L'ABSENCE ne se garde qu'une minute, parce que le
 * compte se sème au démarrage et que d'ici là tout est refusé.
 */
type AgentAccountPrisma = Pick<PrismaClient, 'user'>;

const PRESENCE_TTL_MS = 5 * 60_000;
const ABSENCE_TTL_MS = 60_000;

type Known = { readonly id: string | null; readonly until: number };

const knownByClient = new WeakMap<object, Known>();

export async function officialAgentId(prisma: AgentAccountPrisma, now: () => number = Date.now): Promise<string | null> {
  const known = knownByClient.get(prisma);
  if (known && known.until > now()) return known.id;
  const account = await prisma.user.findFirst({
    where: { username: OFFICIAL_AGENT_USERNAME, role: OFFICIAL_AGENT_ROLE, isActive: true },
    select: { id: true },
  });
  const id = account?.id ?? null;
  knownByClient.set(prisma, { id, until: now() + (id ? PRESENCE_TTL_MS : ABSENCE_TTL_MS) });
  return id;
}

/**
 * Le compte de l'agent, DÉSACTIVÉ compris : effacer ce qu'il a écrit ne dépend pas de son droit à parler. L'identifiant
 * ne change jamais, celui déjà trouvé suffit.
 */
export async function officialAgentIdEvenDisabled(prisma: AgentAccountPrisma): Promise<string | null> {
  const known = knownByClient.get(prisma)?.id;
  if (known) return known;
  const account = await prisma.user.findFirst({
    where: { username: OFFICIAL_AGENT_USERNAME, role: OFFICIAL_AGENT_ROLE },
    select: { id: true },
  });
  return account?.id ?? null;
}

export const forgetOfficialAgentId = (prisma: AgentAccountPrisma): void => {
  knownByClient.delete(prisma);
};

/** L'identifiant déjà trouvé, sans lire la base : pour les chemins qui ne peuvent pas attendre. */
export const knownOfficialAgentId = (prisma: object): string | null => knownByClient.get(prisma)?.id ?? null;
