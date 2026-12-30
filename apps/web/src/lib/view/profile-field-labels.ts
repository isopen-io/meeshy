import type { ProfileEditField } from '@/lib/api/profile-edit-queue';
import type { InterfaceCatalogKey } from '@/lib/i18n-catalog';

/** Le nom que l'écran donne à chaque champ du profil, pour dire lequel est refusé. */
export const PROFILE_FIELD_LABELS = {
  displayName: 'profile.display_name',
  firstName: 'profile.first_name',
  lastName: 'profile.last_name',
  bio: 'profile.bio',
  systemLanguage: 'profile.language.primary',
  regionalLanguage: 'profile.language.regional',
  customDestinationLanguage: 'profile.language.custom',
} as const satisfies Readonly<Record<ProfileEditField, InterfaceCatalogKey>>;
