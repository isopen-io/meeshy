import { CALL_CONTROL_ERROR_CODES, isCallReactionEmoji, type CallControlErrorCode, type CallReactionEmoji } from '@meeshy/shared/types/call-control-law';

import type { CallEndReason, CallMedia } from './call-store';

/**
 * **CE QUE LE SOCKET REMET, LU SANS JAMAIS LE CROIRE** (#6382) — les charges
 * `call:*` arrivent en `unknown` (`call-transport.ts`) et sont DÉCODÉES ici,
 * champ par champ, contre les contrats de `@meeshy/shared/types/video-call`.
 * Un champ absent ou mal typé rend `null` : le moteur ignore l'événement
 * plutôt que de planter au milieu d'un appel.
 */

type Json = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const bool = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null);

export type DecodedPerson = { readonly userId: string; readonly name: string; readonly avatar: string | null };

export function decodeIceServers(value: unknown): readonly RTCIceServer[] | null {
  if (!Array.isArray(value)) return null;
  const servers = value.flatMap((entry): RTCIceServer[] => {
    if (!isRecord(entry)) return [];
    const urls = typeof entry.urls === 'string' ? entry.urls : Array.isArray(entry.urls) ? entry.urls.filter((url): url is string => typeof url === 'string') : null;
    if (urls === null || urls.length === 0) return [];
    const username = str(entry.username);
    const credential = str(entry.credential);
    return [{ urls, ...(username === null ? {} : { username }), ...(credential === null ? {} : { credential }) }];
  });
  return servers;
}

function personOf(value: unknown): DecodedPerson | null {
  if (!isRecord(value)) return null;
  const userId = str(value.userId);
  if (userId === null) return null;
  const name = str(value.displayName) ?? str(value.username) ?? '';
  return { userId, name, avatar: str(value.avatar) };
}

/**
 * L'état caméra et micro d'une ligne `CallParticipant` (#8295) — seuls les
 * champs DITS sont rendus : un champ absent laisse le moteur garder ce qu'il
 * savait, jamais un défaut « caméra éteinte » qui masquerait l'image reçue.
 */
export type MemberFlags = { readonly micMuted?: boolean; readonly cameraOn?: boolean };

function mediaFlags(row: Json): MemberFlags {
  const audio = bool(row.isAudioEnabled);
  const video = bool(row.isVideoEnabled);
  return { ...(audio === null ? {} : { micMuted: !audio }), ...(video === null ? {} : { cameraOn: video }) };
}

export type DecodedInitiated = {
  readonly callId: string;
  readonly conversationId: string;
  readonly media: CallMedia;
  readonly initiator: DecodedPerson;
  /** L'appelant d'un appel vidéo a sa caméra allumée, sauf si sa ligne dit le contraire. */
  readonly initiatorFlags: MemberFlags;
  readonly participants: readonly DecodedPerson[];
  readonly isGroup: boolean;
  readonly conversationTitle: string | null;
  readonly iceServers: readonly RTCIceServer[] | null;
  /** Qui m'invite dans un appel DÉJÀ en cours (#8433) ; `null` pour un appel qu'on lance. */
  readonly invitedBy: DecodedPerson | null;
};

export function decodeInitiated(payload: unknown): DecodedInitiated | null {
  if (!isRecord(payload)) return null;
  const callId = str(payload.callId);
  const conversationId = str(payload.conversationId);
  const initiator = personOf(payload.initiator);
  if (callId === null || conversationId === null || initiator === null) return null;
  const rows = Array.isArray(payload.participants) ? payload.participants.filter(isRecord) : [];
  const participants = rows.map(personOf).filter((person): person is DecodedPerson => person !== null);
  const media: CallMedia = payload.type === 'video' ? 'video' : 'audio';
  const initiatorRow = rows.find((row) => str(row.userId) === initiator.userId);
  return {
    callId,
    conversationId,
    media,
    initiator,
    initiatorFlags: { cameraOn: media === 'video', ...(initiatorRow === undefined ? {} : mediaFlags(initiatorRow)) },
    participants,
    isGroup: payload.conversationType === 'group' || payload.isGroup === true,
    conversationTitle: str(payload.conversationTitle),
    iceServers: decodeIceServers(payload.iceServers),
    invitedBy: personOf(payload.invitedBy),
  };
}

export type DecodedJoined = { readonly callId: string; readonly person: DecodedPerson; readonly participantId: string | null; readonly audio: boolean; readonly video: boolean; readonly iceServers: readonly RTCIceServer[] | null };

export function decodeParticipantJoined(payload: unknown): DecodedJoined | null {
  if (!isRecord(payload) || !isRecord(payload.participant)) return null;
  const callId = str(payload.callId);
  const person = personOf(payload.participant);
  if (callId === null || person === null) return null;
  return {
    callId,
    person,
    participantId: str(payload.participant.id),
    audio: bool(payload.participant.isAudioEnabled) ?? true,
    video: bool(payload.participant.isVideoEnabled) ?? false,
    iceServers: decodeIceServers(payload.iceServers),
  };
}

export function decodeParticipantLeft(payload: unknown): { readonly callId: string; readonly participantId: string | null; readonly userId: string | null } | null {
  if (!isRecord(payload)) return null;
  const callId = str(payload.callId);
  if (callId === null) return null;
  return { callId, participantId: str(payload.participantId), userId: str(payload.userId) };
}

/**
 * Gabarit d'un signal distant, avant qu'il n'atteigne le navigateur — défense en profondeur, jumeau d'iOS
 * (`WebRTCSdpRules.validateRemoteSDP` / `admits`, `QualityThresholds`) et d'Android (`WebRtcSdpRules`) :
 * SDP commençant par `v=0` et d'au plus 1 000 000 caractères, ligne de candidat d'au plus 10 000,
 * `sdpMid` d'au plus 256, index de ligne `m=` entre 0 et 255.
 */
export const MAX_REMOTE_SDP_LENGTH = 1_000_000;
export const MAX_REMOTE_CANDIDATE_LENGTH = 10_000;
export const MAX_REMOTE_SDP_MID_LENGTH = 256;
export const MAX_REMOTE_M_LINE_INDEX = 255;

const admitsMLineIndex = (index: number | null): boolean => index === null || (Number.isInteger(index) && index >= 0 && index <= MAX_REMOTE_M_LINE_INDEX);

export type DecodedSignal =
  | { readonly callId: string; readonly kind: 'description'; readonly type: 'offer' | 'answer'; readonly from: string; readonly to: string; readonly sdp: string; readonly epoch: number }
  | { readonly callId: string; readonly kind: 'candidate'; readonly from: string; readonly to: string; readonly candidate: string; readonly sdpMid: string | null; readonly sdpMLineIndex: number | null; readonly epoch: number };

export function decodeSignal(payload: unknown): DecodedSignal | null {
  if (!isRecord(payload) || !isRecord(payload.signal)) return null;
  const callId = str(payload.callId);
  const signal = payload.signal;
  const from = str(signal.from);
  const to = str(signal.to);
  if (callId === null || from === null || to === null) return null;
  const epoch = num(signal.negotiationId) ?? 0;
  if (signal.type === 'ice-candidate') {
    const candidate = typeof signal.candidate === 'string' ? signal.candidate : null;
    if (candidate === null || candidate.length > MAX_REMOTE_CANDIDATE_LENGTH) return null;
    const sdpMid = str(signal.sdpMid);
    if (sdpMid !== null && sdpMid.length > MAX_REMOTE_SDP_MID_LENGTH) return null;
    const sdpMLineIndex = num(signal.sdpMLineIndex);
    if (!admitsMLineIndex(sdpMLineIndex)) return null;
    return { callId, kind: 'candidate', from, to, candidate, sdpMid, sdpMLineIndex, epoch };
  }
  const sdp = str(signal.sdp);
  if (sdp === null || sdp.length > MAX_REMOTE_SDP_LENGTH || !sdp.startsWith('v=0')) return null;
  if (signal.type === 'answer') return { callId, kind: 'description', type: 'answer', from, to, sdp, epoch };
  if (signal.type === 'offer' || signal.type === 'ice-restart') return { callId, kind: 'description', type: 'offer', from, to, sdp, epoch };
  return null;
}

export function decodeEnded(payload: unknown): { readonly callId: string; readonly durationSec: number; readonly endedBy: string | null; readonly reason: string } | null {
  if (!isRecord(payload)) return null;
  const callId = str(payload.callId);
  if (callId === null) return null;
  return { callId, durationSec: num(payload.duration) ?? 0, endedBy: str(payload.endedBy), reason: str(payload.reason) ?? 'completed' };
}

export function decodeCallId(payload: unknown): string | null {
  return isRecord(payload) ? str(payload.callId) : null;
}

/** `call:already-answered` marqué `takenOver` (#26247) : un appel TENU par cet appareil lui a été repris. Une course au décroché ne porte pas la marque. */
export function decodeTakenOver(payload: unknown): boolean {
  return isRecord(payload) && payload.takenOver === true;
}

/** `call:force-leave` — `removed` quand un modérateur a retiré ce participant, toute autre fin forcée sinon. */
export function decodeForceLeave(payload: unknown): { readonly callId: string; readonly removed: boolean } | null {
  if (!isRecord(payload)) return null;
  const callId = str(payload.callId);
  return callId === null ? null : { callId, removed: payload.reason === 'removed' };
}

export function decodeMediaToggled(payload: unknown): { readonly callId: string; readonly userId: string | null; readonly participantId: string | null; readonly mediaType: 'audio' | 'video' | 'screen'; readonly enabled: boolean } | null {
  if (!isRecord(payload)) return null;
  const callId = str(payload.callId);
  const enabled = bool(payload.enabled);
  if (callId === null || enabled === null || (payload.mediaType !== 'audio' && payload.mediaType !== 'video' && payload.mediaType !== 'screen')) return null;
  return { callId, userId: str(payload.userId), participantId: str(payload.participantId), mediaType: payload.mediaType, enabled };
}

export function decodeError(payload: unknown): { readonly callId: string | null; readonly code: string; readonly message: string } | null {
  if (!isRecord(payload)) return null;
  const code = str(payload.code);
  if (code === null) return null;
  return { callId: str(payload.callId), code, message: str(payload.message) ?? code };
}

/** La durée de vie des identifiants, en secondes, telle que la passerelle la dit — `null` quand elle ne la dit pas (un TTL nul ou négatif n'en est pas un). */
export function decodeIceTtl(value: unknown): number | null {
  const ttl = num(value);
  return ttl !== null && ttl > 0 ? ttl : null;
}

export function decodeIceRefresh(payload: unknown): { readonly callId: string; readonly iceServers: readonly RTCIceServer[]; readonly ttl: number | null } | null {
  if (!isRecord(payload)) return null;
  const callId = str(payload.callId);
  const iceServers = decodeIceServers(payload.iceServers);
  return callId === null || iceServers === null ? null : { callId, iceServers, ttl: decodeIceTtl(payload.ttl) };
}

/** La réponse d'un accusé `{ success, data?, error? }`. */
export function decodeAck(value: unknown): { readonly ok: true; readonly data: Json } | { readonly ok: false; readonly code: string; readonly endReason: string | null; readonly activeCallId: string | null } {
  if (!isRecord(value)) return { ok: false, code: 'NO_ACK', endReason: null, activeCallId: null };
  if (value.success === true) return { ok: true, data: isRecord(value.data) ? value.data : {} };
  const error = isRecord(value.error) ? value.error : {};
  return { ok: false, code: str(error.code) ?? 'UNKNOWN', endReason: str(error.endReason), activeCallId: str(error.activeCallId) };
}

/** Les membres déjà présents d'une session rendue par `call:join` (session Prisma brute). */
export type DecodedSessionMember = DecodedPerson & { readonly participantId: string | null; readonly flags: MemberFlags };

export function decodeSessionMembers(session: unknown): readonly DecodedSessionMember[] {
  if (!isRecord(session) || !Array.isArray(session.participants)) return [];
  return session.participants.flatMap((row): DecodedSessionMember[] => {
    if (!isRecord(row) || row.leftAt !== null && row.leftAt !== undefined) return [];
    const nested = isRecord(row.participant) ? row.participant : {};
    const user = isRecord(nested.user) ? nested.user : {};
    const userId = str(nested.userId) ?? str(row.userId) ?? str(row.participantId);
    if (userId === null) return [];
    const name = str(nested.displayName) ?? str(user.displayName) ?? str(user.username) ?? '';
    return [{ userId, name, avatar: str(user.avatar) ?? str(nested.avatar), participantId: str(row.id), flags: mediaFlags(row) }];
  });
}

/**
 * `CallEndReasonMapper` d'iOS — la raison du gateway devient la raison
 * AFFICHÉE. `answered_elsewhere` n'est pas un refus : l'appel a été pris sur
 * un autre appareil.
 */
export function mapServerEndReason(raw: string): CallEndReason {
  const reason = raw.toLowerCase();
  if (reason === 'missed' || reason === 'no_answer' || reason === 'unanswered' || reason === 'noanswer') return 'missed';
  if (reason === 'rejected' || reason === 'declined') return 'rejected';
  if (reason === 'busy') return 'busy';
  if (reason === 'failed') return 'failed';
  if (reason === 'connectionlost' || reason === 'heartbeattimeout' || reason === 'connection_lost') return 'connectionLost';
  return 'remote';
}

/** L'initiateur d'une session rendue par `call:join` — l'admin de l'appel (#8438). */
export function decodeSessionInitiator(session: unknown): string | null {
  return isRecord(session) ? str(session.initiatorId) : null;
}

/**
 * L'admin et le lieu d'une session rendue par `call:join` (#8438, #19650) —
 * rejoint depuis le tête-à-tête d'origine, le lieu servi est le groupe.
 */
export function decodeSessionPlace(session: unknown): { readonly initiatorId: string | null; readonly conversationId: string | null } {
  return { initiatorId: decodeSessionInitiator(session), conversationId: isRecord(session) ? str(session.conversationId) : null };
}

/** `call:participant-invited` (#8433) — l'invité sonne chez tous les participants. */
export function decodeParticipantInvited(payload: unknown): { readonly callId: string; readonly invitedBy: string | null; readonly invitee: DecodedPerson } | null {
  if (!isRecord(payload)) return null;
  const callId = str(payload.callId);
  const invitee = personOf(payload.invitee);
  return callId === null || invitee === null ? null : { callId, invitedBy: str(payload.invitedBy), invitee };
}

/**
 * `call:conversation-changed` (#19650) — un tête-à-tête qui invite vit
 * désormais dans le groupe des présents. `title` nul : le groupe n'a pas de
 * titre, le client le compose depuis les présents.
 */
export type DecodedConversationChange = { readonly callId: string; readonly conversationId: string; readonly previousConversationId: string | null; readonly title: string | null };

export function decodeConversationChanged(payload: unknown): DecodedConversationChange | null {
  if (!isRecord(payload)) return null;
  const callId = str(payload.callId);
  const conversationId = str(payload.conversationId);
  if (callId === null || conversationId === null) return null;
  return { callId, conversationId, previousConversationId: str(payload.previousConversationId), title: str(payload.conversationTitle) };
}

/** `call:invite-declined` / `call:invite-expired` (#8470) — l'invitation de `userId` s'est résolue sans décroché. */
export function decodeInviteSettled(payload: unknown): { readonly callId: string; readonly userId: string } | null {
  if (!isRecord(payload)) return null;
  const callId = str(payload.callId);
  const userId = str(payload.userId);
  return callId === null || userId === null ? null : { callId, userId };
}

/** `call:muted-by-moderator` (#8438) — adressé à la seule personne visée. */
export function decodeMutedByModerator(payload: unknown): { readonly callId: string; readonly byUserId: string } | null {
  if (!isRecord(payload)) return null;
  const callId = str(payload.callId);
  const byUserId = str(payload.byUserId);
  return callId === null || byUserId === null ? null : { callId, byUserId };
}

/** `call:reaction-received` (#8439) — un emoji hors de la liste fermée est ignoré. */
export function decodeReactionReceived(payload: unknown): { readonly callId: string; readonly userId: string; readonly emoji: CallReactionEmoji } | null {
  if (!isRecord(payload)) return null;
  const callId = str(payload.callId);
  const userId = str(payload.userId);
  const emoji = str(payload.emoji);
  return callId === null || userId === null || emoji === null || !isCallReactionEmoji(emoji) ? null : { callId, userId, emoji };
}

const isControlCode = (value: unknown): value is CallControlErrorCode => CALL_CONTROL_ERROR_CODES.some((code) => code === value);

/** L'accusé commun des contrôles (`CallControlAck`) ; sans accusé lisible, `INTERNAL_ERROR`. */
export function decodeControlAck(value: unknown): { readonly ok: true } | { readonly ok: false; readonly code: CallControlErrorCode } {
  if (isRecord(value) && value.success === true) return { ok: true };
  const code = isRecord(value) ? value.code : undefined;
  return { ok: false, code: isControlCode(code) ? code : 'INTERNAL_ERROR' };
}
