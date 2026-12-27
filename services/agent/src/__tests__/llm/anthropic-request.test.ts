const messagesCreate = jest.fn();

jest.mock('@anthropic-ai/sdk', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({ messages: { create: messagesCreate } })),
}));

import { createAnthropicProvider } from '../../llm/providers/anthropic-provider';
import { LlmRefusalError } from '../../llm/types';

const provider = (model = 'claude-haiku-5-5') => createAnthropicProvider({ provider: 'anthropic', apiKey: 'k', model, temperature: 0.4 });
const question = { messages: [{ role: 'user' as const, content: 'x' }], temperature: 0.9, maxTokens: 300 };
const usage = { input_tokens: 1, output_tokens: 1 };

const answered = (overrides: Record<string, unknown> = {}) => ({
  model: 'claude-haiku-5-5',
  usage,
  stop_reason: 'end_turn',
  content: [
    { type: 'thinking', thinking: '', signature: 's' },
    { type: 'text', text: 'Bonjour ' },
    { type: 'text', text: 'Awa.' },
  ],
  ...overrides,
});

describe('la requête que les modèles Claude actuels acceptent', () => {
  beforeEach(() => messagesCreate.mockReset().mockResolvedValue(answered()));

  it('n’envoie aucun paramètre d’échantillonnage : ils sont refusés en 400', async () => {
    await provider().chat(question);
    const request = messagesCreate.mock.calls[0]?.[0];
    expect(Object.keys(request)).not.toEqual(expect.arrayContaining(['temperature']));
    expect(request).not.toHaveProperty('top_p');
  });

  it('laisse au raisonnement une place à part de la réponse, à l’effort le plus bas', async () => {
    await provider().chat(question);
    const request = messagesCreate.mock.calls[0]?.[0];
    expect(request.max_tokens).toBeGreaterThanOrEqual(300 + 2048);
    expect(request.output_config).toEqual({ effort: 'low' });
  });

  it('n’envoie pas d’effort à un modèle qui ne le connaît pas', async () => {
    await provider('claude-haiku-4-5').chat(question);
    expect(messagesCreate.mock.calls[0]?.[0]).not.toHaveProperty('output_config');
  });

  it('lit la réponse par type de bloc, jamais par position', async () => {
    await expect(provider().chat(question)).resolves.toMatchObject({ content: 'Bonjour Awa.' });
  });

  it('un refus du modèle est une erreur nommée, jamais un message', async () => {
    messagesCreate.mockResolvedValue(answered({ stop_reason: 'refusal', content: [] }));
    await expect(provider().chat(question)).rejects.toBeInstanceOf(LlmRefusalError);
  });

  it('une réponse sans texte n’est pas une réponse', async () => {
    messagesCreate.mockResolvedValue(answered({ stop_reason: 'max_tokens', content: [{ type: 'thinking', thinking: '', signature: 's' }] }));
    await expect(provider().chat(question)).rejects.toThrow(/no text/);
  });
});
