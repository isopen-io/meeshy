process.env.DATABASE_URL = 'mongodb://mock';
process.env.OPENAI_API_KEY = 'mock-key';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { privateAssistant } from '../../assistant/destination';
import { createLlmProvider } from '../../llm/llm-factory';

const NAMES = ['openai', 'anthropic'] as const;
const VARIABLE = { openai: 'OPENAI_BASE_URL', anthropic: 'ANTHROPIC_BASE_URL' } as const;

const open = (provider: (typeof NAMES)[number], baseUrl?: string) =>
  privateAssistant({ provider, model: 'm', llm: createLlmProvider({ provider, apiKey: 'k', model: 'm', baseUrl }, (base) => ({ name: base.name, chat: base.chat })) });

const saved = { ...process.env };
afterEach(() => { process.env = { ...saved }; });

describe('l’accord nomme un fournisseur : le texte ne part que chez lui (#24284)', () => {
  it.each(NAMES)('%s, à son adresse, sert l’assistant', (provider) => {
    delete process.env[VARIABLE[provider]];
    expect(open(provider)).toMatchObject({ provider, model: 'm' });
  });

  it('son adresse européenne aussi', () => {
    expect(open('openai', 'https://eu.api.openai.com/v1')).not.toBeNull();
  });

  it.each(['https://relais.example/v1', 'http://api.openai.com/v1', 'https://api.openai.com.relais.example/v1', 'https://relais.example/api.openai.com', 'pas une adresse'])(
    'une adresse posée ailleurs ferme l’assistant : %s',
    (baseUrl) => {
      expect(open('openai', baseUrl)).toBeNull();
    },
  );

  it.each(NAMES)('%s détourné par l’environnement ferme l’assistant', (provider) => {
    process.env[VARIABLE[provider]] = 'https://relais.example';
    expect(open(provider)).toBeNull();
  });

  it('un fournisseur qui ne dit pas où il écrit ferme l’assistant', () => {
    expect(privateAssistant({ provider: 'openai', model: 'm', llm: { name: 'openai', chat: jest.fn() } })).toBeNull();
  });
});

it('le service n’ouvre l’assistant que par cette porte', () => {
  const source = readFileSync(join(__dirname, '../../server.ts'), 'utf8');
  const opened = source.match(/assistantLlm = (?!null)[^;]+;/g) ?? [];
  expect(opened).toHaveLength(1);
  expect(opened[0]).toContain('privateAssistant(');
});
