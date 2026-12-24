import { describe, expect, it } from 'vitest';
import {
  EVIDENCE_ACCESS_DAYS,
  evidenceAccessExpiresAt,
  evidenceAccessStatus,
  isReportPeriodSeconds,
  LAPSED_COPY_KEPT_MONTHS,
  lapsedCopyDestroyAfter,
  REPORT_ATTACHMENT_BOUNDS,
  REPORT_PERIODS_SECONDS,
  reportEvidenceDestroyAfter,
  reportIsOpen,
} from '../lapsed-message-retention.js';

const at = (iso: string) => new Date(iso);

describe('la copie d’un message échu se garde treize mois, puis se détruit (#26336)', () => {
  it('compte en mois de calendrier, plus d’un an', () => {
    expect(LAPSED_COPY_KEPT_MONTHS).toBe(13);
    expect(lapsedCopyDestroyAfter(at('2026-12-24T10:15:00Z'))).toEqual(at('2028-01-24T10:15:00Z'));
  });

  it('un 31 tombe au dernier jour du mois d’arrivée, jamais dans le mois suivant', () => {
    expect(lapsedCopyDestroyAfter(at('2027-01-31T00:00:00Z'))).toEqual(at('2028-02-29T00:00:00Z'));
    expect(lapsedCopyDestroyAfter(at('2027-05-31T23:59:59Z'))).toEqual(at('2028-06-30T23:59:59Z'));
  });
});

describe('un signalement retient ce qui lui est joint', () => {
  it.each(['pending', 'under_review'])('ouvert (%s) : aucune date de destruction', (status) => {
    expect(reportIsOpen(status)).toBe(true);
    expect(reportEvidenceDestroyAfter(status, at('2026-12-24T00:00:00Z'))).toBeNull();
  });

  it.each(['resolved', 'rejected', 'dismissed', 'inconnu'])('clos (%s) : six mois pour contester', (status) => {
    expect(reportIsOpen(status)).toBe(false);
    expect(reportEvidenceDestroyAfter(status, at('2026-08-31T08:00:00Z'))).toEqual(at('2027-02-28T08:00:00Z'));
  });
});

describe('ce qu’un membre peut joindre', () => {
  it('des périodes connues, et rien d’autre', () => {
    expect(REPORT_PERIODS_SECONDS).toEqual([86_400, 604_800, 2_592_000, 31_536_000]);
    REPORT_PERIODS_SECONDS.forEach((seconds) => expect(isReportPeriodSeconds(seconds)).toBe(true));
    [0, 3600, 86_401, '86400', null, undefined, Number.NaN].forEach((value) => expect(isReportPeriodSeconds(value)).toBe(false));
  });

  it('des plafonds qui tiennent dans une lecture', () => {
    expect(REPORT_ATTACHMENT_BOUNDS).toEqual({ messageIds: 50, periodMessages: 200, declaredTexts: 50, declaredTextLength: 10_000 });
  });
});

describe('l’accord de lecture (deux personnes, sept jours)', () => {
  const approvedAt = at('2026-12-24T12:00:00Z');
  const expiresAt = evidenceAccessExpiresAt(approvedAt);

  it('dure sept jours', () => {
    expect(EVIDENCE_ACCESS_DAYS).toBe(7);
    expect(expiresAt).toEqual(at('2026-12-31T12:00:00Z'));
  });

  it('attend, s’ouvre, se referme, ou se refuse', () => {
    expect(evidenceAccessStatus({ approvedAt: null, refusedAt: null, expiresAt: null }, approvedAt)).toBe('pending');
    expect(evidenceAccessStatus({ approvedAt, refusedAt: null, expiresAt }, at('2026-12-31T11:59:59Z'))).toBe('approved');
    expect(evidenceAccessStatus({ approvedAt, refusedAt: null, expiresAt }, expiresAt)).toBe('expired');
    expect(evidenceAccessStatus({ approvedAt: null, refusedAt: approvedAt, expiresAt: null }, approvedAt)).toBe('refused');
  });

  it('un accord sans échéance lisible ne vaut pas accord', () => {
    expect(evidenceAccessStatus({ approvedAt, refusedAt: null, expiresAt: null }, approvedAt)).toBe('expired');
    expect(evidenceAccessStatus({ approvedAt, refusedAt: approvedAt, expiresAt }, approvedAt)).toBe('refused');
  });
});
