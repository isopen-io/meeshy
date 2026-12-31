/**
 * #14402 — la preuve d'un consentement de cercle porte la version du texte
 * affiché et, par partage, la date d'accord (`*GrantedAt`), comme la date de
 * retrait (`*WithdrawnAt`) : un seul site partagé pour les deux cartes et le
 * défaut de version, sur le modèle de `CONSENT_POLICY_VERSION_DEFAULT`.
 *
 * Les modules sont lus à l'exécution (`unknown` validé à la frontière) pour
 * que l'absence de l'export fasse échouer l'assertion, pas l'import.
 */
import { describe, expect, it } from 'vitest';
import { RELATION_RITUAL_SHARES, RELATION_RITUAL_SHARE_WITHDRAWN_AT } from '../types/relation-person-settings';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const EXPECTED_GRANTED_AT: Record<string, string> = {
  listeningTitleShared: 'listeningTitleGrantedAt',
  locationShared: 'locationGrantedAt',
  locationHistoryShared: 'locationHistoryGrantedAt',
  proximityShared: 'proximityGrantedAt',
};

describe('#14402 — la version par défaut du texte de consentement', () => {
  it('est une date ISO, comme CONSENT_POLICY_VERSION_DEFAULT', async () => {
    const consents = (await import('../types/consents')) as unknown as Record<string, unknown>;
    const version = consents.RELATION_CONSENT_TEXT_VERSION_DEFAULT;

    expect(typeof version).toBe('string');
    expect(version as string).toMatch(ISO_DATE);
    expect(Number.isNaN(Date.parse(version as string))).toBe(false);
  });
});

describe('#14402 — la carte des dates d’accord des quatre partages', () => {
  it('couvre exactement les quatre partages du rituel, ni plus ni moins', async () => {
    const settings = (await import('../types/relation-person-settings')) as unknown as Record<string, unknown>;
    const grantedAt = settings.RELATION_RITUAL_SHARE_GRANTED_AT as Record<string, unknown> | undefined;

    expect(grantedAt).toBeTypeOf('object');
    expect(grantedAt).not.toBeNull();
    expect(Object.keys(grantedAt ?? {}).sort()).toEqual([...RELATION_RITUAL_SHARES].sort());
  });

  it('nomme chaque colonne *GrantedAt, distincte de sa colonne *WithdrawnAt', async () => {
    const settings = (await import('../types/relation-person-settings')) as unknown as Record<string, unknown>;
    const grantedAt = settings.RELATION_RITUAL_SHARE_GRANTED_AT as Record<string, unknown> | undefined;

    for (const share of RELATION_RITUAL_SHARES) {
      expect(grantedAt?.[share]).toBe(EXPECTED_GRANTED_AT[share]);
      expect(grantedAt?.[share]).not.toBe(RELATION_RITUAL_SHARE_WITHDRAWN_AT[share]);
      expect(String(grantedAt?.[share])).toMatch(/GrantedAt$/);
    }
    expect(new Set(Object.values(grantedAt ?? {}))).toHaveLength(RELATION_RITUAL_SHARES.length);
  });
});
