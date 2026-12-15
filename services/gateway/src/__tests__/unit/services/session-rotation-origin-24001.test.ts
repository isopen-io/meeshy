/**
 * #24001 — l'origine d'une rotation et le butoir daté des jetons sans claim.
 * Fonctions pures : aucune base, aucune requête.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import {
  UNVERSIONED_TOKEN_WINDOW_CLOSES_AT,
  originVerdict,
  rotationOriginStamp,
  staleTokenResponse,
} from '../../../services/auth/session-rotation-origin';

const NET_A = 'a'.repeat(64);
const NET_B = 'b'.repeat(64);
const holder = (net: string | null = NET_A) => ({ holder: true, net, web: false });
const bare = (net: string | null, web: boolean) => ({ holder: false, net, web });

describe('l’empreinte posée par une rotation (#24001)', () => {
  it('dit si son auteur tenait le jeton de session, puis son réseau haché', () => {
    expect(rotationOriginStamp(holder())).toBe(`holder:${NET_A}`);
    expect(rotationOriginStamp(bare(NET_A, true))).toBe(`net:${NET_A}`);
    expect(rotationOriginStamp(bare(null, true))).toBe('net:');
  });
});

describe('le verdict d’origine (#24001)', () => {
  it('deux porteurs du jeton de session sont le même appareil, quel que soit le réseau', () => {
    expect(originVerdict(`holder:${NET_A}`, holder(NET_B))).toBe('same');
  });

  it('rotation sans preuve, présentation avec preuve : on SAIT que l’origine diffère', () => {
    expect(originVerdict(`net:${NET_A}`, holder(NET_A))).toBe('different');
  });

  it('rotation avec preuve, présentation sans : inconnu — la session est chez son titulaire', () => {
    expect(originVerdict(`holder:${NET_A}`, bare(NET_B, true))).toBe('unknown');
    expect(originVerdict(`holder:${NET_A}`, bare(NET_A, false))).toBe('unknown');
  });

  it('aucune preuve des deux côtés : le réseau ne tranche que pour le web', () => {
    expect(originVerdict(`net:${NET_A}`, bare(NET_A, true))).toBe('same');
    expect(originVerdict(`net:${NET_A}`, bare(NET_B, true))).toBe('different');
    expect(originVerdict(`net:${NET_A}`, bare(NET_B, false))).toBe('unknown');
    expect(originVerdict(`net:${NET_A}`, bare(NET_A, false))).toBe('unknown');
  });

  it('une empreinte nue de la version précédente se compare comme un réseau, et ne contredit jamais une preuve', () => {
    expect(originVerdict(NET_A, bare(NET_A, true))).toBe('same');
    expect(originVerdict(NET_A, bare(NET_B, true))).toBe('different');
    expect(originVerdict(NET_A, holder(NET_B))).toBe('unknown');
  });

  it('une empreinte absente, vide ou un réseau inconnu ne prouvent rien', () => {
    expect(originVerdict(null, holder())).toBe('unknown');
    expect(originVerdict(undefined, bare(NET_A, true))).toBe('unknown');
    expect(originVerdict('net:', bare(NET_A, true))).toBe('unknown');
    expect(originVerdict(`net:${NET_A}`, bare(null, true))).toBe('unknown');
  });
});

describe('la réponse à un jeton périmé (#24001)', () => {
  const before = new Date(UNVERSIONED_TOKEN_WINDOW_CLOSES_AT.getTime() - 1);
  const after = new Date(UNVERSIONED_TOKEN_WINDOW_CLOSES_AT.getTime());

  it('un jeton à claim ne se révoque que sur une origine DIFFÉRENTE', () => {
    expect(staleTokenResponse({ verdict: 'different', unversioned: false, now: before })).toBe('revoke');
    expect(staleTokenResponse({ verdict: 'same', unversioned: false, now: before })).toBe('soft');
    expect(staleTokenResponse({ verdict: 'unknown', unversioned: false, now: after })).toBe('soft');
  });

  it('un jeton SANS claim ne révoque jamais avant le butoir, et se juge comme un autre après', () => {
    expect(staleTokenResponse({ verdict: 'different', unversioned: true, now: before })).toBe('soft');
    expect(staleTokenResponse({ verdict: 'different', unversioned: true, now: after })).toBe('revoke');
    expect(staleTokenResponse({ verdict: 'unknown', unversioned: true, now: after })).toBe('soft');
  });

  it('le butoir est daté du 15 février 2027', () => {
    expect(UNVERSIONED_TOKEN_WINDOW_CLOSES_AT.toISOString()).toBe('2027-02-15T00:00:00.000Z');
  });
});
