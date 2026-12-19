/**
 * La TRACE d'un enregistrement reçu au-delà de son plafond (#21184).
 *
 * Le client arrête l'enregistrement au plafond (`capture-limits.ts`) ; la
 * passerelle ne refuse JAMAIS une pièce qui le dépasse — on ne perd pas une
 * voix pour une seconde de trop. Elle journalise et compte, pour mesurer les
 * clients qui ne bornent pas encore. Rien du contenu ne part : ni nom de
 * fichier, ni texte, ni identifiant d'utilisateur. Pour une pièce chiffrée,
 * la durée jugée est celle que le client a DÉCLARÉE.
 */
import { captureLimitFor, isOverCaptureLimit } from '@meeshy/shared/types/capture-limits';
import { parseDeclaredAudioKind, isContentOrigin } from '@meeshy/shared/types/content-origin';
import { getAttachmentType } from '@meeshy/shared/types/attachment';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { processCaptureOverLimitMetrics, type CaptureOverLimitKind } from '../metrics/captureOverLimitMetrics.js';

export type CaptureClientFacts = {
  readonly platform: string | null;
  readonly appVersion: string | null;
};

export type CaptureOverLimitFacts = CaptureClientFacts & {
  readonly kind: CaptureOverLimitKind;
  readonly durationMs: number;
  readonly limitMs: number;
};

export type CaptureOverLimitSink = {
  readonly warn: (message: 'capture_over_limit', facts: CaptureOverLimitFacts) => void;
  readonly count: (labels: { readonly platform: string | null; readonly kind: CaptureOverLimitKind }) => void;
};

export type TracedPiece = {
  readonly mimeType: string;
  readonly audioKind?: string | null;
  readonly origin?: string | null;
  /** Millisecondes, comme `MessageAttachment.duration`. */
  readonly duration?: number | null;
};

const logger = enhancedLogger.child({ module: 'captureOverLimit' });

const defaultSink: CaptureOverLimitSink = {
  warn: (message, facts) => logger.warn(message, facts),
  count: (labels) => processCaptureOverLimitMetrics.count(labels),
};

type HeaderBag = { readonly get?: (name: string) => string | null } & Record<string, unknown>;

const headerOf = (headers: unknown, name: string): string | null => {
  if (!headers || typeof headers !== 'object') return null;
  const bag = headers as HeaderBag;
  const raw = typeof bag.get === 'function' ? bag.get(name) : bag[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
};

/** Les en-têtes que `download.ts` lit déjà : `x-meeshy-*` d'abord, `x-app-*` ensuite. */
export const captureClientFacts = (headers: unknown): CaptureClientFacts => ({
  platform: headerOf(headers, 'x-meeshy-platform') ?? headerOf(headers, 'x-app-platform'),
  appVersion: headerOf(headers, 'x-meeshy-version') ?? headerOf(headers, 'x-app-version'),
});

export const recordCaptureOverLimit = (facts: CaptureOverLimitFacts, sink: CaptureOverLimitSink = defaultSink): void => {
  sink.warn('capture_over_limit', facts);
  sink.count({ platform: facts.platform, kind: facts.kind });
};

/**
 * Juge une pièce reçue ; rend `true` quand elle a été tracée. Ne lève JAMAIS :
 * une aide à la mesure ne casse pas un envoi déjà persisté.
 */
export const traceCaptureOverLimit = (
  piece: TracedPiece,
  client: CaptureClientFacts,
  sink: CaptureOverLimitSink = defaultSink,
): boolean => {
  try {
    return judgeAndRecord(piece, client, sink);
  } catch {
    return false;
  }
};

const judgeAndRecord = (piece: TracedPiece, client: CaptureClientFacts, sink: CaptureOverLimitSink): boolean => {
  if (typeof piece?.mimeType !== 'string') return false;
  const attachmentType = getAttachmentType(piece.mimeType);
  const limitMs = captureLimitFor({
    attachmentType,
    audioKind: parseDeclaredAudioKind(piece.audioKind, attachmentType),
    origin: isContentOrigin(piece.origin) ? piece.origin : null,
  });
  const durationMs = piece.duration ?? 0;
  if (limitMs === null || !isOverCaptureLimit(durationMs, limitMs)) return false;
  recordCaptureOverLimit({
    platform: client.platform,
    appVersion: client.appVersion,
    kind: attachmentType === 'audio' ? 'voice' : 'captured_video',
    durationMs,
    limitMs,
  }, sink);
  return true;
};
