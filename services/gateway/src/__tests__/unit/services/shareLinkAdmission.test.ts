/**
 * #20896 — UNE loi dit si un lien de partage ADMET ENCORE, et un lien meurt de
 * QUATRE façons. Deux lecteurs en dérivent (`guestAccessEnd` pour la garde
 * commune d'un invité, `withoutExpiredShareLinks` pour les audiences) : ce qui
 * est gardé ici est la loi, et le fait que la dérivation ne la change pas.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';

import {
  GUEST_ADMISSION_CLOCK_MARGIN_MS,
  SHARE_LINK_ADMISSION_SELECT,
  pendingRevocationAdmissionCutoff,
  shareLinkAdmissionEnd,
  shareLinkHasExpired,
  shareLinkRevocationAfterAdmission,
} from '../../../services/shareLinkAdmission';
import { guestAccessEnd } from '../../../services/guestAccessEnd';

const NOW = new Date('2026-11-29T10:00:00.000Z');
const liveLink = { expiresAt: null, isActive: true, guestRevocationPendingAt: null };

describe('la projection de la loi', () => {
  it('demande les QUATRE colonnes — un lecteur ne peut pas en demander trois', () => {
    expect(SHARE_LINK_ADMISSION_SELECT).toEqual({
      id: true,
      expiresAt: true,
      isActive: true,
      guestRevocationPendingAt: true,
    });
  });
});

describe('shareLinkAdmissionEnd — les quatre morts', () => {
  it('admet un lien vivant', () => {
    expect(shareLinkAdmissionEnd({ link: liveLink, now: NOW })).toBeNull();
  });

  it('nomme l’ÉCHÉANCE dépassée', () => {
    expect(shareLinkAdmissionEnd({ link: { ...liveLink, expiresAt: new Date(NOW.getTime() - 1) }, now: NOW }))
      .toBe('expired');
  });

  it('nomme la FERMETURE — la mort qu’aucune audience ne lisait', () => {
    expect(shareLinkAdmissionEnd({ link: { ...liveLink, isActive: false }, now: NOW })).toBe('closed');
  });

  it('nomme la ligne DISPARUE', () => {
    expect(shareLinkAdmissionEnd({ link: null, now: NOW })).toBe('missing');
    expect(shareLinkAdmissionEnd({ link: undefined, now: NOW })).toBe('missing');
  });

  it('nomme la RÉVOCATION EN ATTENTE pour une admission antérieure à la marque', () => {
    const pendingAt = new Date(NOW.getTime() - 60_000);
    expect(shareLinkAdmissionEnd({
      link: { ...liveLink, guestRevocationPendingAt: pendingAt },
      joinedAt: new Date(pendingAt.getTime() - 1),
      now: NOW,
    })).toBe('revocation-pending');
  });

  it('admet une entrée POSTÉRIEURE à la marque, marge d’horloge comprise', () => {
    const pendingAt = new Date(NOW.getTime() - 60_000);
    expect(shareLinkAdmissionEnd({
      link: { ...liveLink, guestRevocationPendingAt: pendingAt },
      joinedAt: new Date(pendingAt.getTime() + GUEST_ADMISSION_CLOCK_MARGIN_MS + 1),
      now: NOW,
    })).toBeNull();
    expect(shareLinkAdmissionEnd({
      link: { ...liveLink, guestRevocationPendingAt: pendingAt },
      joinedAt: pendingRevocationAdmissionCutoff(pendingAt),
      now: NOW,
    })).toBe('revocation-pending');
  });

  it('est fail-CLOSED quand la date d’entrée est inconnue sous une marque posée', () => {
    expect(shareLinkAdmissionEnd({
      link: { ...liveLink, guestRevocationPendingAt: new Date(NOW.getTime() - 60_000) },
      now: NOW,
    })).toBe('revocation-pending');
  });

  it('l’ÉCHÉANCE passe avant les trois autres : un lien échu ET fermé est « expired »', () => {
    expect(shareLinkAdmissionEnd({
      link: { expiresAt: new Date(NOW.getTime() - 1), isActive: false, guestRevocationPendingAt: null },
      now: NOW,
    })).toBe('expired');
  });

  it('ne décide RIEN d’un lien dont on n’a lu ni l’activité ni la marque', () => {
    expect(shareLinkRevocationAfterAdmission({ link: {} })).toBeNull();
    expect(shareLinkRevocationAfterAdmission({ link: { isActive: null, guestRevocationPendingAt: null } })).toBeNull();
  });

  it('shareLinkHasExpired ne dit rien d’un lien introuvable — c’est la loi entière qui le fait', () => {
    expect(shareLinkHasExpired(null, NOW)).toBe(false);
    expect(shareLinkHasExpired(undefined, NOW)).toBe(false);
    expect(shareLinkHasExpired({ expiresAt: null }, NOW)).toBe(false);
  });
});

describe('guestAccessEnd en DÉRIVE la même loi, sans changer son ORDRE (#10457)', () => {
  const live = { isActive: true, bannedAt: null, joinedAt: new Date(NOW.getTime() - 3_600_000) };

  it('garde l’échéance AVANT la participation', () => {
    expect(guestAccessEnd({
      linkExpiresAt: new Date(NOW.getTime() - 1),
      participation: null,
      now: NOW,
    })).toBe('link-expired');
  });

  it('garde la participation AVANT les trois morts d’après admission', () => {
    expect(guestAccessEnd({
      linkExpiresAt: null,
      linkIsActive: false,
      participation: { isActive: false, bannedAt: null },
      now: NOW,
    })).toBe('revoked');
  });

  it('projette les trois causes sur UN verdict — « accès retiré »', () => {
    expect(guestAccessEnd({ linkExpiresAt: null, linkIsActive: false, participation: live, now: NOW })).toBe('revoked');
    expect(guestAccessEnd({ linkExpiresAt: null, linkMissing: true, participation: live, now: NOW })).toBe('revoked');
    expect(guestAccessEnd({
      linkExpiresAt: null,
      linkRevocationPendingAt: new Date(NOW.getTime() - 60_000),
      participation: live,
      now: NOW,
    })).toBe('revoked');
  });

  it('n’invente aucune révocation pour un invité sans lien', () => {
    expect(guestAccessEnd({ linkExpiresAt: null, participation: live, now: NOW })).toBeNull();
  });
});
