import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { PRIVACY_PREFERENCE_DEFAULTS } from '@meeshy/shared/types/preferences/privacy';
import { OFFICIAL_AGENT_DISPLAY_NAME, OFFICIAL_AGENT_ROLE, OFFICIAL_AGENT_USERNAME } from '@meeshy/shared/utils/official-agent';
import { forgetOfficialAgentId, officialAgentId } from './account';

type SeedLogger = { info(message: string): void; error(message: string, error?: unknown): void };
type SeedPrisma = Pick<PrismaClient, 'user'>;

/** `.invalid` ne se résout jamais (RFC 2606) : aucun e-mail ne part, aucun mot de passe ne se réinitialise. */
const AGENT_EMAIL = 'meeshy-ia@agent.meeshy.invalid';

const AGENT_PRIVACY: Prisma.InputJsonObject = {
  ...(PRIVACY_PREFERENCE_DEFAULTS as Prisma.InputJsonObject),
  hideProfileFromSearch: true,
  allowContactRequests: false,
  allowGroupInvites: false,
  acceptCallsFromNonContacts: false,
  showOnlineStatus: false,
  showLastSeen: false,
  notifyContactsOnReturn: false,
};

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';

/**
 * Le compte officiel de l'agent (#24283), posé à chaque démarrage s'il manque.
 *
 * Il n'a ni mot de passe, ni adresse vérifiable, ni pouvoir : le rôle `AGENT` n'ouvre rien.
 * Un compte de PERSONNE qui porterait déjà ce pseudo n'est jamais adopté : l'agent reste
 * alors indisponible et le journal le dit, plutôt que de parler au nom de quelqu'un.
 */
export async function ensureOfficialAgentAccount(prisma: SeedPrisma, logger: SeedLogger): Promise<void> {
  forgetOfficialAgentId(prisma);
  if (await officialAgentId(prisma)) return;

  const holder = await prisma.user.findFirst({
    where: { username: { equals: OFFICIAL_AGENT_USERNAME, mode: 'insensitive' } },
    select: { id: true },
  });
  if (holder) {
    logger.error(`[INIT] ❌ Le pseudo « ${OFFICIAL_AGENT_USERNAME} » appartient à un autre compte : l'agent Meeshy reste indisponible`);
    return;
  }

  const data: Prisma.UserCreateInput = {
    username: OFFICIAL_AGENT_USERNAME,
    email: AGENT_EMAIL,
    emailVerifiedAt: null,
    password: null,
    firstName: OFFICIAL_AGENT_DISPLAY_NAME,
    lastName: 'IA',
    displayName: OFFICIAL_AGENT_DISPLAY_NAME,
    bio: 'Intelligence artificielle de Meeshy. Je peux me tromper.',
    role: OFFICIAL_AGENT_ROLE,
    isActive: true,
    systemLanguage: 'fr',
    userPreferences: { create: { privacy: AGENT_PRIVACY } },
  };

  try {
    await prisma.user.create({ data, select: { id: true } });
    logger.info('[INIT] ✅ Compte officiel de l\'agent Meeshy semé');
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    forgetOfficialAgentId(prisma);
    if (await officialAgentId(prisma)) return;
    logger.error('[INIT] ❌ Une donnée du compte de l\'agent Meeshy est déjà prise : il reste indisponible', error);
  } finally {
    forgetOfficialAgentId(prisma);
  }
}
