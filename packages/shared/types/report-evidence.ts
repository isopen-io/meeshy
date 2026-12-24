/**
 * Les messages joints à un signalement, et leur lecture par l'administration
 * (#26336, #26337). Formes de FIL : les dates y sont des chaînes ISO.
 */
import type { EvidenceAccessStatus } from '../utils/lapsed-message-retention.js';

/** `GET /reports/capabilities` : `null` ⇒ le client ne propose pas de joindre des messages. */
export type ReportCapabilities = {
  readonly attachedMessages: { readonly max: number; readonly periods: readonly number[] } | null;
};

/** Les messages récents d'une conversation, y compris ceux qui ont disparu depuis. */
export type ReportAttachedPeriod = { readonly conversationId: string; readonly seconds: number };

/** Le texte qu'un membre recopie d'une conversation de bout en bout : rien ne prouve qu'il est exact. */
export type ReportDeclaredMessage = { readonly messageId: string; readonly text: string };

/** Ce qu'un signalement peut porter en plus de son motif. */
export type ReportAttachmentRequest = {
  readonly attachedMessageIds?: readonly string[];
  readonly attachedPeriod?: ReportAttachedPeriod;
  readonly declaredMessages?: readonly ReportDeclaredMessage[];
};

/** Ce que dit un signalement de ses pièces, sans en montrer aucune. */
export type ReportEvidenceSummary = {
  readonly count: number;
  readonly declared: number;
  readonly from: string | null;
  readonly to: string | null;
};

export type ReportEvidenceAccess = {
  readonly id: string;
  readonly reportId: string;
  readonly status: EvidenceAccessStatus;
  readonly requestedBy: string;
  readonly decidedBy: string | null;
  readonly reason: string;
  readonly createdAt: string;
  readonly decidedAt: string | null;
  readonly expiresAt: string | null;
};

export type ReportEvidenceFile = {
  readonly index: number;
  readonly name: string;
  readonly mimeType: string;
  readonly size: number;
  /** `false` : le fichier n'a pas été gardé (trop lourd, ou déjà détruit). */
  readonly kept: boolean;
};

export type ReportEvidenceMessage = {
  /** L'identifiant de la COPIE, celui que nomme la lecture d'un fichier. */
  readonly id: string;
  readonly messageId: string;
  readonly conversationId: string;
  readonly sender: { readonly participantId: string; readonly userId: string | null; readonly displayName: string | null };
  readonly sentAt: string;
  /** `false` : texte déclaré par le signalant. */
  readonly proven: boolean;
  readonly messageType: string;
  readonly language: string;
  readonly content: string;
  readonly files: readonly ReportEvidenceFile[];
};
