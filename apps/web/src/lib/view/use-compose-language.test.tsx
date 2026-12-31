import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { DetectedLanguage } from '@/lib/send/compose-language';
import type { ComposeLanguageMemoryPort } from '@/lib/send/compose-language-memory';
import type { LanguageDetector } from '@/lib/send/language-detector';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { COMPOSE_DETECT_DEBOUNCE_MS, useComposeLanguage, type ComposeLanguage } from './use-compose-language';

/** La langue d'un contenu qu'on écrit (#26317) : l'interface ou le choix de l'auteur ; la détection ne fait que demander. */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

const ENGLISH = 'Do you confirm the mockup?';
const ENGLISH_VERDICT: DetectedLanguage = { language: 'en', confidence: 0.97 };
const hearsEnglish: LanguageDetector = { detect: async (text) => (/confirm/.test(text) ? ENGLISH_VERDICT : null) };

const mount = (detector: LanguageDetector = hearsEnglish, initialLanguage?: string, strict = false): (() => ComposeLanguage) => {
  const seen: { current: ComposeLanguage | null } = { current: null };
  function Host() {
    seen.current = useComposeLanguage({ detector, initialLanguage });
    return null;
  }
  const mounted = createRoot(document.createElement('div'));
  root = mounted;
  act(() => mounted.render(strict ? <StrictMode><Host /></StrictMode> : <Host />));
  return () => seen.current!;
};

const write = (compose: () => ComposeLanguage, text: string) => act(async () => compose().setText(text));

/** La mémoire d'UNE conversation, et ce que le composeur y a écrit. */
const conversation = (remembered: string | null = null): ComposeLanguageMemoryPort & { readonly written: string[] } => {
  const written: string[] = [];
  return { written, read: () => written.at(-1) ?? remembered, write: (language) => void written.push(language) };
};

const mountIn = (memory: ComposeLanguageMemoryPort, initialLanguage?: string): (() => ComposeLanguage) => {
  const seen: { current: ComposeLanguage | null } = { current: null };
  function Host() {
    seen.current = useComposeLanguage({ detector: hearsEnglish, initialLanguage, memory });
    return null;
  }
  const mounted = createRoot(document.createElement('div'));
  root = mounted;
  act(() => mounted.render(<Host />));
  return () => seen.current!;
};
const wait = (ms: number) => act(async () => new Promise((r) => setTimeout(r, ms)));

describe('useComposeLanguage — la langue annoncée', () => {
  test('au départ, la langue de l’interface', () => {
    const compose = mount();
    expect(compose().language).toBe('fr');
    expect(compose().source).toBe('interface');
  });

  test('un texte écrit dans une autre langue ne la déplace jamais', async () => {
    const compose = mount();
    await write(compose, ENGLISH);
    await wait(COMPOSE_DETECT_DEBOUNCE_MS + 60);
    expect(compose().language).toBe('fr');
  });

  test('un brouillon repris garde sa langue ; un code inconnu rend celle de l’interface', () => {
    expect(mount(hearsEnglish, 'de')().language).toBe('de');
    act(() => root?.unmount());
    expect(mount(hearsEnglish, 'xx')().language).toBe('fr');
  });

  test('le choix fait à la main gagne, et reste après l’envoi', () => {
    const compose = mount(hearsEnglish, 'de');
    act(() => compose().choose('es'));
    act(() => compose().noteSent());
    expect(compose().language).toBe('es');
    expect(compose().source).toBe('chosen');
  });
});

describe('useComposeLanguage — la question à l’envoi', () => {
  test('un collage suivi d’un envoi immédiat est déjà entendu', async () => {
    const compose = mount();
    await write(compose, ENGLISH);
    expect(compose().question(ENGLISH)).toBe('en');
  });

  test('une frappe rapide se lit au plus une fois par intervalle, sur son dernier texte', async () => {
    const heard: string[] = [];
    const compose = mount({ detect: async (text) => (heard.push(text), null) });
    await write(compose, 'Do you');
    await write(compose, 'Do you conf');
    await write(compose, ENGLISH);
    await wait(COMPOSE_DETECT_DEBOUNCE_MS + 60);
    expect(heard).toEqual(['Do you', ENGLISH]);
  });

  test('moins de quatre lettres : le détecteur n’est pas interrogé', async () => {
    const heard: string[] = [];
    const compose = mount({ detect: async (text) => (heard.push(text), null) });
    await write(compose, 'ok 12 !');
    expect(heard).toEqual([]);
  });

  test('choisie à la main, la langue ne se discute pas pour ce contenu ; au suivant, la question revient', async () => {
    const compose = mount();
    act(() => compose().choose('de'));
    await write(compose, ENGLISH);
    expect(compose().question(ENGLISH)).toBeNull();
    act(() => compose().noteSent());
    await write(compose, ENGLISH);
    expect(compose().question(ENGLISH)).toBe('en');
  });

  test('une réponse vaut pour le brouillon seulement', async () => {
    const compose = mount();
    await write(compose, ENGLISH);
    act(() => compose().noteAnswered());
    expect(compose().question(ENGLISH)).toBeNull();
    act(() => compose().noteSent());
    await write(compose, ENGLISH);
    expect(compose().question(ENGLISH)).toBe('en');
  });

  test('le verdict d’un texte effacé ne vaut pas pour le suivant', async () => {
    let answer: (verdict: DetectedLanguage) => void = () => undefined;
    const compose = mount({ detect: () => new Promise((resolve) => (answer = resolve)) });
    await write(compose, ENGLISH);
    await write(compose, '');
    await act(async () => answer(ENGLISH_VERDICT));
    expect(compose().question('Une phrase bien française')).toBeNull();
  });

  test('un détecteur en échec ne demande rien', async () => {
    const compose = mount({ detect: () => Promise.reject(new Error('absent')) });
    await write(compose, ENGLISH);
    expect(compose().question(ENGLISH)).toBeNull();
  });

  test('sous StrictMode, le verdict est entendu (#22343)', async () => {
    const compose = mount(hearsEnglish, undefined, true);
    await write(compose, ENGLISH);
    expect(compose().question(ENGLISH)).toBe('en');
  });
});

describe('useComposeLanguage — la langue retenue par la conversation (#26727)', () => {
  test('à l’ouverture, la dernière langue écrite passe devant celle de l’interface', () => {
    const compose = mountIn(conversation('en'));
    expect([compose().language, compose().source]).toEqual(['en', 'conversation']);
  });

  test('le brouillon repris passe devant elle', () => {
    const compose = mountIn(conversation('en'), 'de');
    expect([compose().language, compose().source]).toEqual(['de', 'draft']);
  });

  test('écrire dans la langue retenue ne demande rien, même si l’interface en diffère', async () => {
    const compose = mountIn(conversation('en'));
    await write(compose, ENGLISH);
    expect(compose().question(ENGLISH)).toBeNull();
  });

  test('une troisième langue se signale encore', async () => {
    const compose = mountIn(conversation('es'));
    await write(compose, ENGLISH);
    expect(compose().question(ENGLISH)).toBe('en');
  });

  test('la langue confirmée à l’envoi est retenue : le message suivant ne la redemande pas', async () => {
    const memory = conversation();
    const compose = mountIn(memory);
    await write(compose, ENGLISH);
    expect(compose().question(ENGLISH)).toBe('en');
    act(() => compose().noteAnswered());
    act(() => compose().noteSent({ text: ENGLISH, language: 'en' }));
    expect(memory.written).toEqual(['en']);
    expect([compose().language, compose().source]).toEqual(['en', 'conversation']);
    await write(compose, ENGLISH);
    expect(compose().question(ENGLISH)).toBeNull();
  });

  test('« garder le français » retient le français : la question peut revenir', async () => {
    const memory = conversation();
    const compose = mountIn(memory);
    await write(compose, ENGLISH);
    act(() => compose().noteAnswered());
    act(() => compose().noteSent({ text: ENGLISH, language: 'fr' }));
    expect(memory.written).toEqual(['fr']);
    await write(compose, ENGLISH);
    expect(compose().question(ENGLISH)).toBe('en');
  });

  test('un choix fait à la main devient la langue de la conversation une fois le texte parti', () => {
    const memory = conversation('en');
    const compose = mountIn(memory);
    act(() => compose().choose('de'));
    act(() => compose().noteSent({ text: 'Bis morgen', language: 'de' }));
    expect(memory.written).toEqual(['de']);
    expect([compose().language, compose().source]).toEqual(['de', 'conversation']);
  });

  test('le brouillon parti, sa langue cède à celle qui vient d’être écrite', () => {
    const memory = conversation('en');
    const compose = mountIn(memory, 'de');
    act(() => compose().noteSent({ text: 'Nos vemos mañana', language: 'es' }));
    expect([compose().language, compose().source]).toEqual(['es', 'conversation']);
  });

  test('un envoi sans texte n’apprend rien et garde le choix', () => {
    const memory = conversation('en');
    const compose = mountIn(memory);
    act(() => compose().choose('de'));
    act(() => compose().noteSent({ text: '  ', language: 'de' }));
    expect(memory.written).toEqual([]);
    expect([compose().language, compose().source]).toEqual(['de', 'chosen']);
  });

  test('une langue hors catalogue ne s’écrit pas', () => {
    const memory = conversation();
    const compose = mountIn(memory);
    act(() => compose().noteSent({ text: 'Bonjour', language: 'xx' }));
    expect(memory.written).toEqual([]);
    expect(compose().source).toBe('interface');
  });
});
