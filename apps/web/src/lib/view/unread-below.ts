/**
 * LE COMPTE DE NON-LUS SOUS LA FENÊTRE (#5774, travail 3/3) — miroir
 * `MessageListViewController.pendingUnreadCount` (:67, :2060-2075,
 * :710-717) : un message qui ENTRE dans le fil pendant que le lecteur n'est
 * PAS près du bas compte, SAUF s'il vient du lecteur lui-même (envoi propre
 * depuis l'historique). Le premier chargement (le SEED) ne compte jamais —
 * c'est un fil qui s'ouvre, pas un fil qui reçoit.
 *
 * Réducteur PUR, comme `scene/activity.ts` : cet écran lit le CACHE
 * (`threadData.messages`), jamais le transport — que l'entrée vienne d'un
 * re-fetch HTTP ou (demain, #5494) d'un `message:new` socket ne change rien
 * à cette loi.
 */

import { messageProtection } from '@meeshy/shared/utils/message-protection';

import { electServedAudio } from '@/lib/api/prism';
import type { Attachment, Message } from '@/lib/api/types';
import { protectionOf } from '@/lib/reading-mode/protection';
import { endToEndSealed } from '@/lib/view/end-to-end-sealed';
import { kindOf } from '@/lib/view/message';
import { metadataOf } from '@/lib/view/message-metadata';

export type UnreadBelowMessage = {
  readonly id: string;
  readonly senderId: string;
};

export type UnreadBelowState = {
  readonly count: number;
  readonly lastUnreadId: string | null;
  /** Les identifiants déjà vus — un même id revu (re-fetch identique) ne recompte jamais. */
  readonly seenIds: ReadonlySet<string>;
};

export const initialUnreadBelowState = (): UnreadBelowState => ({
  count: 0,
  lastUnreadId: null,
  seenIds: new Set(),
});

export type UnreadBelowEvent =
  | { readonly type: 'messages'; readonly messages: readonly UnreadBelowMessage[]; readonly viewerId: string; readonly nearBottom: boolean }
  | { readonly type: 'near-bottom' }
  | { readonly type: 'reset' };

export function reduceUnreadBelow(state: UnreadBelowState, event: UnreadBelowEvent): UnreadBelowState {
  switch (event.type) {
    case 'near-bottom':
    case 'reset':
      return state.count === 0 && state.lastUnreadId === null ? state : { ...state, count: 0, lastUnreadId: null };

    case 'messages': {
      const isFirstSnapshot = state.seenIds.size === 0;
      const newOnes = event.messages.filter((m) => !state.seenIds.has(m.id));
      const nextSeen = newOnes.length === 0 ? state.seenIds : new Set([...state.seenIds, ...newOnes.map((m) => m.id)]);

      if (isFirstSnapshot || newOnes.length === 0) {
        return nextSeen === state.seenIds ? state : { ...state, seenIds: nextSeen };
      }

      if (event.nearBottom) {
        return { count: 0, lastUnreadId: null, seenIds: nextSeen };
      }

      const fromOthers = newOnes.filter((m) => m.senderId !== event.viewerId);
      if (fromOthers.length === 0) return { ...state, seenIds: nextSeen };

      const mostRecent = fromOthers[fromOthers.length - 1];
      return {
        count: state.count + fromOthers.length,
        lastUnreadId: mostRecent?.id ?? state.lastUnreadId,
        seenIds: nextSeen,
      };
    }
  }
}

/**
 * LE TEXTE DU BOUTON « REVENIR EN BAS » (#12983, #12993) — le texte servi par
 * le Prisme, sauf pour un message dont la bulle ne montre pas le texte :
 * - scellé de bout en bout : le web n'en tient que le littéral `[Encrypted]`
 *   (même loi que le fil, `endToEndSealed`) ;
 * - protégé : la passerelle sert aux membres le texte d'une vue unique ou
 *   d'un message flouté pour que le client le VOILE. Le bouton se tait dès
 *   que `protectionOf` (la loi que la bulle consomme) n'est pas `standard`,
 *   ou que les drapeaux d'effet déclarent une vue unique ou un flou
 *   (`messageProtection`, fail-closed sur une charge qui ne pose que
 *   `effectFlags`).
 */
export type UnreadPreviewMessage = Pick<
  Message,
  'isEncrypted' | 'encryptionMode' | 'deletedAt' | 'isViewOnce' | 'viewOnceCount' | 'isBlurred' | 'expiresAt' | 'effectFlags'
> & { readonly ephemeralDuration?: number };

export function unreadPreviewText(
  message: UnreadPreviewMessage | undefined,
  servedText: string | undefined,
  now: number,
): string | null {
  if (message === undefined || endToEndSealed(message)) return null;
  if (protectionOf(message, now) !== 'standard') return null;
  const declared = messageProtection(message);
  if (declared.viewOnce || declared.blurred) return null;
  return servedText ?? null;
}

export type UnreadAttachmentKind = 'image' | 'video' | 'audio' | 'file';

export type UnreadAttachmentPreview = {
  readonly kind: UnreadAttachmentKind;
  readonly thumbnailUrl: string | null;
};

type UnreadPiece = Pick<Attachment, 'mimeType' | 'fileUrl'> &
  Partial<Pick<Attachment, 'id' | 'duration' | 'transcription' | 'translations' | 'alt' | 'originalName'>> & {
  readonly thumbnailUrl?: string | null;
  readonly isViewOnce?: boolean;
  readonly isBlurred?: boolean;
};

export type UnreadAttachmentMessage = UnreadPreviewMessage &
  Partial<Pick<Message, 'metadata' | 'originalLanguage'>> & { readonly attachments?: readonly UnreadPiece[] | null };

const thumbnailOf = (kind: UnreadAttachmentKind, piece: UnreadPiece): string | null => {
  if (kind === 'image') return piece.thumbnailUrl ?? piece.fileUrl ?? null;
  if (kind === 'video') return piece.thumbnailUrl ?? null;
  return null;
};

export function unreadAttachmentPreview(message: UnreadAttachmentMessage | undefined, now: number): UnreadAttachmentPreview | null {
  if (message === undefined || endToEndSealed(message)) return null;
  if (message.expiresAt != null || protectionOf(message, now) !== 'standard') return null;
  const declared = messageProtection(message);
  if (declared.viewOnce || declared.blurred) return null;
  const piece = message.attachments?.[0];
  if (piece === undefined || piece.isViewOnce === true || piece.isBlurred === true) return null;
  const kind = kindOf(piece);
  return { kind, thumbnailUrl: thumbnailOf(kind, piece) };
}

/**
 * LE VOCAL NON LU QUI S'ÉCOUTE DEPUIS LA PASTILLE (#21803, iOS `onPlayAudio`) : la même
 * porte que sa tuile (`unreadAttachmentPreview` — protégé, scellé ou éphémère : rien), puis
 * la piste élue par le Prisme du lecteur (`electServedAudio`, une seule descente).
 */
export type UnreadVoice = { readonly id: string; readonly src: string; readonly durationSeconds: number };

export function unreadVoiceOf(
  message: UnreadAttachmentMessage | undefined,
  { preferredLanguages, now }: { readonly preferredLanguages: readonly string[]; readonly now: number },
): UnreadVoice | null {
  if (unreadAttachmentPreview(message, now)?.kind !== 'audio') return null;
  const piece = message?.attachments?.[0];
  if (piece === undefined || piece.fileUrl === '') return null;
  const { track } = electServedAudio({
    preferredLanguages,
    attachment: {
      fileUrl: piece.fileUrl,
      ...(piece.transcription === undefined ? {} : { transcription: piece.transcription }),
      ...(piece.translations === undefined ? {} : { translations: piece.translations }),
      ...(piece.alt === undefined ? {} : { alt: piece.alt }),
      originalName: piece.originalName ?? '',
    },
    fallbackLanguage: message?.originalLanguage ?? 'fr',
  });
  const durationMs = track.durationMs ?? piece.duration ?? 0;
  return { id: piece.id ?? piece.fileUrl, src: track.url, durationSeconds: Math.round(durationMs / 1000) };
}

/**
 * L'APPEL NON VU DANS LA PASTILLE (#21803) — miroir de `unreadCallIndicator(for:)`
 * (`ConversationView+ScrollIndicators.swift`) : en cours, le glyphe sans teinte propre (la
 * pastille est déjà accentuée) ; manqué ou refusé, en rouge ; interrompu, en orange ;
 * abouti, rien — un appel fini n'est pas une action en attente.
 */
export type UnreadCall = { readonly media: 'audio' | 'video'; readonly tone: 'error' | 'warning' | null };

const CALL_TONE: Readonly<Record<string, UnreadCall['tone'] | undefined>> = { missed: 'error', rejected: 'error', failed: 'warning' };

export function unreadCallOf(message: Pick<UnreadAttachmentMessage, 'metadata'> | undefined): UnreadCall | null {
  const metadata = message === undefined ? null : metadataOf(message);
  if (metadata === null || (metadata.kind !== 'call' && metadata.kind !== 'call-live')) return null;
  const media = metadata.callType === 'video' ? 'video' : 'audio';
  if (metadata.kind === 'call-live') return { media, tone: null };
  const tone = typeof metadata.outcome === 'string' ? CALL_TONE[metadata.outcome] : undefined;
  return tone === undefined ? null : { media, tone };
}
