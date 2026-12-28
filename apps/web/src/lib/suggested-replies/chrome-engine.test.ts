import { describe, expect, test } from 'bun:test';

import type { SuggestedReplyContext } from '@meeshy/shared/types/suggested-replies';
import { SUGGESTED_REPLIES_JSON_SCHEMA, suggestedRepliesInstructions } from '@meeshy/shared/utils/suggested-replies/index';

import { CHROME_SUGGESTED_REPLY_LANGUAGES, chromeSuggestedReplyEngine, type LanguageModelApi } from './chrome-engine';
import { unavailableSuggestedReplyEngine } from './engine';

const context: SuggestedReplyContext = {
  entries: [{ speaker: 'A', text: 'Tu viens ce soir ?', language: 'fr' }],
  styleExamples: [],
  protectedIds: [],
  expiresAt: null,
};

const REPLY = JSON.stringify({
  replies: [
    { stance: 'positive', text: 'Oui, j’arrive' },
    { stance: 'neutral', text: 'Je te redis' },
    { stance: 'negative', text: 'Pas ce soir' },
  ],
});

type Calls = {
  readonly availability: unknown[];
  readonly create: unknown[];
  readonly prompt: { readonly input: string; readonly options: unknown }[];
  destroyed: number;
};

const fakeModel = (over: {
  readonly availability?: string;
  readonly prompt?: (input: string) => Promise<string>;
} = {}): { readonly api: LanguageModelApi; readonly calls: Calls } => {
  const calls: Calls = { availability: [], create: [], prompt: [], destroyed: 0 };
  const api: LanguageModelApi = {
    availability: async (options) => {
      calls.availability.push(options);
      return (over.availability ?? 'available') as Awaited<ReturnType<LanguageModelApi['availability']>>;
    },
    create: async (options) => {
      calls.create.push(options);
      return {
        prompt: async (input, options) => {
          calls.prompt.push({ input, options });
          return over.prompt === undefined ? REPLY : over.prompt(input);
        },
        destroy: () => {
          calls.destroyed += 1;
        },
      };
    },
  };
  return { api, calls };
};

const engineWith = (api: LanguageModelApi | null, brands: readonly string[] = ['Chromium', 'Google Chrome', 'Not=A?Brand']) =>
  chromeSuggestedReplyEngine({ api: () => api, brands: () => brands });

const signal = (): AbortSignal => new AbortController().signal;

describe('le moteur Chrome — un modèle déjà sur l’appareil, ou rien', () => {
  test('« downloadable » : rien ne se télécharge depuis le composer, aucune session n’est créée', async () => {
    const { api, calls } = fakeModel({ availability: 'downloadable' });
    expect(await engineWith(api).generate(context, 'fr', signal())).toEqual([]);
    expect(calls.create).toEqual([]);
  });

  test('« downloading » et « unavailable » rendent aussi rien, sans session', async () => {
    for (const availability of ['downloading', 'unavailable']) {
      const { api, calls } = fakeModel({ availability });
      expect(await engineWith(api).generate(context, 'fr', signal())).toEqual([]);
      expect(calls.create).toEqual([]);
    }
  });

  test('« available » : la sortie demandée est la langue de réponse, et le prompt porte le schéma de sortie et l’annulation', async () => {
    const { api, calls } = fakeModel();
    const controller = new AbortController();
    const candidates = await engineWith(api).generate(context, 'fr', controller.signal);

    expect(candidates).toEqual([
      { stance: 'positive', text: 'Oui, j’arrive' },
      { stance: 'neutral', text: 'Je te redis' },
      { stance: 'negative', text: 'Pas ce soir' },
    ]);
    expect(calls.availability).toEqual([
      { expectedInputs: [{ type: 'text', languages: ['en', 'fr'] }], expectedOutputs: [{ type: 'text', languages: ['fr'] }] },
    ]);
    expect(calls.create[0]).toMatchObject({
      initialPrompts: [{ role: 'system', content: suggestedRepliesInstructions('fr') }],
      expectedOutputs: [{ type: 'text', languages: ['fr'] }],
    });
    expect(calls.prompt[0]?.input).toContain('A: Tu viens ce soir ?');
    expect(calls.prompt[0]?.options).toEqual({ responseConstraint: SUGGESTED_REPLIES_JSON_SCHEMA, signal: controller.signal });
    expect(calls.destroyed).toBe(1);
  });

  test('la session est détruite même quand le prompt échoue, et l’échec ne remonte pas', async () => {
    const { api, calls } = fakeModel({ prompt: async () => Promise.reject(new Error('quota')) });
    expect(await engineWith(api).generate(context, 'fr', signal())).toEqual([]);
    expect(calls.destroyed).toBe(1);
  });

  test('une langue hors de la liste du moteur rend rien, sans même interroger le modèle', async () => {
    expect(CHROME_SUGGESTED_REPLY_LANGUAGES).not.toContain('it');
    const { api, calls } = fakeModel();
    expect(await engineWith(api).generate(context, 'it', signal())).toEqual([]);
    expect(calls.availability).toEqual([]);
  });

  test('hors de Google Chrome (une autre marque pourrait router vers un nuage), rien ne part', async () => {
    const { api, calls } = fakeModel();
    expect(await engineWith(api, ['Microsoft Edge', 'Chromium']).generate(context, 'fr', signal())).toEqual([]);
    expect(await engineWith(api, []).generate(context, 'fr', signal())).toEqual([]);
    expect(calls.availability).toEqual([]);
  });

  test('sans API, rien', async () => {
    expect(await engineWith(null).generate(context, 'fr', signal())).toEqual([]);
  });

  test('une lecture du navigateur qui lève ne rejette pas, et ne bloque pas la file', async () => {
    const { api } = fakeModel();
    let throws = true;
    const engine = chromeSuggestedReplyEngine({
      api: () => api,
      brands: () => {
        if (throws) throw new Error('userAgentData illisible');
        return ['Google Chrome'];
      },
    });
    expect(await engine.generate(context, 'fr', signal())).toEqual([]);
    throws = false;
    expect((await engine.generate(context, 'fr', signal())).length).toBeGreaterThan(0);
  });

  test('une génération annulée avant de partir ne crée aucune session', async () => {
    const { api, calls } = fakeModel();
    const controller = new AbortController();
    controller.abort();
    expect(await engineWith(api).generate(context, 'fr', controller.signal)).toEqual([]);
    expect(calls.create).toEqual([]);
  });

  test('une seule inférence à la fois : la seconde attend que la première ait rendu', async () => {
    let release: (value: string) => void = () => {};
    const first = new Promise<string>((resolve) => {
      release = resolve;
    });
    const prompts: string[] = [];
    const { api, calls } = fakeModel({
      prompt: (input) => {
        prompts.push(input);
        return prompts.length === 1 ? first : Promise.resolve(REPLY);
      },
    });
    const engine = engineWith(api);
    const one = engine.generate(context, 'fr', signal());
    const two = engine.generate(context, 'fr', signal());
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(calls.prompt.length).toBe(1);
    release(REPLY);
    await one;
    await two;
    expect(calls.prompt.length).toBe(2);
    expect(calls.destroyed).toBe(2);
  });
});

describe('le moteur indisponible', () => {
  test('ne propose rien, et la loi complète par le plancher', async () => {
    expect(await unavailableSuggestedReplyEngine.generate(context, 'fr', signal())).toEqual([]);
  });
});
