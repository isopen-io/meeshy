/**
 * **QUI DEMANDE L'AUTORISATION DE TRANSCRIRE MA VOIX, ET QUAND** (#24380 ; `TranscriptionPermissionRoute` d'iOS,
 * #24364). Celui qui ouvre ses propres sous-titres attend la demande système ; celui dont SEUL l'interlocuteur lit
 * les sous-titres la reçoit d'abord dans LA PLAQUE (`call-plaque.ts`), en contexte. Un navigateur qui ne sait pas
 * transcrire ne demande rien : il ne transcrira jamais (pas de repli serveur pendant un appel privé).
 *
 * Une loi pure, sans écran : le contrôleur (`call-captions-controller.ts`) la lit à chaque réconciliation, la
 * plaque se pose depuis l'écran (`call-control-overlays.tsx`, qui porte la langue), l'accord est RETENU par
 * l'utilisateur (`browserTranscriptionConsent`, apps/web/decisions.md D-270) : le navigateur n'a pas de permission de
 * reconnaissance vocale distincte du micro, et le micro d'un appel est déjà accordé — le lire dirait « autorisé »
 * sans que personne ait rien consenti.
 */

export type TranscriptionPermission = 'authorized' | 'denied' | 'notDetermined';

export type TranscriptionPermissionRoute = 'capture' | 'unsupported' | 'askSystem' | 'askInPlaque' | 'none';

/** L'identifiant de la plaque : une seule demande à la fois, la reposer remplace ses mots. */
export const TRANSCRIPTION_PERMISSION_PLAQUE_ID = 'transcription.permission';

/** Le symbole de la plaque, celui d'iOS (`TranscriptionPermissionRoute.swift` : `captions.bubble`) ; `call-plaque-row.tsx` le dessine. */
export const TRANSCRIPTION_PERMISSION_SYMBOL = 'captions.bubble';

export function transcriptionPermissionRoute(params: { readonly permission: TranscriptionPermission; readonly localPanelOpen: boolean; readonly supported: boolean }): TranscriptionPermissionRoute {
  const { permission, localPanelOpen, supported } = params;
  if (!supported) return localPanelOpen ? 'unsupported' : 'none';
  if (permission === 'authorized') return 'capture';
  if (permission === 'denied') return 'none';
  return localPanelOpen ? 'askSystem' : 'askInPlaque';
}

/** Ce que la permission de transcrire retourne : lue de façon synchrone, demandée sans rien rouvrir. */
export type TranscriptionConsent = {
  readonly read: () => TranscriptionPermission;
  readonly request: () => Promise<TranscriptionPermission>;
  /** Toujours résolue : l'accord est local, il n'attend aucune réponse du navigateur. */
  readonly known: Promise<void>;
  /** Prévient quand l'accord de CE lecteur est retiré, depuis cet onglet ou un autre ; rend le désabonnement. */
  readonly watch: (onWithdrawn: () => void) => () => void;
};

type StorageEvents = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;

/** Les retraits faits dans CET onglet : `storage` ne prévient que les autres. */
const withdrawals = new Set<(key: string) => void>();

export type ConsentStorage = {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
};

/** Le stockage où l'accord se retient ET d'où il se retire : celui de l'appareil, `localStorage` le satisfait. */
export type WithdrawableConsentStorage = ConsentStorage & { readonly removeItem: (key: string) => void };

const CONSENT_GIVEN = '1';

/** Une clé par lecteur : sur un appareil partagé, l'accord d'un compte n'est pas celui d'un autre. */
export const transcriptionConsentKey = (scope: string): string => `meeshy.call.transcription-consent.${scope}`;

/**
 * **L'ACCORD DE TRANSCRIRE MA VOIX POUR L'AUTRE, RETENU PAR L'UTILISATEUR** (D-270). Le web n'a pas la permission de
 * reconnaissance vocale d'iOS : lire celle du micro disait « autorisé » en plein appel (le micro y est déjà
 * accordé) et la plaque ne se posait jamais, ou « refusé » à tort dans une WebView. L'accord est donc un fait que
 * le lecteur a posé — « Transcrire » dans la plaque, ou l'ouverture de ses propres sous-titres — et que l'appareil
 * retient pour ce compte. Tant qu'il n'existe pas : `notDetermined`, donc la plaque. `request` ne rouvre JAMAIS le
 * micro (aucun second `getUserMedia` pendant un appel) ; un refus du moteur de reconnaissance remonte par
 * `onFailure` de la capture. Un stockage indisponible garde l'accord pour l'appel en cours seulement.
 *
 * **L'accord se RELIT à chaque lecture** (#26037) : aucune copie en mémoire ne survit à un retrait. La seule
 * exception est le stockage qui n'a rien pu retenir, et le retrait l'efface aussi.
 */
export function browserTranscriptionConsent(params: { readonly storage: ConsentStorage | null; readonly scope: string; readonly events?: StorageEvents | null }): TranscriptionConsent {
  const key = transcriptionConsentKey(params.scope);
  const stored = (): boolean => {
    try {
      return params.storage?.getItem(key) === CONSENT_GIVEN;
    } catch {
      return false;
    }
  };
  const events = params.events === undefined ? (typeof window === 'undefined' ? null : window) : params.events;
  let unretained = false;
  return {
    known: Promise.resolve(),
    read: () => (unretained || stored() ? 'authorized' : 'notDetermined'),
    request: async () => {
      try {
        params.storage?.setItem(key, CONSENT_GIVEN);
      } catch {
        /* Le stockage refuse (mode privé, quota) : l'accord vaut pour cet appel. */
      }
      unretained = !stored();
      return 'authorized';
    },
    watch: (onWithdrawn) => {
      const withdrawn = (): void => {
        unretained = false;
        onWithdrawn();
      };
      const here = (gone: string): void => {
        if (gone === key) withdrawn();
      };
      const elsewhere = (event: Event): void => {
        const changed = (event as StorageEvent).key;
        if ((changed === key || changed === null) && !stored()) withdrawn();
      };
      withdrawals.add(here);
      events?.addEventListener('storage', elsewhere);
      return () => {
        withdrawals.delete(here);
        events?.removeEventListener('storage', elsewhere);
      };
    },
  };
}

/** Un accord est-il retenu sur cet appareil pour ce lecteur ? Lu par la même clé que l'accord, jamais recopiée. */
export function retainedTranscriptionConsent(params: { readonly storage: Pick<ConsentStorage, 'getItem'> | null; readonly scope: string }): boolean {
  try {
    return params.storage?.getItem(transcriptionConsentKey(params.scope)) === CONSENT_GIVEN;
  } catch {
    return false;
  }
}

/**
 * **RETIRER L'ACCORD DEPUIS LES RÉGLAGES** (#25709, D-270) — le web n'a pas de réglage système pour la reconnaissance
 * vocale (iOS le retire dans Réglages) : c'est à Meeshy de l'offrir. Seul l'accord de CE lecteur sur CET appareil
 * s'efface, et l'appel EN COURS en est prévenu (#26037, `watch`) : sa capture s'arrête aussitôt. Un fait local :
 * aucune route.
 */
export function withdrawTranscriptionConsent(params: { readonly storage: Pick<WithdrawableConsentStorage, 'removeItem'> | null; readonly scope: string }): void {
  const key = transcriptionConsentKey(params.scope);
  try {
    params.storage?.removeItem(key);
  } catch {
    /* Le stockage refuse : il n'y a rien à retirer que l'on puisse atteindre. */
  }
  for (const heard of [...withdrawals]) heard(key);
}
