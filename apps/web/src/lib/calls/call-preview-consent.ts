/**
 * **CE QUE L'APPELANT LAISSE VOIR ET ENTENDRE AVANT LE DÉCROCHÉ** (#8796) — miroir d'iOS
 * `CallPreviewConsentStore` et d'Android `CallPreviewConsentStoring`.
 *
 * Le choix vaut pour UN correspondant et se rejoue à ses appels suivants ; il ne gouverne que
 * l'aperçu : au décroché, l'appel démarre avec ses médias normaux. Un contact jamais appelé :
 * micro COUPÉ, caméra activée. Une entrée par couple (compte, correspondant) : un autre compte
 * connecté sur le même navigateur ne rejoue jamais les choix du premier.
 */
export type CallPreviewConsent = { readonly sendsAudio: boolean; readonly sendsVideo: boolean };

export const INITIAL_PREVIEW_CONSENT: CallPreviewConsent = { sendsAudio: false, sendsVideo: true };

export type CallPreviewConsentStore = {
  readonly consent: (localUserId: string, peerUserId: string) => CallPreviewConsent;
  readonly remember: (consent: CallPreviewConsent, localUserId: string, peerUserId: string) => void;
};

export const CALL_PREVIEW_CONSENT_KEY = 'meeshy.call.previewConsents';

const entry = (localUserId: string, peerUserId: string): string => `${localUserId}|${peerUserId}`;

function decode(raw: string | null): Readonly<Record<string, CallPreviewConsent>> {
  if (raw === null) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, CallPreviewConsent> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value !== 'object' || value === null) continue;
      const { sendsAudio, sendsVideo } = value as Record<string, unknown>;
      out[key] = {
        sendsAudio: typeof sendsAudio === 'boolean' ? sendsAudio : INITIAL_PREVIEW_CONSENT.sendsAudio,
        sendsVideo: typeof sendsVideo === 'boolean' ? sendsVideo : INITIAL_PREVIEW_CONSENT.sendsVideo,
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function createCallPreviewConsentStore(storage: Pick<Storage, 'getItem' | 'setItem'> | null): CallPreviewConsentStore {
  let memory: Readonly<Record<string, CallPreviewConsent>> = {};
  const read = (): Readonly<Record<string, CallPreviewConsent>> => {
    try {
      return storage === null ? memory : decode(storage.getItem(CALL_PREVIEW_CONSENT_KEY));
    } catch {
      return memory;
    }
  };
  return {
    consent: (localUserId, peerUserId) => read()[entry(localUserId, peerUserId)] ?? INITIAL_PREVIEW_CONSENT,
    remember: (consent, localUserId, peerUserId) => {
      memory = { ...read(), [entry(localUserId, peerUserId)]: consent };
      try {
        storage?.setItem(CALL_PREVIEW_CONSENT_KEY, JSON.stringify(memory));
      } catch {
        /* Stockage refusé : le choix vaut pour la session. */
      }
    },
  };
}

export const callPreviewConsents: CallPreviewConsentStore = createCallPreviewConsentStore(typeof localStorage === 'undefined' ? null : localStorage);
