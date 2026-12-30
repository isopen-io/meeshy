import * as usersEndpoints from '@meeshy/shared/api/endpoints/users';
import { usernameMaxLength, usernameMinLength, usernamePatternSource } from '@meeshy/shared/types/api-schemas/auth';
import * as z from 'zod/mini';

import type { DataSource } from './config';
import type { ApiFailure, ApiResult, HttpTransport } from './http';
import { decodeMyProfile, type MyProfile } from './profile';

/**
 * **CHANGER CE QUI IDENTIFIE MON COMPTE** (#6326) — mon pseudo (`PATCH /users/me/username`), mon adresse et mon numéro
 * (`/users/me/contact-changes`, #4341). Le mot de passe courant ouvre chaque changement ; un contact ne change qu'une
 * fois la possession du NOUVEAU prouvée : un code reçu par SMS, ou le lien reçu par e-mail
 * (`routes/verify-email-change.tsx`).
 *
 * Aucune valeur n'est gardée ici : ni cache, ni file d'attente, ni journal. Le mot de passe part dans le corps, et c'est
 * tout. Sur ces refus la passerelle ne sert qu'une phrase, rarement un code : elle est lue ICI, une fois, et jamais
 * affichée.
 */

export type ContactChannel = 'email' | 'phone';
export type IdentityDeps = { readonly source: DataSource; readonly transport: HttpTransport };
export type PendingContact = { readonly channel: ContactChannel; readonly pendingValue: string };
export type ContactChangeState = { readonly pending: boolean; readonly value: string | null; readonly expiresAt: string | null };
export type ContactChangeStatus = Readonly<Record<ContactChannel, ContactChangeState>>;

const INVALID_VALUE = 'INVALID_VALUE';
const isFixture = (deps: IdentityDeps): boolean => __FIXTURES__ && deps.source === 'fixtures';
const refusedHere = (field: string): ApiFailure => ({ ok: false, status: 0, error: field, code: INVALID_VALUE, field });
const unreadable: ApiFailure = { ok: false, status: 502, error: 'Réponse illisible' };

const USERNAME = new RegExp(usernamePatternSource);

export const isUsernameServable = (value: string): boolean => value.length >= usernameMinLength && value.length <= usernameMaxLength && USERNAME.test(value);

export type IdentityFailure =
  | 'wrong-password'
  | 'unchanged'
  | 'taken'
  | 'domain-refused'
  | 'invalid-code'
  | 'expired'
  | 'no-pending'
  | 'invalid'
  | 'signed-out'
  | 'rate-limited'
  | 'offline'
  | 'unavailable';

const REASONS: ReadonlyArray<readonly [RegExp, IdentityFailure]> = [
  [/password is incorrect/i, 'wrong-password'],
  [/must be different/i, 'unchanged'],
  [/already (?:taken|in use)|no longer available/i, 'taken'],
  [/has expired/i, 'expired'],
  [/no pending/i, 'no-pending'],
  [/invalid verification/i, 'invalid-code'],
];

/** Trop de codes faux : la passerelle a ANNULÉ la demande ; elle dit parfois combien attendre avant une autre. */
const CANCELLED = /has been cancelled/i;

/** L'attente que le renvoi trop proche ne sert que dans sa phrase, en secondes. */
const WAIT_SECONDS = /please wait (\d+) seconds/i;

export function retryDelayOf(failure: ApiFailure): number | undefined {
  const said = WAIT_SECONDS.exec(failure.error)?.[1];
  return failure.retryAfter ?? (said === undefined ? undefined : Number(said));
}

export function identityFailureOf(failure: ApiFailure): IdentityFailure {
  if (failure.code === 'EMAIL_DOMAIN_NOT_ALLOWED') return 'domain-refused';
  if (failure.code === INVALID_VALUE) return 'invalid';
  if (failure.status === 0) return 'offline';
  if (failure.status === 401) return 'signed-out';
  if (failure.status === 429) return CANCELLED.test(failure.error) ? 'no-pending' : 'rate-limited';
  if (failure.status === 400) return REASONS.find(([pattern]) => pattern.test(failure.error))?.[1] ?? 'invalid';
  return 'unavailable';
}

/** Le refus se pose sous le champ qu'il vise ; hors session, hors ligne ou en panne, il n'en vise aucun. */
function underField(failure: ApiFailure, field: string): ApiFailure {
  const kind = identityFailureOf(failure);
  if (kind === 'signed-out' || kind === 'offline' || kind === 'unavailable') return failure;
  return { ...failure, field: kind === 'wrong-password' ? 'currentPassword' : field };
}

const ServedUsername = z.object({ username: z.string() });

export async function changeUsername(deps: IdentityDeps, { newUsername, currentPassword }: { readonly newUsername: string; readonly currentPassword: string }): Promise<ApiResult<{ readonly username: string }>> {
  if (!isUsernameServable(newUsername)) return refusedHere('newUsername');
  if (currentPassword === '') return refusedHere('currentPassword');
  if (isFixture(deps)) return { ok: true, data: { username: newUsername } };
  const result = await deps.transport.request<unknown>({ method: 'PATCH', path: usersEndpoints.meUsername, body: { newUsername, currentPassword } });
  if (!result.ok) return underField(result, 'newUsername');
  const served = ServedUsername.safeParse(result.data);
  return served.success ? { ok: true, data: { username: served.data.username } } : unreadable;
}

const ServedPending = z.object({ pendingValue: z.string() });

function pendingOf(result: ApiResult<unknown>, channel: ContactChannel, asked: string): ApiResult<PendingContact> {
  if (!result.ok) return result;
  const served = ServedPending.safeParse(result.data);
  return { ok: true, data: { channel, pendingValue: served.success ? served.data.pendingValue : asked } };
}

export async function initiateContactChange(
  deps: IdentityDeps,
  { channel, value, currentPassword }: { readonly channel: ContactChannel; readonly value: string; readonly currentPassword: string },
): Promise<ApiResult<PendingContact>> {
  if (value === '') return refusedHere('value');
  if (currentPassword === '') return refusedHere('currentPassword');
  if (isFixture(deps)) return { ok: true, data: { channel, pendingValue: value } };
  const result = await deps.transport.request<unknown>({ method: 'POST', path: usersEndpoints.meContactChanges, body: { channel, value, currentPassword } });
  return result.ok ? pendingOf(result, channel, value) : underField(result, 'value');
}

/** Le code (SMS) ou le jeton (lien) prouve la possession ; la réponse est mon profil à jour. */
export async function verifyContactChange(deps: IdentityDeps, channel: ContactChannel, code: string): Promise<ApiResult<MyProfile>> {
  if (code === '') return refusedHere('code');
  if (isFixture(deps)) {
    const { loadMyProfile } = await import('./profile');
    return loadMyProfile(deps);
  }
  const result = await deps.transport.request<unknown>({ method: 'POST', path: usersEndpoints.meContactChangesByChannelVerify(channel), body: { code } });
  if (!result.ok) return underField(result, 'code');
  const served = z.object({ user: z.unknown() }).safeParse(result.data);
  const profile = served.success ? decodeMyProfile(served.data.user) : null;
  return profile === null ? unreadable : { ok: true, data: profile };
}

export async function resendContactChange(deps: IdentityDeps, channel: ContactChannel): Promise<ApiResult<PendingContact>> {
  if (isFixture(deps)) return { ok: true, data: { channel, pendingValue: '' } };
  return pendingOf(await deps.transport.request<unknown>({ method: 'POST', path: usersEndpoints.meContactChangesByChannelResend(channel) }), channel, '');
}

const NOTHING_PENDING: ContactChangeState = { pending: false, value: null, expiresAt: null };
const WireState = z.object({ pending: z.boolean(), value: z.nullable(z.string()), expiresAt: z.nullable(z.string()) });
const WireStatus = z.object({ email: WireState, phone: WireState });

/** Un changement déjà demandé, tel que la passerelle le tient : la feuille rouverte reprend au code, sans nouveau SMS. */
export async function loadContactChangeStatus(deps: IdentityDeps): Promise<ApiResult<ContactChangeStatus>> {
  if (isFixture(deps)) return { ok: true, data: { email: NOTHING_PENDING, phone: NOTHING_PENDING } };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: usersEndpoints.meContactChanges });
  if (!result.ok) return result;
  const served = WireStatus.safeParse(result.data);
  return served.success ? { ok: true, data: served.data } : unreadable;
}
