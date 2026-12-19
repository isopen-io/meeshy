import type { InterfaceCatalogKey } from '@/lib/i18n-catalog';

import type { ActiveCall } from './call-store';
import { signalingDegraded } from './call-signaling';
import type { CallLayout } from './call-view';

/**
 * **UN ÉTAT DE L'APPEL SE DIT PAR UNE ICÔNE** (#24129 ; `CallStateIcon.swift` d'iOS) — reconnexion,
 * réseau absent ou faible, serveur déconnecté, micro coupé (le mien, celui de l'autre). La phrase
 * entière n'est plus écrite à l'écran : elle reste le nom accessible de l'icône, et celle du serveur
 * perdu s'annonce.
 *
 * L'ordre est celui de `CallStateIcon.statusRow` : la reconnexion, le réseau, puis les micros, puis le
 * serveur. iOS compte aussi le haut-parleur ; le web n'a pas de sortie à nommer ici (`call-output.ts`
 * la choisit par la feuille des appareils), il n'y a donc aucune icône pour elle.
 */
export type CallStateIcon = 'reconnecting' | 'offline' | 'weak-network' | 'mic-muted' | 'peer-muted' | 'signaling-degraded';

/** Les états dans l'ordre où ils se lisent. */
export const CALL_STATE_ICON_ORDER: readonly CallStateIcon[] = ['reconnecting', 'offline', 'weak-network', 'mic-muted', 'peer-muted', 'signaling-degraded'];

/** Le nom accessible de chaque icône : la phrase complète que l'écran ne montre plus. */
export const CALL_STATE_ICON_KEY = {
  reconnecting: 'call.reconnecting',
  offline: 'common.offline',
  'weak-network': 'call.quality.poor',
  'mic-muted': 'call.mic.muted',
  'peer-muted': 'call.peer.muted',
  'signaling-degraded': 'call.status.signaling',
} as const satisfies Readonly<Record<CallStateIcon, InterfaceCatalogKey>>;

type StateCall = Pick<ActiveCall, 'phase' | 'micMuted' | 'members' | 'quality' | 'isGroup'>;

export type CallStateContext = {
  /** `navigator.onLine` : seul `false` est fiable (voir `lib/net/online.ts`). */
  readonly online: boolean;
  readonly signalingConnected: boolean;
  readonly layout: CallLayout;
};

/** Le micro coupé de L'AUTRE : un appel à deux seulement — dans un groupe, le micro d'un participant n'est pas un état de l'appel. */
export function peerMicMuted(call: Pick<ActiveCall, 'members' | 'isGroup'>): boolean {
  const members = Object.values(call.members);
  return !call.isGroup && members.length === 1 && members[0]?.micMuted === true;
}

/**
 * Les icônes que la disposition MONTRE. « Micro coupé » reste à l'appel audio à deux : ailleurs, le
 * bouton Micro le porte déjà (P7.4). Le réseau absent prend la place du réseau faible : une seule
 * icône de réseau, la plus grave.
 */
export function callStateIcons(call: StateCall, { online, signalingConnected, layout }: CallStateContext): readonly CallStateIcon[] {
  const live = call.phase.kind === 'connected' || call.phase.kind === 'reconnecting';
  const offline = live && !online;
  const present: ReadonlySet<CallStateIcon> = new Set<CallStateIcon>([
    ...(call.phase.kind === 'reconnecting' ? (['reconnecting'] as const) : []),
    ...(offline ? (['offline'] as const) : []),
    ...(!offline && call.quality?.level === 'poor' ? (['weak-network'] as const) : []),
    ...(call.micMuted && layout === 'portrait' ? (['mic-muted'] as const) : []),
    ...(peerMicMuted(call) ? (['peer-muted'] as const) : []),
    ...(signalingDegraded({ callEstablished: call.phase.kind === 'connected', socketConnected: signalingConnected }) ? (['signaling-degraded'] as const) : []),
  ]);
  return CALL_STATE_ICON_ORDER.filter((icon) => present.has(icon));
}
