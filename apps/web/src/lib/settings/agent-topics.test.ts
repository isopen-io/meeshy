import { describe, expect, test } from 'bun:test';

import { AGENT_TOPIC_MAX_LENGTH, AGENT_TOPICS_MAX } from '@meeshy/shared/types/agent-assistant-options';
import { AgentSettingsPatchSchema } from '@meeshy/shared/types/agent-assistant';

import { cleanedAgentTopic, withAgentTopic } from './agent-topics';

/**
 * UN SUJET SE JUGE AVANT DE PARTIR (#24284) — même règle que la passerelle (`topicSchema`) et qu'iOS
 * (`AgentTopicRule`) : un sujet qu'elle refuserait ne part pas, et l'écran dit pourquoi.
 */
const LONGEST = 'a'.repeat(AGENT_TOPIC_MAX_LENGTH);
const acceptedByTheGateway = (topic: string) => AgentSettingsPatchSchema.safeParse({ interests: [topic] }).success;

describe('un sujet de l’agent', () => {
  test('les espaces autour tombent ; le texte reste', () => {
    expect(cleanedAgentTopic('  cuisine du Cameroun ')).toBe('cuisine du Cameroun');
  });

  for (const [flaw, raw] of [
    ['vide', ''],
    ['fait d’espaces', '   '],
    ['trop long', `${LONGEST}a`],
    ['un saut de ligne', 'foot\nball'],
    ['un caractère de contrôle', 'foot\u0007'],
    ['un séparateur de paragraphe', 'foot\u2029ball'],
  ] as const) {
    test(`${flaw} : refusé`, () => {
      expect(cleanedAgentTopic(raw)).toBeNull();
    });
  }

  test('ce que l’écran accepte, la passerelle l’accepte ; ce qu’il refuse, elle le refuse', () => {
    for (const raw of ['cuisine', LONGEST, '⚽️ football', 'été']) {
      expect({ raw, screen: cleanedAgentTopic(raw) !== null, gateway: acceptedByTheGateway(raw) }).toEqual({ raw, screen: true, gateway: true });
    }
    for (const raw of ['', `${LONGEST}a`, 'foot\nball', 'foot\u2028ball']) {
      expect({ raw, screen: cleanedAgentTopic(raw) !== null, gateway: acceptedByTheGateway(raw) }).toEqual({ raw, screen: false, gateway: false });
    }
  });
});

describe('ajouter un sujet', () => {
  test('à la fin de la liste, sans la modifier', () => {
    const topics = ['cuisine'] as const;
    expect(withAgentTopic(topics, ' football ')).toEqual(['cuisine', 'football']);
    expect(topics).toEqual(['cuisine']);
  });

  test('un doublon, quelle que soit la casse, est refusé', () => {
    expect(withAgentTopic(['Cuisine'], 'cuisine')).toBeNull();
  });

  test('une liste pleine n’en prend plus', () => {
    const full = Array.from({ length: AGENT_TOPICS_MAX }, (_, index) => `sujet ${index}`);
    expect(withAgentTopic(full.slice(1), 'un de plus')).toHaveLength(AGENT_TOPICS_MAX);
    expect(withAgentTopic(full, 'un de plus')).toBeNull();
  });
});
