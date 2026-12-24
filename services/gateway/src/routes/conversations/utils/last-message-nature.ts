import { resolveLastMessageSummaryKind } from '@meeshy/shared/utils/last-message-protection';
import { hasPerReaderEphemeralDeadline } from '@meeshy/shared/utils/ephemeral-countdown';
import { parseJoinNotice, type JoinNoticeMetadata } from '@meeshy/shared/utils/join-notice';
import { arrivalsNoticeLine, parseArrivalsNotice } from '@meeshy/shared/utils/arrivals-notice';
import { bringMarkOf, type BringMessageMark } from '@meeshy/shared/utils/bring-message';
import { parseConversationNotice, type ConversationNotice } from '@meeshy/shared/utils/conversation-notice';
import type {
  LastMessageAttachmentSummary,
  LastMessageCallSummary,
  LastMessageSystemEvent,
  PreviewAttachmentKind,
  PreviewProtection,
} from '@meeshy/shared/types/conversation-preview';

/**
 * La NATURE du dernier message d'une conversation (#7545) — ce que la ligne de
 * liste doit savoir du message au-delà de son texte, calculé UNE fois pour
 * `GET /conversations` (`core-list.ts`) et pour les trois émetteurs de
 * `conversation:updated` (`socketio/utils/lastMessagePreviewGroup.ts`).
 *
 * Tout ici est pur : aucune I/O, l'horloge est injectée.
 */

export interface PreviewProtectionFlags {
  readonly isBlurred?: boolean | null;
  readonly isViewOnce?: boolean | null;
  readonly isEncrypted?: boolean | null;
  readonly expiresAt?: Date | string | null;
  readonly ephemeralDuration?: number | null;
  /** #8634 — porte la flamme-œil (`EPHEMERAL_AFTER_READ`), qu'aucune colonne ne dit. */
  readonly effectFlags?: number | null;
  /**
   * #7451 — l'échéance SERVIE à ce lecteur pour un éphémère (`D(lecteur)`, ou la
   * plus tardive pour l'expéditeur — `servedEphemeralExpiresAt`). Seule une
   * lecture PAR LECTEUR la connaît (`GET /conversations`) ; une diffusion de
   * room l'ignore et laisse le client décompter depuis sa réception.
   */
  readonly servedExpiresAt?: Date | null;
  /**
   * #8630 — la mort, pour ce lecteur, de ce que le message CITE : une réponse
   * meurt avec ce qu'elle cite, éphémère ou non.
   */
  readonly quotedDeathAt?: Date | null;
}

/**
 * Borne de lecture des pièces jointes d'un dernier message pour son résumé,
 * partagée par `GET /conversations` et le socket. Le COMPTE reste exact
 * (`_count`) au-delà ; seuls les familles et le poids se lisent sur ces
 * premières-ci.
 */
export const PREVIEW_ATTACHMENT_SUMMARY_LIMIT = 50;

const WITHHOLDING: ReadonlySet<PreviewProtection> = new Set(['expired', 'view-once', 'blurred', 'encrypted', 'after-read']);

/**
 * La protection qui qualifie l'aperçu, dans l'ordre du cumul d'effets validé
 * (#7546) : expiré > vue unique > flou > chiffré > flamme-œil > éphémère.
 *
 * La flamme-œil (#8634) RETIENT comme une vue unique : son lecteur la consomme
 * en la VOYANT dans le fil, et la liste la lui donnait à lire sans jamais la
 * consommer.
 *
 * La péremption se juge par `resolveLastMessageSummaryKind`, la loi partagée
 * avec iOS, `ephemeralDuration` COMPRIS : pour un éphémère, `expiresAt` est
 * l'heure interne de destruction, jamais l'échéance du lecteur (#7451) — sans
 * elle, un éphémère se rendait « expiré » ou « actif » selon une horloge qui
 * n'est pas la sienne.
 */
export function resolvePreviewProtection(
  flags: PreviewProtectionFlags,
  now: Date = new Date(),
): PreviewProtection | null {
  const kind = resolveLastMessageSummaryKind(
    {
      isBlurred: flags.isBlurred,
      isViewOnce: flags.isViewOnce,
      expiresAt: flags.expiresAt,
      ephemeralDuration: flags.ephemeralDuration,
      effectFlags: flags.effectFlags,
    },
    now,
  );
  if (kind === 'expired' || readerEphemeralExpired(flags, now)) return 'expired';
  if (flags.isViewOnce === true) return 'view-once';
  if (flags.isBlurred === true) return 'blurred';
  if (flags.isEncrypted === true) return 'encrypted';
  if (kind === 'afterRead') return 'after-read';
  if (kind === 'ephemeralActive') return 'ephemeral';
  return null;
}

function readerEphemeralExpired(flags: PreviewProtectionFlags, now: Date): boolean {
  if (flags.quotedDeathAt != null && flags.quotedDeathAt.getTime() <= now.getTime()) return true;
  return hasPerReaderEphemeralDeadline(flags) && flags.servedExpiresAt != null && flags.servedExpiresAt.getTime() <= now.getTime();
}

/** `true` quand ni le texte, ni les traductions, ni les pièces jointes ne doivent partir. */
export function isPreviewWithheld(protection: PreviewProtection | null): boolean {
  return protection !== null && WITHHOLDING.has(protection);
}

export function previewAttachmentKind(mimeType: string | null | undefined): PreviewAttachmentKind {
  const mime = (mimeType ?? '').toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'file';
}

export interface SummarizableAttachment {
  readonly mimeType?: string | null;
  readonly fileSize?: number | null;
}

/**
 * Le résumé de TOUTES les pièces jointes. `totalCount` (le `_count` Prisma)
 * l'emporte sur la longueur de la liste quand la lecture a été bornée ; les
 * familles et le poids se lisent sur ce qui a été chargé.
 */
export function summarizeAttachments(
  attachments: readonly SummarizableAttachment[],
  totalCount?: number | null,
): LastMessageAttachmentSummary | null {
  const count = Math.max(totalCount ?? 0, attachments.length);
  if (count === 0) return null;
  const kinds = attachments.reduce<Partial<Record<PreviewAttachmentKind, number>>>((acc, attachment) => {
    const kind = previewAttachmentKind(attachment.mimeType);
    return { ...acc, [kind]: (acc[kind] ?? 0) + 1 };
  }, {});
  const sizes = attachments
    .map((attachment) => attachment.fileSize)
    .filter((size): size is number => typeof size === 'number' && Number.isFinite(size) && size >= 0);
  return {
    count,
    kinds,
    totalSize: sizes.length === 0 ? null : sizes.reduce((sum, size) => sum + size, 0),
  };
}

const CALL_OUTCOMES: ReadonlySet<string> = new Set(['completed', 'missed', 'rejected', 'failed']);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Lit `Message.metadata` comme une synthèse d'appel (`CallSummaryMetadata`,
 * `utils/call-summary.ts`), ou rend `null`. Valide plutôt que caste : la
 * colonne est un JSON libre partagé par plusieurs familles de messages.
 */
export function callSummaryFromMetadata(metadata: unknown): LastMessageCallSummary | null {
  const raw = asRecord(metadata);
  if (!raw || (raw.kind !== 'call' && raw.kind !== 'call-live')) return null;
  if (typeof raw.callId !== 'string' || typeof raw.initiatorId !== 'string') return null;
  const outcome = raw.kind === 'call-live' ? 'ongoing' : raw.outcome;
  if (outcome !== 'ongoing' && (typeof outcome !== 'string' || !CALL_OUTCOMES.has(outcome))) return null;
  const duration = typeof raw.durationSeconds === 'number' && Number.isFinite(raw.durationSeconds)
    ? Math.max(0, Math.floor(raw.durationSeconds))
    : 0;
  return {
    callId: raw.callId,
    kind: raw.callType === 'video' ? 'video' : 'audio',
    outcome: outcome as LastMessageCallSummary['outcome'],
    durationSec: duration,
    initiatorId: raw.initiatorId,
    endedByInitiator: raw.endedByInitiator === true,
  };
}

const ENCRYPTION_MODES: ReadonlySet<string> = new Set(['e2ee', 'server', 'hybrid']);

export interface SystemEventSource {
  readonly messageType?: string | null;
  readonly messageSource?: string | null;
  readonly metadata?: unknown;
}

function isSystemMessage(message: SystemEventSource): boolean {
  return message.messageType === 'system' || message.messageSource === 'system';
}

/**
 * Une arrivée ajoutée par un tiers se dit « Demo a ajouté Bob » (#7593) ; une
 * arrivée de soi-même (lien, conversation globale) « Bob a rejoint ». Les
 * params sont des NOMS affichés, ceux que `composeConversationPreview` lit.
 */
function joinNoticeEvent(notice: JoinNoticeMetadata): LastMessageSystemEvent {
  if (notice.addedBy) {
    return { key: 'system.member-added', params: { actor: notice.addedBy.displayName, target: notice.displayName } };
  }
  return { key: 'system.member-joined', params: { name: notice.displayName } };
}

function conversationNoticeEvent(notice: ConversationNotice): LastMessageSystemEvent {
  switch (notice.kind) {
    case 'member-removed':
      return { key: 'system.member-removed', params: { actor: notice.actor.displayName, target: notice.target.displayName } };
    case 'member-left':
      return { key: 'system.member-left', params: { actor: notice.actor.displayName } };
    case 'conversation-renamed':
      return { key: 'system.conversation-renamed', params: { actor: notice.actor.displayName } };
    case 'conversation-image':
      return { key: 'system.conversation-image', params: { actor: notice.actor.displayName } };
    case 'message-lifetime':
      return { key: 'system.message-lifetime', params: { actor: notice.actor.displayName, seconds: notice.seconds ?? 0 } };
    case 'conversation-background':
      return { key: 'system.conversation-background', params: { actor: notice.actor.displayName, state: notice.change } };
  }
}

/**
 * L'auteur d'une désactivation du chiffrement de BOUT EN BOUT (#12522). Une
 * désactivation d'un mode serveur n'a pas de clé à elle : son texte de repli
 * fait foi (`system.generic`).
 */
function encryptionDisabledActor(raw: Record<string, unknown> | null): string | null {
  if (raw?.kind !== 'encryption-disabled' || raw.previousMode !== 'e2ee') return null;
  const actor = asRecord(raw.actor);
  return typeof actor?.displayName === 'string' && actor.displayName.length > 0 ? actor.displayName : null;
}

/**
 * L'événement système localisable d'un message système, ou `null` pour un
 * message ordinaire ou une synthèse d'appel (portée par `callSummary`). Jamais
 * le texte français stocké dans `content`.
 */
export function systemEventFromMessage(message: SystemEventSource): LastMessageSystemEvent | null {
  if (!isSystemMessage(message)) return null;
  if (callSummaryFromMetadata(message.metadata)) return null;
  const joinNotice = parseJoinNotice(message.metadata);
  if (joinNotice) return joinNoticeEvent(joinNotice);
  const arrivals = parseArrivalsNotice(message.metadata);
  if (arrivals) return { key: 'system.members-arrived', params: { ...arrivalsNoticeLine(arrivals).params, count: arrivals.count } };
  const notice = parseConversationNotice(message.metadata);
  if (notice) return conversationNoticeEvent(notice);
  const raw = asRecord(message.metadata);
  if (raw?.kind === 'encryption-enabled' && typeof raw.mode === 'string' && ENCRYPTION_MODES.has(raw.mode)) {
    return { key: 'system.encryption-enabled', params: { mode: raw.mode } };
  }
  const disabledBy = encryptionDisabledActor(raw);
  if (disabledBy) return { key: 'system.encryption-disabled', params: { actor: disabledBy } };
  return { key: 'system.generic', params: {} };
}

export interface NatureSource extends SystemEventSource {
  readonly isEncrypted?: boolean | null;
  readonly forwardedFromId?: string | null;
}

export interface LastMessageNature {
  readonly isEncrypted: boolean;
  readonly isForwarded: boolean;
  readonly systemEvent: LastMessageSystemEvent | null;
  readonly callSummary: LastMessageCallSummary | null;
  /** #26042 — la phrase d'un Bring ou sa réponse, que le client dit dans la langue de son lecteur. */
  readonly bring: BringMessageMark | null;
}

/**
 * Ce que la ligne dit du message au-delà de son texte — identique en REST
 * (`lastMessage.*`) et sur le socket (`lastMessage*`), et indépendant de la
 * protection : un appel ou un avis système n'a pas de contenu à retenir.
 */
export function resolveLastMessageNature(message: NatureSource): LastMessageNature {
  return {
    isEncrypted: message.isEncrypted === true,
    isForwarded: message.forwardedFromId != null,
    systemEvent: systemEventFromMessage(message),
    callSummary: callSummaryFromMetadata(message.metadata),
    bring: bringMarkOf(message.metadata),
  };
}
