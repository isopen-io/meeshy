import { describe, expect, test } from 'bun:test';

import { AGENT_REPLY_LENGTHS, AGENT_TONES } from '@meeshy/shared/types/agent-assistant-options';

import { loadAgentCatalog, translateAgent, type AgentCatalog } from './i18n-agent-catalog';
import { catalogPlaceholders } from './i18n-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from './inline-interface-language-bootstrap.js';
import type { InterfaceLanguage } from './interface-language';

/**
 * LE CATALOGUE DE L'AGENT MEESHY (#24284) — le français est la source des clés, chaque autre langue
 * en porte EXACTEMENT les mêmes, avec les mêmes paramètres. Le texte d'accord dit ce qui part et vers
 * qui : un paramètre perdu dans une langue y tairait le nom du sous-traitant.
 */
const loadAll = async (): Promise<ReadonlyArray<readonly [InterfaceLanguage, AgentCatalog]>> =>
  Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map(async (language) => [language, await loadAgentCatalog(language)] as const));

const sorted = (values: Iterable<string>): readonly string[] => [...values].sort();

describe('le catalogue de l’agent Meeshy', () => {
  test('chaque langue porte les clés du français, et rien d’autre', async () => {
    const french = sorted(Object.keys(await loadAgentCatalog('fr')));
    for (const [language, catalog] of await loadAll()) {
      expect({ language, keys: sorted(Object.keys(catalog)) }).toEqual({ language, keys: french });
    }
  });

  test('chaque valeur est un texte, avec les paramètres du français, et traduite', async () => {
    const french = await loadAgentCatalog('fr');
    for (const [language, catalog] of await loadAll()) {
      for (const [key, value] of Object.entries(catalog)) {
        const k = key as keyof AgentCatalog;
        expect({ language, key, empty: value.trim() === '' || value === key }).toEqual({ language, key, empty: false });
        expect({ language, key, params: sorted(catalogPlaceholders(value)) }).toEqual({ language, key, params: sorted(catalogPlaceholders(french[k])) });
      }
      if (language === 'fr') continue;
      for (const key of ['agent.data.sent', 'agent.data.only', 'agent.consent.accept', 'agent.forget.message', 'agent.error.notTurnedOff'] as const) {
        expect({ language, key, copied: catalog[key] === french[key] }).toEqual({ language, key, copied: false });
      }
    }
  });

  test('chaque ton et chaque longueur que la passerelle accepte a son nom', async () => {
    await loadAgentCatalog('fr');
    for (const tone of AGENT_TONES) expect(translateAgent('fr', `agent.tone.${tone}`)).not.toBe('');
    for (const length of AGENT_REPLY_LENGTHS) expect(translateAgent('fr', `agent.length.${length}`)).not.toBe('');
  });

  test('interpole le sous-traitant, le quota et le sujet', async () => {
    await loadAgentCatalog('fr');
    expect(translateAgent('fr', 'agent.data.sent', { provider: 'Anthropic' })).toContain('sont envoyés à Anthropic,');
    expect(translateAgent('fr', 'agent.quota', { remaining: '3', limit: '30' })).toBe('Questions restantes aujourd’hui : 3 sur 30');
    expect(translateAgent('fr', 'agent.topic.remove', { topic: '$& {limit}' })).toBe('Retirer $& {limit}');
  });
});
