/**
 * **QUI DEMANDE L'AUTORISATION DE TRANSCRIRE MA VOIX, ET QUAND** (#24380 ; `TranscriptionPermissionRoute` d'iOS,
 * #24364). Celui qui ouvre ses propres sous-titres attend la demande système ; celui dont SEUL l'interlocuteur lit
 * les sous-titres la reçoit d'abord dans LA PLAQUE (`call-plaque.ts`), en contexte. Un navigateur qui ne sait pas
 * transcrire ne demande rien : il ne transcrira jamais (pas de repli serveur pendant un appel privé).
 *
 * Une loi pure, sans écran : le contrôleur (`call-captions-controller.ts`) la lit à chaque réconciliation, la
 * plaque se pose depuis l'écran (`call-control-overlays.tsx`, qui porte la langue), la demande système est celle
 * du micro (`browserMicrophonePermission`).
 */

export type TranscriptionPermission = 'authorized' | 'denied' | 'notDetermined';

export type TranscriptionPermissionRoute = 'capture' | 'unsupported' | 'askSystem' | 'askInPlaque' | 'none';

/** L'identifiant de la plaque : une seule demande à la fois, la reposer remplace ses mots. */
export const TRANSCRIPTION_PERMISSION_PLAQUE_ID = 'transcription.permission';

export function transcriptionPermissionRoute(params: { readonly permission: TranscriptionPermission; readonly localPanelOpen: boolean; readonly supported: boolean }): TranscriptionPermissionRoute {
  const { permission, localPanelOpen, supported } = params;
  if (!supported) return localPanelOpen ? 'unsupported' : 'none';
  if (permission === 'authorized') return 'capture';
  if (permission === 'denied') return 'none';
  return localPanelOpen ? 'askSystem' : 'askInPlaque';
}

export type MicrophonePermission = {
  readonly read: () => TranscriptionPermission;
  readonly request: () => Promise<TranscriptionPermission>;
  /** Résolue quand le navigateur a dit ce qu'il sait (ou ne sait pas le dire) : avant, `read` n'est pas une réponse. */
  readonly known: Promise<void>;
};

type PermissionStatusLike = { readonly state: string; onchange: ((event: Event) => unknown) | null };

type ScopeLike = {
  readonly navigator?: {
    readonly permissions?: { readonly query: (descriptor: { readonly name: 'microphone' }) => Promise<PermissionStatusLike> };
    readonly mediaDevices?: { readonly getUserMedia: (constraints: { readonly audio: true }) => Promise<{ readonly getTracks: () => readonly { readonly stop: () => void }[] }> };
  };
};

/** Seuls ces échecs de `getUserMedia` sont un REFUS ; un micro introuvable ou occupé n'en est pas un. */
const REFUSALS: ReadonlySet<string> = new Set(['NotAllowedError', 'SecurityError']);

const isRefusal = (error: unknown): boolean => typeof error === 'object' && error !== null && 'name' in error && REFUSALS.has(String(error.name));

const fromState = (state: string): TranscriptionPermission => (state === 'granted' ? 'authorized' : state === 'denied' ? 'denied' : 'notDetermined');

/**
 * La permission du micro, telle que le navigateur la dit — `notDetermined` tant qu'il ne la dit pas (Safari, Firefox,
 * coque). La demande est celle d'un flux micro aussitôt relâché : dans un appel il est déjà accordé, et sinon c'est
 * la fenêtre du navigateur. Un refus se retient, une réussite aussi ; un micro introuvable ou occupé n'est pas un refus.
 * La lecture du navigateur est asynchrone : `known` dit quand `read` en porte la réponse (#24380).
 */
export function browserMicrophonePermission(scope: ScopeLike | null): MicrophonePermission {
  let state: TranscriptionPermission = 'notDetermined';
  const permissions = scope?.navigator?.permissions;
  const known =
    permissions === undefined
      ? Promise.resolve()
      : permissions
          .query({ name: 'microphone' })
          .then((status) => {
            state = fromState(status.state);
            status.onchange = () => {
              state = fromState(status.state);
            };
          })
          .catch(() => undefined);
  return {
    known,
    read: () => state,
    request: async () => {
      const media = scope?.navigator?.mediaDevices;
      if (media === undefined) return state;
      try {
        const stream = await media.getUserMedia({ audio: true });
        stream.getTracks().forEach((track) => track.stop());
        state = 'authorized';
      } catch (error) {
        if (isRefusal(error)) state = 'denied';
      }
      return state;
    },
  };
}
