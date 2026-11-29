/**
 * #20896 — UNE loi dit si un lien de partage ADMET ENCORE, et un lien meurt de
 * QUATRE façons. Deux lecteurs en dérivent (`guestAccessEnd` pour la garde
 * commune d'un invité, `withoutExpiredShareLinks` pour les audiences) : ce qui
 * est gardé ici est la loi, et le fait que la dérivation ne la change pas.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

import {
  ADMISSION_UNREAD,
  GUEST_ADMISSION_CLOCK_MARGIN_MS,
  admissionRead,
  pendingRevocationAdmissionCutoff,
  shareLinkAdmissionEnd,
  shareLinkHasExpired,
  shareLinkRevocationAfterAdmission,
} from '../../../services/shareLinkAdmission';
import { guestAccessEnd } from '../../../services/guestAccessEnd';
import { loadGuestShareLinkGate } from '../../../services/shareLinkReadGate';

const NOW = new Date('2026-11-29T10:00:00.000Z');
const liveLink = { expiresAt: null, isActive: true, guestRevocationPendingAt: null };

describe('la projection de la loi est celle que ses lecteurs ENVOIENT', () => {
  // La première rédaction comparait la constante à une recopie littérale
  // d'elle-même : un témoin qui ne peut pas tomber pour une raison de
  // COMPORTEMENT (audit adversarial de #20896, constat 8). Ce qui porte la
  // propriété est la REQUÊTE que chaque lecteur émet — ici celle de la garde
  // commune d'un invité, l'autre étant gardée par
  // `fileReaderAdmission.deadLinks.test.ts`.
  it('la garde commune d’un invité lit les quatre colonnes, et pas une liste locale', async () => {
    // Le double DÉCLARE le paramètre que la production lui passe : sans lui, le
    // compilateur rend `TS2554` sur l'appel, et le cliquet des erreurs non
    // muettes le compte (c'est la deuxième fois dans ce lot).
    const findUnique = jest.fn(async (_args: { where: unknown; select: unknown }) => ({
      id: 'l1',
      expiresAt: null,
      isActive: true,
      guestRevocationPendingAt: null,
    }));
    await loadGuestShareLinkGate({ conversationShareLink: { findUnique } } as never, { shareLinkId: 'l1' });
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 'l1' },
      select: { id: true, expiresAt: true, isActive: true, guestRevocationPendingAt: true },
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
      admittedAt: admissionRead(new Date(pendingAt.getTime() - 1)),
      now: NOW,
    })).toBe('revocation-pending');
  });

  it('admet une entrée POSTÉRIEURE à la marque, marge d’horloge comprise', () => {
    const pendingAt = new Date(NOW.getTime() - 60_000);
    expect(shareLinkAdmissionEnd({
      link: { ...liveLink, guestRevocationPendingAt: pendingAt },
      admittedAt: admissionRead(new Date(pendingAt.getTime() + GUEST_ADMISSION_CLOCK_MARGIN_MS + 1)),
      now: NOW,
    })).toBeNull();
    expect(shareLinkAdmissionEnd({
      link: { ...liveLink, guestRevocationPendingAt: pendingAt },
      admittedAt: admissionRead(pendingRevocationAdmissionCutoff(pendingAt)),
      now: NOW,
    })).toBe('revocation-pending');
  });

  it('est fail-CLOSED quand la date d’entrée est ABSENTE sous une marque posée', () => {
    // `null` = ligne abîmée (`joinedAt` est `@default(now())`) : l'arbitrage de
    // #10492, inchangé.
    expect(shareLinkAdmissionEnd({
      link: { ...liveLink, guestRevocationPendingAt: new Date(NOW.getTime() - 60_000) },
      admittedAt: admissionRead(null),
      now: NOW,
    })).toBe('revocation-pending');
  });

  it('s’ABSTIENT quand la date d’entrée n’a pas été LUE — l’état NON LU n’est pas une date nulle', () => {
    // Audit adversarial de #20896 : aucun `select` d'audience socket ne porte
    // `joinedAt`, donc confondre les deux faisait fail-closer le chemin NOMINAL
    // et éjecter le porteur entré après la réouverture du lien.
    expect(shareLinkAdmissionEnd({
      link: { ...liveLink, guestRevocationPendingAt: new Date(NOW.getTime() - 60_000) },
      admittedAt: ADMISSION_UNREAD,
      now: NOW,
    })).toBeNull();
  });

  it('mais l’abstention ne couvre QUE la marque : les trois autres morts tranchent sans date', () => {
    const pending = new Date(NOW.getTime() - 60_000);
    expect(shareLinkAdmissionEnd({ link: { ...liveLink, isActive: false, guestRevocationPendingAt: pending }, admittedAt: ADMISSION_UNREAD, now: NOW })).toBe('closed');
    expect(shareLinkAdmissionEnd({ link: null, admittedAt: ADMISSION_UNREAD, now: NOW })).toBe('missing');
    expect(shareLinkAdmissionEnd({
      link: { expiresAt: new Date(NOW.getTime() - 1), isActive: true, guestRevocationPendingAt: pending },
      admittedAt: ADMISSION_UNREAD,
      now: NOW,
    })).toBe('expired');
  });

  it('l’ÉCHÉANCE passe avant les trois autres : un lien échu ET fermé est « expired »', () => {
    expect(shareLinkAdmissionEnd({
      link: { expiresAt: new Date(NOW.getTime() - 1), isActive: false, guestRevocationPendingAt: null },
      now: NOW,
    })).toBe('expired');
  });

  it('ne décide RIEN d’un lien dont on n’a lu ni l’activité ni la marque', () => {
    expect(shareLinkRevocationAfterAdmission({ link: {} })).toBeNull();
    expect(shareLinkRevocationAfterAdmission({ link: {}, admittedAt: ADMISSION_UNREAD })).toBeNull();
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
