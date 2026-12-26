import { beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import { resolveTranslationSheet, type TranslationSheet, type TranslationSheetInput } from '@meeshy/shared/utils/translation-sheet';

import { loadTranslationSheetCatalog } from '@/lib/i18n-translation-sheet-catalog';
import { translationSheetWords } from '@/lib/view/translation-sheet-words';
import { kitMount } from '@/test-support/kit-mount';

import { MeeshyTranslationSheet, MeeshyTranslationSheetContent, type MeeshyTranslationSheetContentProps } from './meeshy-translation-sheet';

const { mount, act } = kitMount();
beforeAll(async () => {
  await loadTranslationSheetCatalog('fr');
});

const { vectors } = JSON.parse(
  readFileSync(new URL('../../../../../packages/shared/fixtures/reading-modes/translation-sheet.vectors.json', import.meta.url), 'utf8'),
) as { readonly vectors: readonly { readonly input: TranslationSheetInput; readonly expected: TranslationSheet }[] };

const BASE: TranslationSheetInput = {
  originalLanguage: 'es',
  displayedLanguage: null,
  availableLanguages: [],
  requests: [],
  interfaceLanguage: 'fr',
  profileLanguages: ['fr', 'en'],
  supportedLanguages: ['fr', 'en', 'es', 'de', 'ar'],
  engine: { use: 'meeshy' },
  transcript: 'none',
};
const NAMES: Readonly<Record<string, string>> = { fr: 'français', en: 'anglais', es: 'espagnol', de: 'allemand', ar: 'arabe', pt: 'portugais' };
const languageName = (code: string): string => NAMES[code] ?? code;

const setup = (input: Partial<TranslationSheetInput> | null = {}, extra: Partial<MeeshyTranslationSheetContentProps> = {}) => {
  const calls: string[] = [];
  const container = mount(
    <MeeshyTranslationSheetContent
      sheet={input === null ? null : resolveTranslationSheet({ ...BASE, ...input })}
      words={translationSheetWords('fr')}
      languageName={languageName}
      onDisplay={(language) => calls.push(`montrer ${language ?? 'original'}`)}
      onRequest={(language) => calls.push(`demander ${language}`)}
      {...extra}
    />,
  );
  const row = (language: string): HTMLElement => {
    const found = container.querySelector<HTMLElement>(`[data-language="${language}"]`);
    if (found === null) throw new Error(`pas de rangée ${language}`);
    return found;
  };
  return { container, row, calls, headings: () => [...container.querySelectorAll('h3')].map((heading) => heading.textContent) };
};
const press = (element: Element | null): void => {
  if (element === null) throw new Error('rien à toucher');
  act(() => (element as HTMLElement).click());
};
const failed = { targetLanguage: 'fr', state: 'failed', stages: [{ kind: 'text', state: 'failed', progress: null, failure: 'timeout' }], failure: 'timeout' } as unknown as TranslationSheetInput['requests'][number];
const running = { targetLanguage: 'fr', state: 'running', stages: [{ kind: 'text', state: 'running', progress: 0.42, failure: null }], failure: null } as unknown as TranslationSheetInput['requests'][number];

describe('MeeshyTranslationSheet — les rangées', () => {
  test('rien encore : l’original coché, puis les langues à demander, jamais un titre vide', () => {
    const { row, headings, calls } = setup();
    expect(headings()).toEqual(['Original', 'Traduire en', 'Toutes les langues']);
    expect(row('es').textContent).toBe('espagnol');
    expect(row('es').querySelector('[aria-current="true"]')).not.toBeNull();
    const button = row('fr').querySelector('button');
    expect(button?.getAttribute('aria-label')).toBe('Traduire en français');
    press(button);
    expect(calls).toEqual(['demander fr']);
  });

  test('une version prête se montre sans nouvelle demande, l’original revient d’un geste', () => {
    const { row, calls, headings } = setup({ availableLanguages: ['fr'], displayedLanguage: 'fr' });
    expect(headings()).toContain('Disponibles');
    press(row('fr').querySelector('button'));
    press(row('es').querySelector('button'));
    expect(calls).toEqual(['montrer fr', 'montrer original']);
  });

  test('en cours : l’étape et son avancement réel, sans bouton', () => {
    const { row } = setup({ requests: [running] });
    expect(row('fr').textContent).toContain('Traduction du texte · 42');
    expect(row('fr').querySelector('button')).toBeNull();
    expect(row('fr').querySelector('[role="progressbar"]')).not.toBeNull();
  });

  test('un échec dit sa raison et se relance sur sa propre rangée', () => {
    const { row, calls } = setup({ requests: [failed] });
    expect(row('fr').textContent).toContain('La traduction a pris trop de temps.');
    const retry = row('fr').querySelector('[data-translation-retry]');
    expect(retry?.getAttribute('aria-label')).toBe('Réessayer en français');
    press(retry);
    expect(calls).toEqual(['demander fr']);
  });
});

describe('MeeshyTranslationSheet — ce qui n’apparaît que s’il sert', () => {
  test('une seule phrase de confidentialité, selon le moteur', () => {
    expect(setup().container.querySelector('[data-translation-privacy]')?.textContent).toContain('sans service tiers');
    expect(setup({ engine: { use: 'device', asksDownload: false, keepsResult: true } }).container.querySelectorAll('[data-translation-privacy="on-device"]')).toHaveLength(1);
  });

  test('hors ligne ou chiffré : les langues à demander disparaissent, la raison est dite', () => {
    const { container, headings } = setup({ availableLanguages: ['fr'], engine: { use: 'none', reason: 'offline' } });
    expect(headings()).toEqual(['Original', 'Disponibles']);
    expect(container.querySelector('[data-translation-refusal="offline"]')?.textContent).toContain('hors ligne');
    expect(container.querySelector('input')).toBeNull();
  });

  test('« Traduction incorrecte » seulement devant une traduction, et si l’hôte sait la recevoir', () => {
    const translated = { availableLanguages: ['fr'], displayedLanguage: 'fr' };
    expect(setup(translated).container.querySelector('[data-translation-report]')).toBeNull();
    expect(setup({}, { onReport: () => {} }).container.querySelector('[data-translation-report]')).toBeNull();
    expect(setup(translated, { onReport: () => {} }).container.querySelector('[data-translation-report]')).not.toBeNull();
  });

  test('« Transcrire » seulement pour une voix sans texte', () => {
    expect(setup({}, { onTranscribe: () => {} }).container.querySelector('[data-translation-transcribe]')).toBeNull();
    expect(setup({ transcript: 'absent' }, { onTranscribe: () => {} }).container.querySelector('[data-translation-transcribe]')).not.toBeNull();
  });

  test('les langues arrivent : une attente dite, pas une feuille vide', () => {
    expect(setup(null).container.querySelector('[role="status"]')?.getAttribute('aria-label')).toBe('Chargement des langues');
  });
});

describe('MeeshyTranslationSheet — la rangée de réglage (#26428)', () => {
  const conversation = (over: Record<string, unknown> = {}) => ({ setting: { scope: 'conversation', hasAccount: true, ...over } }) as Partial<TranslationSheetInput>;
  const account = (over: Record<string, unknown> = {}) => ({ setting: { scope: 'account', hasAccount: true, ...over } }) as Partial<TranslationSheetInput>;
  const settingOf = (container: HTMLElement) => container.querySelector<HTMLButtonElement>('[data-translation-setting]');

  test('en tête de la feuille, sous le contenu d’une conversation : un interrupteur nommé, qui dit son état', () => {
    const { container } = setup(conversation(), { onSettingChange: () => {} });
    const row = settingOf(container);
    expect(row?.getAttribute('role')).toBe('switch');
    expect(row?.getAttribute('aria-label')).toBe('Toujours traduire cette conversation');
    expect(row?.getAttribute('aria-checked')).toBe('false');
    expect(container.querySelector('.kit-translate')?.firstElementChild?.contains(row)).toBe(true);
    expect(settingOf(setup(conversation({ conversationDisplay: 'translated' }), { onSettingChange: () => {} }).container)?.getAttribute('aria-checked')).toBe('true');
  });

  test('sous une publication, il nomme la langue de l’interface', () => {
    const { container } = setup(account(), { onSettingChange: () => {} });
    expect(settingOf(container)?.getAttribute('aria-label')).toBe('Traduire automatiquement en français');
    expect(settingOf(container)?.dataset.translationSetting).toBe('account');
  });

  test('un toucher prévient l’hôte, une fois ; il ne montre ni ne demande aucune langue', () => {
    const touched: string[] = [];
    const { container, calls } = setup(conversation(), { onSettingChange: () => touched.push('réglage') });
    press(settingOf(container));
    expect(touched).toEqual(['réglage']);
    expect(calls).toEqual([]);
  });

  test('retenu par l’hôte, il reste lisible et ne répond pas', () => {
    const touched: string[] = [];
    const { container } = setup(account(), { onSettingChange: () => touched.push('réglage'), isSettingDisabled: true });
    expect(settingOf(container)?.disabled).toBe(true);
    press(settingOf(container));
    expect(touched).toEqual([]);
  });

  test('aucune rangée sans réglage rendu par la loi, ni sans hôte pour l’écrire', () => {
    expect(settingOf(setup({}, { onSettingChange: () => {} }).container)).toBeNull();
    expect(settingOf(setup(conversation({ hasAccount: false }), { onSettingChange: () => {} }).container)).toBeNull();
    expect(settingOf(setup(conversation()).container)).toBeNull();
  });
});

describe('MeeshyTranslationSheet — la recherche', () => {
  const type = (container: HTMLElement, text: string): void => {
    const input = container.querySelector('input');
    if (input === null) throw new Error('pas de recherche');
    act(() => {
      input.value = text;
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
  };

  test('elle trouve sans accent ni casse, et dit quand rien ne correspond', () => {
    const { container } = setup({ interfaceLanguage: 'en', profileLanguages: ['en'] });
    type(container, 'FRANCAIS');
    const listed = () => [...container.querySelectorAll('section:last-of-type [data-language]')].map((found) => found.getAttribute('data-language'));
    expect(listed()).toEqual(['fr']);
    type(container, 'klingon');
    expect(container.textContent).toContain('Aucune langue ne correspond.');
  });
});

describe('MeeshyTranslationSheet — la fenêtre et les vecteurs', () => {
  test('elle s’ouvre dans la feuille ancrée, nommée « Traduire »', () => {
    const container = mount(
      <MeeshyTranslationSheet open onDismiss={() => {}} sheet={resolveTranslationSheet(BASE)} words={translationSheetWords('fr')} languageName={languageName} onDisplay={() => {}} onRequest={() => {}} />,
    );
    expect(container.querySelector('dialog[data-translation-sheet] h2')?.textContent).toBe('Traduire');
  });

  test('chaque vecteur commun rend exactement ses langues, une rangée chacune', () => {
    for (const vector of vectors) {
      const { container } = setup(vector.input);
      const { original, available, running: inProgress, suggested, others } = vector.expected;
      const expected = [original, ...available, ...inProgress, ...suggested, ...others].flatMap((found) => (found === null ? [] : [`${found.language} ${found.state}`]));
      expect([...container.querySelectorAll<HTMLElement>('[data-language]')].map((found) => `${found.dataset.language} ${found.dataset.translationRow}`)).toEqual(expected);
    }
  });
});
