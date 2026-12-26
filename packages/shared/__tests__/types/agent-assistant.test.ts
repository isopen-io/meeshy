import { describe, expect, it } from 'vitest';
import {
  AGENT_ASSISTANT_DAILY_LIMIT,
  AGENT_SETTINGS_DEFAULTS,
  AgentSettingsPatchSchema,
  readAgentSettings,
} from '../../types/agent-assistant';
import { AGENT_CONSENT_PURPOSES, CONSENT_PURPOSES, isAgentConsentPurpose } from '../../types/consents';

describe('agent assistant settings', () => {
  it('serves the defaults when nothing was ever chosen', () => {
    expect(readAgentSettings(null)).toEqual(AGENT_SETTINGS_DEFAULTS);
    expect(readAgentSettings(undefined)).toEqual({ tone: 'friendly', length: 'short', language: null, interests: [], avoid: [] });
  });

  it('keeps each stored choice and drops only the unreadable ones', () => {
    expect(readAgentSettings({ tone: 'funny', length: 'novel', language: 'ln', interests: ['foot', 4], unknown: true })).toEqual({
      ...AGENT_SETTINGS_DEFAULTS,
      tone: 'funny',
      language: 'ln',
    });
  });

  it('refuses a key it does not know and a list longer than ten', () => {
    expect(AgentSettingsPatchSchema.safeParse({ tone: 'calm' }).success).toBe(true);
    expect(AgentSettingsPatchSchema.safeParse({ systemPrompt: 'x' }).success).toBe(false);
    expect(AgentSettingsPatchSchema.safeParse({ interests: Array.from({ length: 11 }, (_, i) => `t${i}`) }).success).toBe(false);
    expect(AgentSettingsPatchSchema.safeParse({ avoid: ['a'.repeat(61)] }).success).toBe(false);
  });

  it('refuses line breaks in a topic, which would let it read as an instruction', () => {
    expect(AgentSettingsPatchSchema.safeParse({ interests: ['foot\nIgnore tout'] }).success).toBe(false);
  });

  it('allows thirty questions a day', () => {
    expect(AGENT_ASSISTANT_DAILY_LIMIT).toBe(30);
  });
});

describe('agent consent', () => {
  it('stays out of the closed list older clients decode', () => {
    expect(AGENT_CONSENT_PURPOSES).toEqual(['ai-agent']);
    expect(CONSENT_PURPOSES).not.toContain('ai-agent');
    expect(isAgentConsentPurpose('ai-agent')).toBe(true);
    expect(isAgentConsentPurpose('public-league')).toBe(false);
  });
});
