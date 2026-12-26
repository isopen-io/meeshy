import { describe, expect, it } from 'vitest';
import { agentConsentVersion, isAgentConsentCurrent } from '../utils/agent-consent';

const AT = new Date('2026-12-26T12:00:00.000Z');
const NOW = { policyVersion: '2026-08-30', provider: 'anthropic' };

describe("L'accord donné à l'agent (#24284)", () => {
  it('nomme la politique et le fournisseur que la personne a lus', () => {
    expect(agentConsentVersion(NOW)).toBe('2026-08-30:anthropic');
    expect(agentConsentVersion({ ...NOW, provider: null })).toBe('2026-08-30');
  });

  it('vaut pour cette politique et ce fournisseur', () => {
    expect(isAgentConsentCurrent({ consentedAt: AT, version: '2026-08-30:anthropic' }, NOW)).toBe(true);
    expect(isAgentConsentCurrent({ consentedAt: AT.toISOString(), version: '2026-08-30:anthropic' }, NOW)).toBe(true);
  });

  it.each([
    ['un autre fournisseur', '2026-08-30:openai'],
    ['une autre politique', '2026-01-01:anthropic'],
    ['une politique sans fournisseur', '2026-08-30'],
    ['un préfixe qui ressemble', '2026-08-30:anthropic-eu'],
    ['aucune version', null],
  ])('ne vaut pas pour %s', (_why, version) => {
    expect(isAgentConsentCurrent({ consentedAt: AT, version }, NOW)).toBe(false);
  });

  it('sans date, il n’y a pas d’accord', () => {
    expect(isAgentConsentCurrent({ consentedAt: null, version: '2026-08-30:anthropic' }, NOW)).toBe(false);
    expect(isAgentConsentCurrent({ consentedAt: undefined, version: undefined }, NOW)).toBe(false);
  });

  it('fournisseur inconnu pendant une panne : la politique seule décide, l’écran ne dit pas « coupé »', () => {
    const down = { ...NOW, provider: null };
    expect(isAgentConsentCurrent({ consentedAt: AT, version: '2026-08-30:anthropic' }, down)).toBe(true);
    expect(isAgentConsentCurrent({ consentedAt: AT, version: '2026-01-01:anthropic' }, down)).toBe(false);
    expect(isAgentConsentCurrent({ consentedAt: AT, version: '2026-08-3' }, down)).toBe(false);
  });
});
