import type { QueryClient } from '@tanstack/react-query';

import { uploadProfileImage, type ImageUploadProgress } from '@/lib/profile/image-upload';
import type { UPLOAD_FORMAT_REFUSED } from '@/lib/media/heif';
import { keepOwnVitrine } from '@/lib/profile/served-vitrine';

import type { AccountVault } from './accounts';
import { relistConversations } from './conversations';
import { boundToIdentity, IDENTITY_CHANGED } from './identity-bound';
import { repaintMyPortrait, repaintProfile } from './my-portrait';
import {
  LANGUAGE_PATCH_KEYS,
  MY_PROFILE_QUERY_KEY,
  patchMyImage,
  patchMyProfile,
  validateProfilePatch,
  type MyProfile,
  type ProfileDeps,
  type ProfileImageKind,
  type ProfilePatch,
} from './profile';
import { publicProfileQueryKey, type PublicProfileView } from './public-profile';
import { applyProfilePatch, profileEditsOf, withPendingEdits, type ProfileEditField, type ProfileEditQueue } from './profile-edit-queue';
import { holdProfileEdit, noteProfileTaken, sessionFieldsOfProfile } from './served-profile-session';
import type { SessionProfileFields, SessionStoreApi, SessionUser } from './session';

/**
 * **LES GESTES DU PROFIL, OPTIMISTES** (#6289) — CLAUDE.md § Optimistic
 * Updates : instantané → application locale → réseau → retour arrière. Miroir
 * `ProfileView.saveProfile()` (`ProfileView.swift:842-923`).
 *
 * **Deux lieux, écrits ensemble.** Le cache du profil (ce que l'écran peint) et
 * la SESSION (ce que le Prisme de tout le produit lit, `useReaderLanguages`).
 * Écrire le seul cache laisserait la liste des conversations dans l'ancienne
 * langue pendant que le profil affiche la nouvelle — le Prisme ANNONCÉ sans
 * être APPLIQUÉ (CLAUDE.md § Prisme, cycle 123).
 *
 * **Une langue confirmée relit la liste.** Les aperçus que la passerelle sert
 * ne portent que les traductions vers le Prisme qu'elle CONNAÎT
 * (`buildLastMessagePreviewTranslations`, `services/gateway/src/routes/
 * conversations/utils/last-message-preview.ts:71`) : changer de langue
 * principale bascule sur-le-champ les aperçus dont la traduction est déjà là,
 * et la relecture apporte les autres. Relire AVANT la confirmation servirait
 * encore l'ancien Prisme.
 *
 * **Hors ligne, l'édition s'applique et entre en file** (#6325) — comme iOS
 * (`SettingsActionQueue`) : elle est persistée par champ (`profile-edit-queue.ts`)
 * et part d'elle-même au retour du réseau (`profile-edits.ts`). Une photo, elle,
 * a besoin du réseau.
 */

export type ProfileActionDeps = ProfileDeps & {
  readonly queryClient: QueryClient;
  readonly session: SessionStoreApi;
  /** La liste des comptes de l'appareil (#8886). */
  readonly accounts: Pick<AccountVault, 'refreshUser'>;
  readonly isOnline: () => boolean;
  /** La file des éditions hors ligne du compte (#6325) ; absente, une édition hors ligne est refusée. */
  readonly edits?: ProfileEditQueue | null;
};

export type ProfileEditOutcome =
  | { readonly status: 'saved' }
  /** Appliquée ici, elle partira au retour du réseau. */
  | { readonly status: 'queued' }
  | { readonly status: 'offline' }
  | { readonly status: 'invalid'; readonly field: string }
  | { readonly status: 'refused'; readonly error: string; readonly field?: string };

export { applyProfilePatch };

const emptyAsNull = (value: string | undefined): string | null | undefined =>
  value === undefined ? undefined : value === '' ? null : value;

function sessionFieldsOfPatch(patch: ProfilePatch): SessionProfileFields {
  const regionalLanguage = emptyAsNull(patch.regionalLanguage);
  const customDestinationLanguage = emptyAsNull(patch.customDestinationLanguage);
  return {
    ...(patch.displayName === undefined ? {} : { displayName: patch.displayName }),
    ...(patch.systemLanguage === undefined ? {} : { systemLanguage: patch.systemLanguage }),
    ...(regionalLanguage === undefined ? {} : { regionalLanguage }),
    ...(customDestinationLanguage === undefined ? {} : { customDestinationLanguage }),
  };
}

function sessionFieldsOfUser(user: SessionUser): SessionProfileFields {
  return {
    displayName: user.displayName ?? null,
    avatar: user.avatar ?? null,
    ...(user.systemLanguage === undefined ? {} : { systemLanguage: user.systemLanguage }),
    regionalLanguage: user.regionalLanguage ?? null,
    customDestinationLanguage: user.customDestinationLanguage ?? null,
  };
}

/**
 * **MA FICHE PUBLIQUE SUIT MON PROFIL** (#8881) — `/u/<moi>` lit une AUTRE
 * clé (`publicProfileQueryKey`), persistée et servie par la passerelle sous
 * `Cache-Control: max-age=60` : sans cette projection, la photo et la bannière
 * qu'on vient de poser y restaient les anciennes jusqu'à la revalidation. Seul
 * ce que le porteur écrit est recopié — la relation et les compteurs restent
 * ceux que le serveur a servis.
 */
function confirmOntoPublicProfile(queryClient: QueryClient, profile: MyProfile): void {
  queryClient.setQueryData<PublicProfileView>(publicProfileQueryKey(profile.username), (view) =>
    view === undefined
      ? view
      : {
          ...view,
          profile: {
            ...view.profile,
            displayName: profile.displayName,
            avatar: profile.avatar,
            banner: profile.banner,
            bio: profile.bio === '' ? null : profile.bio,
          },
        },
  );
}

/**
 * La valeur SERVIE s'écrit partout où le porteur se voit : le cache du profil,
 * la session (en-tête, réglages, rail des stories), ma fiche publique et la
 * ligne de mon compte dans la liste de l'appareil (#8886) — celle que la
 * connexion et « Changer de compte » affichent.
 *
 * Le décor (#10632) n'est composé que par `GET /me` : une réponse de `PATCH`
 * qui ne le sert pas ne dit rien de lui, et le cache garde le sien. De même
 * pour ma ville et ma voix (#19342).
 *
 * Une relecture de `GET /me` encore EN VOL est annulée d'abord (#18914) :
 * partie pendant le `PATCH`, lue avant son écriture, elle arrivait après la
 * confirmation et faisait reculer le cache, la session et la ligne du compte.
 * La date servie est notée : aucune copie plus ancienne ne la défait ensuite.
 *
 * Les éditions encore EN FILE (#6325) recouvrent la réponse, sauf celle qui
 * vient de partir (`sent`) : la passerelle ne les connaît pas encore.
 */
async function confirm(deps: ProfileActionDeps, answer: MyProfile, sent?: ProfileEditField): Promise<void> {
  await deps.queryClient.cancelQueries({ queryKey: MY_PROFILE_QUERY_KEY });
  /* Le compte a changé pendant l'annulation : rien de celui-ci ne s'écrit dans la session du suivant (#8682). */
  if (heldUser(deps.session)?.id !== answer.id) return;
  const served = withPendingEdits(answer, deps.edits, sent);
  const held = deps.queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY);
  const decorated = served.profileDecor === undefined && held?.profileDecor !== undefined ? { ...served, profileDecor: held.profileDecor } : served;
  const profile = keepOwnVitrine(decorated, held);
  noteProfileTaken(deps.queryClient, profile);
  deps.queryClient.setQueryData(MY_PROFILE_QUERY_KEY, profile);
  deps.session.getState().updateUser(sessionFieldsOfProfile(profile));
  confirmOntoPublicProfile(deps.queryClient, profile);
  const user = heldUser(deps.session);
  if (user !== undefined) deps.accounts.refreshUser(user);
}

const heldUser = (session: SessionStoreApi): SessionUser | undefined => {
  const state = session.getState().session;
  return state.status === 'authenticated' ? state.user : undefined;
};

const touchesPrism = (patch: ProfilePatch): boolean => LANGUAGE_PATCH_KEYS.some((key) => patch[key] !== undefined);

const NAME_PATCH_KEYS = ['displayName', 'firstName', 'lastName'] as const;

/** #8890 — mon nom, recopié dans chaque charge qui me montre, suit la valeur SERVIE (même loi que la photo, `my-portrait.ts`). */
function repaintMyName(queryClient: QueryClient, patch: ProfilePatch, profile: MyProfile): void {
  if (!NAME_PATCH_KEYS.some((key) => patch[key] !== undefined)) return;
  const { displayName, firstName, lastName, username } = profile;
  repaintProfile(queryClient, { userId: profile.id, name: { displayName, firstName, lastName, username } });
}

export async function performProfileEdit(params: {
  readonly patch: ProfilePatch;
  readonly deps: ProfileActionDeps;
}): Promise<ProfileEditOutcome> {
  const { deps } = params;
  const validated = validateProfilePatch(params.patch);
  if (!validated.ok) return { status: 'invalid', field: validated.field };
  if (!deps.isOnline()) return deps.edits == null ? { status: 'offline' } : queueProfileEdit(deps, deps.edits, validated.patch);

  const release = holdProfileEdit(deps.queryClient, deps.session);
  try {
    return await editProfile(deps, validated.patch);
  } finally {
    release();
  }
}

/** Applique une édition à l'écran et à la session, sans rien envoyer. */
export function applyProfileEdit(deps: Pick<ProfileActionDeps, 'queryClient' | 'session'>, patch: ProfilePatch): void {
  deps.queryClient.setQueryData<MyProfile>(MY_PROFILE_QUERY_KEY, (profile) => (profile === undefined ? profile : applyProfilePatch(profile, patch)));
  deps.session.getState().updateUser(sessionFieldsOfPatch(patch));
}

/** La réponse de la passerelle à un `PATCH` : partout où le porteur se voit, elle remplace la forme tapée. */
export async function settleProfileEdit(deps: ProfileActionDeps, patch: ProfilePatch, served: MyProfile, sent?: ProfileEditField): Promise<void> {
  await confirm(deps, served, sent);
  repaintMyName(deps.queryClient, patch, served);
  if (touchesPrism(patch)) relistConversations(deps.queryClient);
}

async function queueProfileEdit(deps: ProfileActionDeps, edits: ProfileEditQueue, patch: ProfilePatch): Promise<ProfileEditOutcome> {
  await deps.queryClient.cancelQueries({ queryKey: MY_PROFILE_QUERY_KEY });
  const shown: Partial<Record<ProfileEditField, string | null>> = deps.queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY) ?? heldUser(deps.session) ?? {};
  profileEditsOf(patch, shown).forEach((edit) => {
    const replaced = edits.pending().find((pending) => pending.field === edit.field);
    edits.enqueue(edit.field, replaced === undefined ? edit : { ...edit, previous: replaced.previous });
  });
  applyProfileEdit(deps, patch);
  return { status: 'queued' };
}

async function editProfile(deps: ProfileActionDeps, patch: ProfilePatch): Promise<ProfileEditOutcome> {
  await deps.queryClient.cancelQueries({ queryKey: MY_PROFILE_QUERY_KEY });
  const profileSnapshot = deps.queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY);
  const userSnapshot = heldUser(deps.session);
  /* Ce geste remplace celui que la file tenait sur le même champ ; un refus l'y remet. */
  const replaced = (deps.edits?.pending() ?? []).filter(({ field }) => patch[field] !== undefined);
  replaced.forEach(({ field }) => deps.edits?.remove(field));

  applyProfileEdit(deps, patch);

  const result = await patchMyProfile(deps, patch);

  if (!result.ok) {
    replaced.forEach((edit) => deps.edits?.enqueue(edit.field, edit));
    if (profileSnapshot !== undefined) deps.queryClient.setQueryData(MY_PROFILE_QUERY_KEY, profileSnapshot);
    if (userSnapshot !== undefined) deps.session.getState().updateUser(sessionFieldsOfUser(userSnapshot));
    return { status: 'refused', error: result.error, ...(result.field === undefined ? {} : { field: result.field }) };
  }

  await settleProfileEdit(deps, patch, result.data);
  return { status: 'saved' };
}

export type ImageUpdateOutcome =
  | { readonly status: 'saved'; readonly url: string; readonly bytesSent: number }
  | { readonly status: 'offline' }
  | { readonly status: 'cancelled' }
  | { readonly status: 'unreadable' }
  | { readonly status: 'refused'; readonly error: string; readonly code?: typeof UPLOAD_FORMAT_REFUSED };

export type ImageUpdateDeps = ProfileActionDeps & {
  readonly recompress?: (file: Blob, kind: ProfileImageKind) => Promise<Blob>;
};

/**
 * **CHANGER SA PHOTO OU SA BANNIÈRE** — le chemin d'iOS
 * (`ProfileView.uploadAvatar`, `:925-943`) : recompresser, téléverser par
 * `POST attachments.upload` (`uploadProfileImage`, partagé avec
 * l'administration — #8217), puis poser l'URL servie par `PATCH /users/me/avatar` ou
 * `/banner`. L'APERÇU local est tenu par l'écran, jamais par ce cache : une URL
 * `blob:` persistée survivrait au rechargement sans rien désigner.
 *
 * `bytesSent` est la taille RÉELLEMENT montée — la preuve que la
 * recompression a eu lieu, pas une estimation.
 */
type ImageUpdateParams = {
  readonly kind: ProfileImageKind;
  readonly file: Blob;
  readonly signal?: AbortSignal;
  readonly onProgress?: ImageUploadProgress;
  readonly deps: ImageUpdateDeps;
};

/** Tenue comme une édition de profil (`holdProfileEdit`) : une relecture de
 * `GET /me` servie pendant le téléversement ou le `PATCH` ne touche pas la session. */
export async function performImageUpdate(params: ImageUpdateParams): Promise<ImageUpdateOutcome> {
  const release = holdProfileEdit(params.deps.queryClient, params.deps.session);
  try {
    return await updateImage(params);
  } finally {
    release();
  }
}

async function updateImage(params: ImageUpdateParams): Promise<ImageUpdateOutcome> {
  const { kind, file, signal, onProgress } = params;
  const deps = { ...params.deps, transport: boundToIdentity(params.deps.transport) };
  const upload = await uploadProfileImage({ kind, file, deps, ...(signal === undefined ? {} : { signal }), ...(onProgress === undefined ? {} : { onProgress }) });
  if (upload.status !== 'uploaded') return upload;
  const { url, bytesSent } = upload;

  const result = await patchMyImage(deps, kind, url);
  if (!result.ok) return result.code === IDENTITY_CHANGED ? { status: 'cancelled' } : { status: 'refused', error: result.error };

  await confirm(deps, result.data);
  repaintMyPortrait(deps.queryClient, { userId: result.data.id, avatar: result.data.avatar, banner: result.data.banner });
  return { status: 'saved', url, bytesSent };
}
