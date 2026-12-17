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
  outcomeUnderProof,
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

describe('l’issue d’un rafraîchissement, relue à la preuve d’appareil (#24001)', () => {
  const rotatedAt = new Date('2026-12-15T10:00:00.000Z');
  const row = (stamp: string | null, confirmedAt: Date | null = null) => ({
    tokenGeneration: 7,
    tokenGenerationConfirmedAt: confirmedAt,
    tokenGenerationRotatedAt: rotatedAt,
    tokenGenerationRotatedBy: stamp,
  });
  const reissued = (stamp: string | null) => ({ kind: 'reissued' as const, generation: 7, cause: 'previous' as const, row: row(stamp) });
  const replayed = (stamp: string | null, presented = 6, confirmedAt: Date | null = null) => ({
    kind: 'replayed' as const, presented, current: 7, row: row(stamp, confirmedAt),
  });

  it('rotation prouvée : la réémission de grâce ne va qu’à un porteur qui prouve', () => {
    expect(outcomeUnderProof(reissued(`holder:${NET_A}`), bare(NET_A, false), 6)).toEqual(replayed(`holder:${NET_A}`));
    expect(outcomeUnderProof(reissued(`holder:${NET_A}`), bare(NET_A, true), 6).kind).toBe('replayed');
    expect(outcomeUnderProof(reissued(`holder:${NET_A}`), holder(NET_B), 6).kind).toBe('reissued');
  });

  it('rotation prouvée, jeton sans claim dans la grâce, sans preuve : dépassé, et dit sans claim', () => {
    expect(outcomeUnderProof({ ...reissued(`holder:${NET_A}`), generation: 1 }, bare(NET_A, false), null)).toMatchObject({ kind: 'superseded', current: 1 });
  });

  it('rotation non prouvée ou d’avant l’empreinte : la réémission de grâce ne change pas', () => {
    expect(outcomeUnderProof(reissued(`net:${NET_A}`), bare(NET_A, true), 6).kind).toBe('reissued');
    expect(outcomeUnderProof(reissued(NET_A), bare(NET_A, false), 6).kind).toBe('reissued');
    expect(outcomeUnderProof(reissued(null), bare(NET_A, false), 6).kind).toBe('reissued');
  });

  it('une réémission d’un jeton sans claim émis après la rotation n’est pas touchée', () => {
    const unversioned = { ...reissued(`holder:${NET_A}`), cause: 'unversioned' as const };
    expect(outcomeUnderProof(unversioned, bare(NET_A, false), null)).toBe(unversioned);
  });

  it('génération jamais utilisée : le porteur qui prouve reçoit la courante, hors de toute grâce', () => {
    expect(outcomeUnderProof(replayed(`holder:${NET_A}`), holder(NET_B), 6)).toEqual(reissued(`holder:${NET_A}`));
    expect(outcomeUnderProof(replayed(NET_A), holder(NET_B), 6).kind).toBe('reissued');
  });

  it('… mais ni sans preuve, ni une fois utilisée, ni pour une génération plus ancienne, ni quand l’origine diffère', () => {
    expect(outcomeUnderProof(replayed(`holder:${NET_A}`), bare(NET_A, true), 6).kind).toBe('replayed');
    expect(outcomeUnderProof(replayed(`holder:${NET_A}`, 6, rotatedAt), holder(), 6).kind).toBe('replayed');
    expect(outcomeUnderProof(replayed(`holder:${NET_A}`, 5), holder(), 5).kind).toBe('replayed');
    expect(outcomeUnderProof(replayed(`net:${NET_A}`), holder(), 6).kind).toBe('replayed');
  });

  it('une ligne sans date de rotation reste une rotation expirée, même pour un porteur qui prouve', () => {
    const undated = { kind: 'replayed' as const, presented: 6, current: 7, row: { ...row(`holder:${NET_A}`), tokenGenerationRotatedAt: null } };
    expect(outcomeUnderProof(undated, holder(), 6).kind).toBe('replayed');
  });

  it('un jeton sans claim d’avant la première rotation, jamais utilisée : réémis au porteur qui prouve', () => {
    const superseded = { kind: 'superseded' as const, current: 1, row: { ...row(`holder:${NET_A}`), tokenGeneration: 1 } };
    expect(outcomeUnderProof(superseded, holder(), null)).toMatchObject({ kind: 'reissued', generation: 1, cause: 'previous' });
    expect(outcomeUnderProof({ ...superseded, current: 4 }, holder(), null).kind).toBe('superseded');
    expect(outcomeUnderProof(superseded, bare(NET_A, false), null).kind).toBe('superseded');
  });

  it('les autres issues passent inchangées', () => {
    const rotated = { kind: 'rotated' as const, generation: 8 };
    expect(outcomeUnderProof(rotated, holder(), 7)).toBe(rotated);
  });
});
