import { act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { emptyStudioDraft, spokenTextOfStudio, withAddedText, withPostText, withSpokenLanguage, withText, type StudioDraft } from '@/lib/stories/studio';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useStudioLanguage, type StudioLanguage } from './use-studio-language';

/** La langue du studio (#26317) : une seule pour la story, le post et le réel, la question passe avant la publication. */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let root: Root | null = null;
let el: HTMLDivElement;
afterEach(async () => {
  await act(async () => root?.unmount());
  el.remove();
});

const written = (text: string): StudioDraft => withText(emptyStudioDraft('fr'), 'text-1', text);

async function mount(seed: StudioDraft) {
  const seen: { writing: StudioLanguage; draft: StudioDraft } = { writing: null as never, draft: seed };
  function Host() {
    const [draft, setDraft] = useState(seed);
    const latest = useRef(draft);
    latest.current = draft;
    seen.writing = useStudioLanguage({ draft, latest, setDraft });
    seen.draft = draft;
    return <>{seen.writing.layers}</>;
  }
  el = document.createElement('div');
  document.body.appendChild(el);
  const mounted = createRoot(el);
  root = mounted;
  await act(async () => {
    mounted.render(<Host />);
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  return seen;
}

const publish = async (seen: { readonly writing: StudioLanguage }) => {
  const languages: string[] = [];
  await act(async () => {
    seen.writing.askThenPublish((language) => languages.push(language));
    await new Promise((resolve) => setTimeout(resolve, 200));
  });
  return languages;
};

const ENGLISH = 'What do you think about the new version of this?';

describe('useStudioLanguage', () => {
  test('un texte français se publie tout de suite, en français', async () => {
    expect(await publish(await mount(written('Je pense que c’est une très bonne idée pour nous')))).toEqual(['fr']);
  });

  test('un texte anglais demande ; « Publier en anglais » publie et renomme les textes posés', async () => {
    const seen = await mount(written(ENGLISH));
    const languages = await publish(seen);
    expect(languages).toEqual([]);
    const answer = el.querySelector<HTMLButtonElement>('[data-compose-language-answer="detected"]')!;
    expect(answer.textContent).toContain('Publier en anglais');
    await act(async () => answer.click());
    expect(languages).toEqual(['en']);
    expect(seen.writing.language).toBe('en');
    expect(seen.draft.pages[0]?.texts[0]?.language).toBe('en');
  });
});

describe('les textes du studio et leur langue', () => {
  test('tout ce qui est écrit compte : scènes et corps du post, jamais un texte vide', () => {
    expect(spokenTextOfStudio(withPostText(withAddedText(written(' Bonjour '), 'fr'), 'Le corps'))).toBe('Bonjour\nLe corps');
  });

  test('changer de langue suit les textes de l’ancienne, et laisse les autres', () => {
    const mixed = withAddedText(written('Bonjour'), 'es');
    expect(withSpokenLanguage(mixed, 'fr', 'en').pages[0]?.texts.map((layer) => layer.language)).toEqual(['en', 'es']);
  });
});
