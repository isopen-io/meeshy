import { createOfflineQueue, type OfflineQueue } from '../offline-queue';
import type { SafeStorage } from '../storage';
import type { MyProfile, ProfilePatch } from './profile';

/**
 * **LA FILE DES ÉDITIONS DE PROFIL** (#6325) — un prénom, une bio ou une langue
 * changés hors ligne : persistés par compte et PAR CHAMP, miroir de la file des
 * gestes de rangée (`row-gestures.ts`) et de `SettingsActionQueue` (iOS).
 *
 * Chaque entrée garde la valeur CONFIRMÉE qu'elle remplace (`previous`), pour
 * qu'un refus au rejeu la rende. Une seconde édition du même champ remplace la
 * première à sa place, sans perdre cette valeur. Le rejeu vit dans
 * `profile-edits.ts` : ce module-ci ne tire ni le port ni son décodeur.
 */
export const PROFILE_EDIT_FIELDS = [
  'displayName',
  'firstName',
  'lastName',
  'bio',
  'systemLanguage',
  'regionalLanguage',
  'customDestinationLanguage',
] as const satisfies readonly (keyof ProfilePatch)[];

export type ProfileEditField = (typeof PROFILE_EDIT_FIELDS)[number];

export type ProfileEdit = { readonly field: ProfileEditField; readonly value: string; readonly previous: string | null };

export type ProfileEditQueue = OfflineQueue<ProfileEdit>;

export const profileEditsStorageKey = (userId: string): string => `meeshy.profile-edits.u_${userId}`;

const isField = (value: unknown): value is ProfileEditField => (PROFILE_EDIT_FIELDS as readonly unknown[]).includes(value);

/** Le stockage est une FRONTIÈRE DE CONFIANCE : une entrée qui n'a pas exactement la forme d'une édition est écartée. */
export function parseProfileEdit(raw: unknown): ProfileEdit | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { field, value, previous } = raw as Readonly<Record<string, unknown>>;
  if (!isField(field) || typeof value !== 'string') return null;
  if (previous !== null && typeof previous !== 'string') return null;
  return { field, value, previous };
}

export const profileEditQueueFor = (storage: SafeStorage, userId: string): ProfileEditQueue =>
  createOfflineQueue<ProfileEdit>({ storage, key: profileEditsStorageKey(userId), parse: parseProfileEdit });

const clearable = (value: string | undefined, current: string | null): string | null =>
  value === undefined ? current : value === '' ? null : value;

export function applyProfilePatch(profile: MyProfile, patch: ProfilePatch): MyProfile {
  return {
    ...profile,
    displayName: patch.displayName ?? profile.displayName,
    firstName: patch.firstName ?? profile.firstName,
    lastName: patch.lastName ?? profile.lastName,
    bio: patch.bio ?? profile.bio,
    systemLanguage: patch.systemLanguage ?? profile.systemLanguage,
    regionalLanguage: clearable(patch.regionalLanguage, profile.regionalLanguage),
    customDestinationLanguage: clearable(patch.customDestinationLanguage, profile.customDestinationLanguage),
  };
}

/** Une entrée par champ, dans l'ordre du geste ; `shown` porte les valeurs confirmées. */
export const profileEditsOf = (
  patch: ProfilePatch,
  shown: Partial<Readonly<Record<ProfileEditField, string | null>>>,
): readonly ProfileEdit[] =>
  Object.keys(patch)
    .filter(isField)
    .flatMap((field) => {
      const value = patch[field];
      return value === undefined ? [] : [{ field, value, previous: shown[field] ?? null }];
    });

export const patchOfEdits = (edits: readonly ProfileEdit[]): ProfilePatch => Object.fromEntries(edits.map(({ field, value }) => [field, value]));

/** Un profil servi ne connaît pas les éditions en file : elles le recouvrent, sauf celle qu'il confirme (`sent`). */
export function withPendingEdits(profile: MyProfile, edits: ProfileEditQueue | null | undefined, sent?: ProfileEditField): MyProfile {
  const pending = (edits?.pending() ?? []).filter(({ field }) => field !== sent);
  return pending.length === 0 ? profile : applyProfilePatch(profile, patchOfEdits(pending));
}

const queues = new WeakMap<object, () => ProfileEditQueue | null>();

/** Lie la file du compte tenu au client de requêtes : `GET /me` en recouvre ses réponses. */
export function bindProfileEdits(queryClient: object, queue: () => ProfileEditQueue | null): void {
  queues.set(queryClient, queue);
}

export const boundProfileEdits = (queryClient: object | undefined): ProfileEditQueue | null =>
  queryClient === undefined ? null : (queues.get(queryClient)?.() ?? null);
