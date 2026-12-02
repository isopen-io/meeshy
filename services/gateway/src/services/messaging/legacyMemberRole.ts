const LEGACY_MEMBER_ROLES: Readonly<Record<string, string>> = {
  CREATOR: 'admin',
  ADMIN: 'admin',
  MODERATOR: 'moderator',
  MEMBER: 'member',
  USER: 'member',
};

/**
 * Le rang de conversation d'un document `ConversationMember` hérité, recréé
 * en `Participant` par le pont de `MessagingService` : un rôle inconnu ou
 * absent vaut `member`.
 */
export function legacyMemberRole(role: unknown): string {
  return typeof role === 'string' && Object.hasOwn(LEGACY_MEMBER_ROLES, role) ? LEGACY_MEMBER_ROLES[role] : 'member';
}
