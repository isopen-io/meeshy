import type { QueryClient } from '@tanstack/react-query';
import * as z from 'zod/mini';
import * as meEndpoints from '@meeshy/shared/api/endpoints/me';
import { CONSENT_PARENT, CONSENT_POLICY_VERSION_DEFAULT, type ConsentPurpose } from '@meeshy/shared/types/consents';

import { CONSENTS_QUERY_KEY, type GrantedConsents } from './consents';
import type { HttpTransport } from './http';

/**
 * **LES DROITS DE SA VOIX** (#16419) — miroir de la section voix des réglages
 * iOS (`SettingsView` › Transcription + Profil vocal, `VoiceConsentGate`).
 * Trois droits, trois consentements de la chaîne vocale que la passerelle
 * tient déjà (`CONSENT_PARENT`, `@meeshy/shared`) :
 *
 *  - TRANSCRIRE ses vocaux ⇒ `voice-data` (`canTranscribeAudio`) ;
 *  - les TRADUIRE EN AUDIO ⇒ `voice-profile`, le consentement qu'iOS lit pour
 *    dire « tes vocaux sont transcrits et traduits » (`voiceConsentGranted`) ;
 *  - CLONER sa voix ⇒ `voice-cloning` (18 ans révolus, refusé en 403 sinon).
 *
 * Lus dans le cache de `GET /me/consents` (`consents.ts`, les seuls `purpose`
 * accordés), écrits par `PUT /me/consents/{purpose}`. **Un droit n'est ouvert
 * que si toute sa lignée l'est** : c'est le verdict de la passerelle
 * (`ConsentValidationService`), et un retrait ne touche que sa propre colonne.
 * L'écriture est optimiste — la lignée s'ouvre avec le geste, comme la
 * passerelle la pose — et un refus rend l'état d'avant entier. Chaque écriture
 * réglée relit `GET /me/consents` : deux bascules en vol se restaurent l'une
 * l'autre, et seule la passerelle sait ce qui a été enregistré.
 */

const VOICE_RIGHT_PURPOSE = {
  'voice-transcription': 'voice-data',
  'voice-translation': 'voice-profile',
  'voice-cloning': 'voice-cloning',
} as const satisfies Readonly<Record<string, ConsentPurpose>>;

export type VoiceRight = keyof typeof VOICE_RIGHT_PURPOSE;

export type VoiceRights = Readonly<Record<VoiceRight, boolean>>;

/** Dans l'ordre de la chaîne vocale — celui de la section des réglages. */
export const VOICE_RIGHTS: ReadonlyArray<{ readonly key: VoiceRight; readonly purpose: ConsentPurpose }> = (
  Object.keys(VOICE_RIGHT_PURPOSE) as VoiceRight[]
).map((key) => ({ key, purpose: VOICE_RIGHT_PURPOSE[key] }));

function lineageOf(purpose: ConsentPurpose): readonly ConsentPurpose[] {
  const parent = CONSENT_PARENT[purpose];
  return parent === null ? [purpose] : [...lineageOf(parent), purpose];
}

const isOpen = (granted: GrantedConsents, purpose: ConsentPurpose): boolean => lineageOf(purpose).every((p) => granted.includes(p));

export function effectiveVoiceRights(granted: GrantedConsents): VoiceRights {
  return Object.fromEntries(VOICE_RIGHTS.map(({ key, purpose }) => [key, isOpen(granted, purpose)])) as VoiceRights;
}

/**
 * Le droit qui manque pour qu'un vocal soit transcrit et traduit — celui que la
 * note sous MON vocal ouvre dans les réglages, et que l'invite d'envoi accorde
 * (#16352). `voice-data` suffit à la passerelle (`canTranscribeAudio`,
 * `canTranslateAudio`) : la voix de synthèse et le clonage n'y entrent pas, ils
 * restent des choix, jamais un manque. Consentements inconnus ⇒ `null` (aucune
 * note), comme `VoiceConsentGate.missing` sur un échec de lecture.
 */
export function missingVoiceRight(granted: GrantedConsents | undefined): VoiceRight | null {
  if (granted === undefined) return null;
  return effectiveVoiceRights(granted)['voice-transcription'] ? null : 'voice-transcription';
}

export type VoiceRightDeps = {
  readonly transport: HttpTransport;
  readonly queryClient: QueryClient;
  readonly isOnline: () => boolean;
};

export type VoiceRightOutcome =
  | { readonly status: 'saved' }
  | { readonly status: 'offline' }
  | { readonly status: 'refused' }
  | { readonly status: 'age-required' };

const ServedEntry = z.object({ purpose: z.string(), granted: z.boolean() });

const AGE_REQUIRED = 'VOICE_CLONING_AGE_REQUIRED';

function applied(current: GrantedConsents, purpose: ConsentPurpose, granted: boolean): GrantedConsents {
  if (!granted) return current.filter((p) => p !== purpose);
  return [...current, ...lineageOf(purpose).filter((p) => !current.includes(p))];
}

export async function performVoiceRightEdit(params: {
  readonly right: VoiceRight;
  readonly granted: boolean;
  readonly deps: VoiceRightDeps;
}): Promise<VoiceRightOutcome> {
  const { right, granted, deps } = params;
  if (!deps.isOnline()) return { status: 'offline' };
  const purpose = VOICE_RIGHT_PURPOSE[right];

  await deps.queryClient.cancelQueries({ queryKey: CONSENTS_QUERY_KEY });
  const previous = deps.queryClient.getQueryData<GrantedConsents>(CONSENTS_QUERY_KEY);
  const restore = () => deps.queryClient.setQueryData<GrantedConsents>(CONSENTS_QUERY_KEY, previous);
  deps.queryClient.setQueryData<GrantedConsents>(CONSENTS_QUERY_KEY, applied(previous ?? [], purpose, granted));

  const result = await deps.transport.request<unknown>({
    method: 'PUT',
    path: meEndpoints.consentsByPurpose(purpose),
    body: { granted, policyVersion: CONSENT_POLICY_VERSION_DEFAULT },
  });
  void deps.queryClient.invalidateQueries({ queryKey: CONSENTS_QUERY_KEY });
  if (!result.ok) {
    restore();
    return result.code === AGE_REQUIRED || result.error === AGE_REQUIRED ? { status: 'age-required' } : { status: 'refused' };
  }
  const served = ServedEntry.safeParse(result.data);
  if (!served.success || served.data.purpose !== purpose || served.data.granted !== granted) {
    restore();
    return { status: 'refused' };
  }
  return { status: 'saved' };
}
