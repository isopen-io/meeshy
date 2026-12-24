/**
 * CE QUI RESTE D'UN MESSAGE ÉCHU (#26336, porteur 2026-12-24).
 *
 * À l'échéance de sa durée de vie, un message n'est plus servi à personne. Une
 * COPIE scellée se garde treize mois, pour qu'un membre harcelé puisse la
 * remettre à l'administration ; puis elle est détruite. Une copie jointe à un
 * signalement vit autant que lui, plus le délai pour contester la décision.
 *
 * Personne ne lit une copie seul : un membre de l'administration la demande, un
 * autre l'accorde, pour sept jours.
 */

const DAY_S = 24 * 60 * 60;
const DAY_MS = DAY_S * 1000;

/** « Plus d'un an ». */
export const LAPSED_COPY_KEPT_MONTHS = 13;
/** Le délai pour contester une décision de modération (règlement (UE) 2022/2065, article 20). */
export const REPORT_EVIDENCE_KEPT_MONTHS = 6;
export const EVIDENCE_ACCESS_DAYS = 7;
export const EVIDENCE_REASON_BOUNDS = { min: 10, max: 500 } as const;

/** Un jour, une semaine, un mois, un an : ce qu'un membre peut joindre d'une conversation, disparu ou non. */
export const REPORT_PERIODS_SECONDS = [DAY_S, 7 * DAY_S, 30 * DAY_S, 365 * DAY_S] as const;

export const REPORT_ATTACHMENT_BOUNDS = {
  messageIds: 50,
  periodMessages: 200,
  declaredTexts: 50,
  declaredTextLength: 10_000,
} as const;

export const isReportPeriodSeconds = (value: unknown): value is (typeof REPORT_PERIODS_SECONDS)[number] =>
  REPORT_PERIODS_SECONDS.some((seconds) => seconds === value);

/** Le même jour, `months` mois plus tard ; un 31 tombe au dernier jour d'un mois plus court. */
function monthsLater(from: Date, months: number): Date {
  const firstOfTarget = new Date(from);
  firstOfTarget.setUTCDate(1);
  firstOfTarget.setUTCMonth(firstOfTarget.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(firstOfTarget.getUTCFullYear(), firstOfTarget.getUTCMonth() + 1, 0)).getUTCDate();
  const target = new Date(firstOfTarget);
  target.setUTCDate(Math.min(from.getUTCDate(), lastDay));
  return target;
}

export const lapsedCopyDestroyAfter = (lapsedAt: Date): Date => monthsLater(lapsedAt, LAPSED_COPY_KEPT_MONTHS);

const OPEN_STATUSES: readonly string[] = ['pending', 'under_review'];

export const reportIsOpen = (status: string): boolean => OPEN_STATUSES.includes(status);

/** Nul tant que le signalement est ouvert : une date poserait une destruction que l'examen attend. */
export const reportEvidenceDestroyAfter = (status: string, decidedAt: Date): Date | null =>
  reportIsOpen(status) ? null : monthsLater(decidedAt, REPORT_EVIDENCE_KEPT_MONTHS);

export const evidenceAccessExpiresAt = (approvedAt: Date): Date =>
  new Date(approvedAt.getTime() + EVIDENCE_ACCESS_DAYS * DAY_MS);

export type EvidenceAccessStatus = 'pending' | 'approved' | 'refused' | 'expired';

export type EvidenceAccessDates = {
  readonly approvedAt: Date | null;
  readonly refusedAt: Date | null;
  readonly expiresAt: Date | null;
};

/** Un accord sans échéance lisible est clos : le doute ne lit pas. */
export function evidenceAccessStatus({ approvedAt, refusedAt, expiresAt }: EvidenceAccessDates, now: Date): EvidenceAccessStatus {
  if (refusedAt) return 'refused';
  if (!approvedAt) return 'pending';
  return expiresAt && now.getTime() < expiresAt.getTime() ? 'approved' : 'expired';
}
