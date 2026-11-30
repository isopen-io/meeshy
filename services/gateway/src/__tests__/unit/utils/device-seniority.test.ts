/**
 * #21181 — l'ancienneté d'un appareil est celle de sa session serveur, plafonnée
 * par la dernière révocation de sécurité valable pour tout le compte. Rien de ce
 * que le client déclare ne l'élargit (la concordance d'agent, de modèle et de
 * pays de la première version laissait un voleur hériter de l'ancienneté de
 * l'iPhone de sa victime — témoin vu rouge sur cette version).
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { DEVICE_SENIORITY_DELAYS_MS } from '@meeshy/shared/types/device-seniority';
import { deviceSeniority } from '../../../utils/device-seniority';

const HOUR = 60 * 60 * 1000;
const NOW = new Date('2026-11-30T12:00:00.000Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * HOUR);

describe('deviceSeniority', () => {
  it('part du createdAt de la session, et les délais en découlent (+48 h, +72 h)', () => {
    const result = deviceSeniority({ sessionCreatedAt: hoursAgo(10), accountRevocations: [] });

    expect(result.startedAt).toEqual(hoursAgo(10));
    expect(result.canChangePasswordAt.getTime()).toBe(hoursAgo(10).getTime() + DEVICE_SENIORITY_DELAYS_MS.changePassword);
    expect(result.canRevokeOthersAt.getTime()).toBe(hoursAgo(10).getTime() + DEVICE_SENIORITY_DELAYS_MS.revokeOthers);
    expect(DEVICE_SENIORITY_DELAYS_MS).toEqual({ changePassword: 48 * HOUR, revokeOthers: 72 * HOUR });
  });

  it('une révocation valable pour tout le compte, postérieure à la session, remet le compteur à zéro', () => {
    const result = deviceSeniority({ sessionCreatedAt: hoursAgo(400), accountRevocations: [hoursAgo(300), hoursAgo(5)] });
    expect(result.startedAt).toEqual(hoursAgo(5));
  });

  it('une révocation antérieure à la session ne recule rien', () => {
    const result = deviceSeniority({ sessionCreatedAt: hoursAgo(10), accountRevocations: [hoursAgo(300)] });
    expect(result.startedAt).toEqual(hoursAgo(10));
  });
});
