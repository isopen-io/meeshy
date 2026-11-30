/**
 * #21181 — l'ancienneté d'un appareil se mesure depuis sa PREMIÈRE connexion
 * au compte : le plus ancien `createdAt` des sessions du même appareil. Une
 * session révoquée pour un motif de sécurité ne compte pas, et remet la mesure
 * à zéro pour tout ce qui la précède.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { DEVICE_SENIORITY_DELAYS_MS } from '@meeshy/shared/types/device-seniority';
import { deviceSeniority, type SeniorityRow } from '../../../utils/device-seniority';
import { parseUserAgent } from '../../../services/GeoIPService';

const HOUR = 60 * 60 * 1000;
const NOW = new Date('2026-11-30T12:00:00.000Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * HOUR);

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function row(overrides: Partial<SeniorityRow> & Pick<SeniorityRow, 'id' | 'createdAt'>): SeniorityRow {
  return {
    userAgent: IPHONE_UA,
    deviceModel: null,
    country: 'FR',
    isValid: true,
    invalidatedReason: null,
    invalidatedAt: null,
    ...overrides,
  };
}

const measure = (current: SeniorityRow, history: readonly SeniorityRow[]) =>
  deviceSeniority({ current, history, parseAgent: parseUserAgent });

describe('deviceSeniority — la première connexion de l’appareil', () => {
  it('un appareil sans passé se mesure depuis sa propre session, et les délais en découlent', () => {
    const current = row({ id: 'c', createdAt: hoursAgo(10) });
    const result = measure(current, []);

    expect(result.firstSeenAt).toEqual(hoursAgo(10));
    expect(result.canChangePasswordAt.getTime()).toBe(hoursAgo(10).getTime() + DEVICE_SENIORITY_DELAYS_MS.changePassword);
    expect(result.canRevokeOthersAt.getTime()).toBe(hoursAgo(10).getTime() + DEVICE_SENIORITY_DELAYS_MS.revokeOthers);
  });

  it('une session plus ancienne du MÊME appareil recule la première connexion, même close par une déconnexion ordinaire', () => {
    const current = row({ id: 'c', createdAt: hoursAgo(2) });
    const history = [row({ id: 'old', createdAt: hoursAgo(100), isValid: false, invalidatedReason: 'logout', invalidatedAt: hoursAgo(50) })];

    expect(measure(current, history).firstSeenAt).toEqual(hoursAgo(100));
  });

  it('une session d’un AUTRE appareil ne compte pas', () => {
    const current = row({ id: 'c', createdAt: hoursAgo(2) });
    const history = [row({ id: 'mac', createdAt: hoursAgo(500), userAgent: MAC_UA })];

    expect(measure(current, history).firstSeenAt).toEqual(hoursAgo(2));
  });

  it('une session d’un autre pays ne fait pas reconnaître l’appareil', () => {
    const current = row({ id: 'c', createdAt: hoursAgo(2), country: 'BR' });
    const history = [row({ id: 'old', createdAt: hoursAgo(500), country: 'FR' })];

    expect(measure(current, history).firstSeenAt).toEqual(hoursAgo(2));
  });

  it('un modèle différent du modèle retenu ne fait pas reconnaître l’appareil', () => {
    const current = row({ id: 'c', createdAt: hoursAgo(2), deviceModel: 'iPhone 12' });
    const history = [row({ id: 'old', createdAt: hoursAgo(500), deviceModel: 'iPhone 15 Pro' })];

    expect(measure(current, history).firstSeenAt).toEqual(hoursAgo(2));
  });

  it('une empreinte qui revient après une révocation pour motif de sécurité repart de zéro', () => {
    const current = row({ id: 'c', createdAt: hoursAgo(1) });
    const history = [
      row({ id: 'before', createdAt: hoursAgo(300), isValid: false, invalidatedReason: 'logout', invalidatedAt: hoursAgo(200) }),
      row({ id: 'revoked', createdAt: hoursAgo(100), isValid: false, invalidatedReason: 'user_revoked', invalidatedAt: hoursAgo(5) }),
    ];

    expect(measure(current, history).firstSeenAt).toEqual(hoursAgo(1));
  });

  it('chaque motif de sécurité remet la mesure à zéro, une fin ordinaire non', () => {
    const current = row({ id: 'c', createdAt: hoursAgo(1) });
    for (const reason of ['user_revoked', 'user_revoked_all', 'email_revoke_all', 'password_changed', 'admin_revoke', 'PASSWORD_RESET']) {
      const history = [row({ id: 'r', createdAt: hoursAgo(100), isValid: false, invalidatedReason: reason, invalidatedAt: hoursAgo(50) })];
      expect(measure(current, history).firstSeenAt).toEqual(hoursAgo(1));
    }
    for (const reason of ['logout', 'expired', 'session_limit_exceeded']) {
      const history = [row({ id: 'r', createdAt: hoursAgo(100), isValid: false, invalidatedReason: reason, invalidatedAt: hoursAgo(50) })];
      expect(measure(current, history).firstSeenAt).toEqual(hoursAgo(100));
    }
  });

  it('une session du même appareil ouverte APRÈS la révocation compte de nouveau', () => {
    const current = row({ id: 'c', createdAt: hoursAgo(1) });
    const history = [
      row({ id: 'revoked', createdAt: hoursAgo(300), isValid: false, invalidatedReason: 'admin_revoke', invalidatedAt: hoursAgo(200) }),
      row({ id: 'after', createdAt: hoursAgo(150), isValid: false, invalidatedReason: 'logout', invalidatedAt: hoursAgo(140) }),
    ];

    expect(measure(current, history).firstSeenAt).toEqual(hoursAgo(150));
  });

  it('un appareil sans empreinte lisible est traité comme neuf (fail-closed)', () => {
    const current = row({ id: 'c', createdAt: hoursAgo(2), userAgent: null });
    const history = [row({ id: 'old', createdAt: hoursAgo(500), userAgent: null })];

    expect(measure(current, history).firstSeenAt).toEqual(hoursAgo(2));
  });

  it('la session courante elle-même, présente dans l’historique, ne recule rien', () => {
    const current = row({ id: 'c', createdAt: hoursAgo(2) });
    expect(measure(current, [current]).firstSeenAt).toEqual(hoursAgo(2));
  });
});
