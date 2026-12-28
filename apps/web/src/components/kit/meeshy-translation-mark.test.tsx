import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { kitMount } from '@/test-support/kit-mount';
import { stubReducedMotion } from '@/test-support/match-media';

import { IOS_ALIAS_PATH, IOS_TOKENS_PATH, loadIosSchemes, resolveColor, wcagContrastRatio } from '../../../scripts/lib/glass-contrast.mjs';

import { MEESHY_TRANSLATION_MARK_MEASURE, MeeshyTranslationMark, meeshyTranslationMarkRecipe, meeshyTranslationMarkTexts, type MeeshyTranslationMarkStatus, type MeeshyTranslationMarkWords } from './meeshy-translation-mark';

const { mount, render, act } = kitMount();

const readTokens = (file: string): Record<string, string> =>
  Object.fromEntries([...readFileSync(join(dirname(IOS_TOKENS_PATH), file), 'utf8').matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((match) => [match[1] ?? '', (match[2] ?? '').trim()]));

const WORDS: MeeshyTranslationMarkWords = { translated: 'Traduit', original: 'Original', showOriginal: 'Voir l’original', showTranslation: 'Voir la traduction', saidOriginal: 'Original affiché', saidTranslation: 'Traduit en français' };

describe('MeeshyTranslationMark — les textes', () => {
  test('traduit : « Traduit de l’italien », avec la bascule « Voir l’original »', () => {
    expect(meeshyTranslationMarkTexts({ mode: 'translated', sourceLanguageName: 'de l’italien', words: WORDS })).toEqual({ mention: 'Traduit de l’italien', toggle: 'Voir l’original' });
  });

  test('original : « Original en italien », bascule « Voir la traduction »', () => {
    expect(meeshyTranslationMarkTexts({ mode: 'original', originalLanguageName: 'en italien', words: WORDS })).toEqual({ mention: 'Original en italien', toggle: 'Voir la traduction' });
  });

  test('sans nom de langue : « Traduit », « Original » seuls', () => {
    expect(meeshyTranslationMarkTexts({ mode: 'translated', words: WORDS }).mention).toBe('Traduit');
    expect(meeshyTranslationMarkTexts({ mode: 'original', words: WORDS }).mention).toBe('Original');
  });
});

describe('MeeshyTranslationMark — la recette', () => {
  test('une taille : glyphe 16, texte 12,5 (13 en annonce), cible de 44, point de 7 de chaque côté', () => {
    expect(meeshyTranslationMarkRecipe({ density: 'line', mode: 'translated', hasToggle: true })).toMatchObject({ glyph: 16, fontSize: 12.5, tapTarget: 44, separatorGap: 7 });
    expect(meeshyTranslationMarkRecipe({ density: 'line', mode: 'announce', hasToggle: false }).fontSize).toBe(13);
  });

  test('sans geste : ni bascule, ni point ; en annonce et en icône : jamais de bascule', () => {
    expect(meeshyTranslationMarkRecipe({ density: 'line', mode: 'translated', hasToggle: false })).toMatchObject({ showsToggle: false, showsSeparator: false });
    expect(meeshyTranslationMarkRecipe({ density: 'line', mode: 'announce', hasToggle: true }).showsToggle).toBe(false);
    expect(meeshyTranslationMarkRecipe({ density: 'icon', mode: 'translated', hasToggle: true })).toMatchObject({ showsToggle: false, showsMention: false });
  });

  test('l’original montré atténue le glyphe en ink3', () => {
    expect(meeshyTranslationMarkRecipe({ density: 'line', mode: 'original', hasToggle: true }).glyphTone).toBe('ink3');
    expect(meeshyTranslationMarkRecipe({ density: 'line', mode: 'translated', hasToggle: true }).glyphTone).toBe('accent');
  });

  test('pressé : échelle 0,94, encre à 62 %', () => {
    expect(meeshyTranslationMarkRecipe({ density: 'line', mode: 'translated', hasToggle: true, isPressed: true })).toMatchObject({ pressedScale: 0.94, pressedOpacity: 0.62 });
  });

  test('aucun état n’efface la marque à demi : la recette ne porte plus d’opacité d’attente', () => {
    for (const status of [undefined, 'pending', 'waiting', 'failed', 'unavailable'] as const) {
      const recipe = meeshyTranslationMarkRecipe({ density: 'line', mode: 'original', hasToggle: true, status });
      expect(Object.keys(recipe).filter((key) => /opacity/i.test(key))).toEqual(['pressedOpacity']);
    }
    expect(Object.keys(MEESHY_TRANSLATION_MARK_MEASURE)).not.toContain('pendingOpacity');
  });

  test('chaque état a son glyphe, son encre, et dit si le toucher agit', () => {
    const of = (status?: 'pending' | 'waiting' | 'failed' | 'unavailable') => {
      const { glyphKind, glyphTone, toggleTone, isBusy, isInert } = meeshyTranslationMarkRecipe({ density: 'line', mode: 'original', hasToggle: true, status });
      return { glyphKind, glyphTone, toggleTone, isBusy, isInert };
    };
    expect(of()).toEqual({ glyphKind: 'translate', glyphTone: 'ink3', toggleTone: 'accent', isBusy: false, isInert: false });
    expect(of('pending')).toEqual({ glyphKind: 'ring', glyphTone: 'accent', toggleTone: 'ink', isBusy: true, isInert: true });
    expect(of('waiting')).toEqual({ glyphKind: 'offline', glyphTone: 'ink', toggleTone: 'ink', isBusy: false, isInert: true });
    expect(of('failed')).toEqual({ glyphKind: 'retry', glyphTone: 'error', toggleTone: 'error', isBusy: false, isInert: false });
    expect(of('unavailable')).toEqual({ glyphKind: 'translate', glyphTone: 'ink3', toggleTone: 'ink', isBusy: false, isInert: false });
  });

  test('légende : rayon 13, marges 9 · 10, écart 7', () => {
    expect(meeshyTranslationMarkRecipe({ density: 'legend', mode: 'translated', hasToggle: false })).toMatchObject({ legendRadius: 13, legendPadding: [9, 10], legendGap: 7 });
  });
});

describe('MeeshyTranslationMark — le composant', () => {
  test('ligne : glyphe caché, mention, point caché, bascule en bouton nommé', () => {
    const container = mount(<MeeshyTranslationMark sourceLanguageName="de l’italien" isShowingOriginal={false} onToggle={() => {}} words={WORDS} />);
    expect(container.textContent).toContain('Traduit de l’italien');
    const button = container.querySelector<HTMLButtonElement>('button');
    expect(button?.textContent).toBe('Voir l’original');
    expect(button?.hasAttribute('aria-pressed')).toBe(false);
    expect(container.querySelector('[data-kit-translation-glyph]')?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('[data-kit-translation-dot]')?.getAttribute('aria-hidden')).toBe('true');
  });

  test('la bascule appelle onToggle une fois et ne change rien d’elle-même', () => {
    let toggles = 0;
    const container = mount(<MeeshyTranslationMark sourceLanguageName="de l’italien" isShowingOriginal={false} onToggle={() => (toggles += 1)} words={WORDS} />);
    act(() => container.querySelector('button')?.click());
    expect(toggles).toBe(1);
    expect(container.querySelector('button')?.textContent).toBe('Voir l’original');
  });

  test('le libellé ne s’inverse que si l’hôte remet isShowingOriginal', () => {
    const container = mount(<MeeshyTranslationMark sourceLanguageName="de l’italien" originalLanguageName="en italien" isShowingOriginal={false} onToggle={() => {}} words={WORDS} />);
    render(<MeeshyTranslationMark sourceLanguageName="de l’italien" originalLanguageName="en italien" isShowingOriginal onToggle={() => {}} words={WORDS} />);
    expect(container.textContent).toContain('Original en italien');
    expect(container.querySelector('button')?.textContent).toBe('Voir la traduction');
    expect(container.querySelector('button')?.hasAttribute('aria-pressed')).toBe(false);
  });

  test('sans onToggle : un texte, aucun bouton, aucune halte de clavier, aucun point', () => {
    const container = mount(<MeeshyTranslationMark sourceLanguageName="de l’italien" isShowingOriginal={false} words={WORDS} />);
    expect(container.querySelectorAll('button, [tabindex]').length).toBe(0);
    expect(container.querySelector('[data-kit-translation-dot]')).toBeNull();
    expect(container.textContent).toBe('Traduit de l’italien');
  });


  test('label remplace le nom dit de la bascule', () => {
    const container = mount(<MeeshyTranslationMark sourceLanguageName="de l’italien" isShowingOriginal={false} onToggle={() => {}} label="Afficher le message d’origine" words={WORDS} />);
    expect(container.querySelector('button')?.getAttribute('aria-label')).toBe('Afficher le message d’origine');
  });

  test('icône : le glyphe seul, nommé, sans geste', () => {
    const container = mount(<MeeshyTranslationMark density="icon" isShowingOriginal={false} words={WORDS} sourceLanguageName="de l’italien" />);
    expect(container.querySelectorAll('button').length).toBe(0);
    expect(container.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('Traduit de l’italien');
  });

  test('annonce : la phrase entière, jamais de bascule', () => {
    const container = mount(<MeeshyTranslationMark mode="announce" announcement="Il le lira en portugais" isShowingOriginal={false} onToggle={() => {}} words={WORDS} />);
    expect(container.textContent).toBe('Il le lira en portugais');
    expect(container.querySelectorAll('button').length).toBe(0);
  });

  test('légende : le texte de l’hôte dans une capsule de verre demandée à K01', () => {
    const container = mount(<MeeshyTranslationMark density="legend" caption={<span>Le tram 28</span>} isShowingOriginal={false} words={WORDS} />);
    expect(container.textContent).toContain('Le tram 28');
    expect(container.querySelector('[data-kit-translation-legend]')).not.toBeNull();
  });

  test('appui long : onExplore ; Maj+F10 aussi', () => {
    let explored = 0;
    const container = mount(<MeeshyTranslationMark sourceLanguageName="de l’italien" isShowingOriginal={false} onToggle={() => {}} onExplore={() => (explored += 1)} words={WORDS} />);
    act(() => {
      container.querySelector('button')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true }));
    });
    expect(explored).toBe(1);
  });

  test('tenue au doigt, elle ouvre les langues sans `contextmenu`, et le relâcher ne bascule pas', async () => {
    let explored = 0;
    let toggled = 0;
    const container = mount(<MeeshyTranslationMark sourceLanguageName="de l’italien" isShowingOriginal={false} onToggle={() => (toggled += 1)} onExplore={() => (explored += 1)} words={WORDS} />);
    const button = container.querySelector('button');
    await act(async () => {
      button?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    act(() => {
      button?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    });
    expect([explored, toggled]).toEqual([1, 0]);
    act(() => {
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    });
    expect(toggled).toBe(1);
  });

  test('la nouvelle traduction entre une fois : data-enters seulement au premier rendu', () => {
    const container = mount(<MeeshyTranslationMark sourceLanguageName="de l’italien" isShowingOriginal={false} words={WORDS} />);
    expect(container.querySelector('[data-kit-translation-mark]')?.hasAttribute('data-enters')).toBe(true);
  });
});

describe('MeeshyTranslationMark — elle dit ce qui se passe (#26426, loi 4)', () => {
  const VERBS: Readonly<Record<MeeshyTranslationMarkStatus, string>> = {
    pending: 'Traduction en cours…',
    waiting: 'En attente du réseau',
    failed: 'Réessayer',
    unavailable: 'Indisponible en français',
  };
  const markOf = (status: MeeshyTranslationMarkStatus | undefined, over: { readonly progress?: number; readonly onToggle?: () => void; readonly onExplore?: () => void } = {}) => (
    <MeeshyTranslationMark
      isShowingOriginal
      status={status}
      words={{ ...WORDS, showTranslation: status === undefined ? 'Voir en français' : VERBS[status] }}
      onToggle={over.onToggle ?? (() => {})}
      {...(over.onExplore === undefined ? {} : { onExplore: over.onExplore })}
      {...(over.progress === undefined ? {} : { progress: over.progress })}
    />
  );
  const toggleOf = (container: HTMLElement) => container.querySelector<HTMLButtonElement>('button');
  const glyphOf = (container: HTMLElement) => container.querySelector('[data-kit-translation-glyph]');

  for (const status of ['pending', 'waiting', 'failed', 'unavailable'] as const)
    test(`${status} : la marque reste un bouton du parcours clavier, nommé par ce qu’elle dit`, () => {
      const container = mount(markOf(status));
      const toggle = toggleOf(container);
      expect(toggle?.textContent).toBe(VERBS[status]);
      expect(toggle?.hasAttribute('aria-label')).toBe(false);
      expect(toggle?.disabled).toBe(false);
      expect(toggle?.tabIndex).toBe(0);
      expect(container.querySelector('[data-kit-translation-mark]')?.getAttribute('data-status')).toBe(status);
    });

  test('en cours : un anneau remplace le glyphe et tourne, l’encre reste entière, la marque se dit occupée', () => {
    const container = mount(markOf('pending'));
    const ring = glyphOf(container)?.querySelector('[data-kit-progress-ring]');
    expect(ring?.getAttribute('data-form')).toBe('indeterminate');
    expect(ring?.getAttribute('aria-hidden')).toBe('true');
    expect(ring?.querySelector('[data-kit-progress-ring-sweep]')?.hasAttribute('data-spins')).toBe(true);
    expect(glyphOf(container)?.querySelector('path')).toBeNull();
    expect(toggleOf(container)?.getAttribute('aria-busy')).toBe('true');
    expect(toggleOf(container)?.getAttribute('data-tone')).toBe('ink');
    expect(container.querySelector<HTMLElement>('[data-kit-translation-mark]')?.style.getPropertyValue('--kit-translation-toggle-opacity')).toBe('');
  });

  test('en cours, quand le moteur mesure : l’anneau se remplit au lieu de tourner', () => {
    const container = mount(markOf('pending', { progress: 0.4 }));
    const ring = glyphOf(container)?.querySelector('[data-kit-progress-ring]');
    expect(ring?.getAttribute('data-form')).toBe('determinate');
    expect(ring?.querySelector('[data-kit-progress-ring-arc]')?.getAttribute('stroke-dasharray')).toBe('40 100');
    expect(ring?.querySelector('[data-kit-progress-ring-sweep]')).toBeNull();
  });

  test('sous « réduire les animations », l’anneau reste fixe', () => {
    const restore = stubReducedMotion(true);
    try {
      const container = mount(markOf('pending'));
      expect(container.querySelector('[data-kit-progress-ring-sweep]')?.hasAttribute('data-spins')).toBe(false);
    } finally {
      restore();
    }
  });

  test('seul « en cours » porte un anneau et se dit occupé', () => {
    for (const status of [undefined, 'waiting', 'failed', 'unavailable'] as const) {
      const container = mount(markOf(status));
      expect(container.querySelector('[data-kit-progress-ring]')).toBeNull();
      expect(toggleOf(container)?.hasAttribute('aria-busy')).toBe(false);
    }
  });

  test('chaque état change le glyphe avec l’encre : hors ligne, à retenter, indisponible', () => {
    const drawn = (status: MeeshyTranslationMarkStatus | undefined) => {
      const container = mount(markOf(status));
      return [glyphOf(container)?.getAttribute('data-glyph'), glyphOf(container)?.getAttribute('data-tone'), toggleOf(container)?.getAttribute('data-tone')];
    };
    expect(drawn(undefined)).toEqual(['translate', 'ink3', 'accent']);
    expect(drawn('waiting')).toEqual(['offline', 'ink', 'ink']);
    expect(drawn('failed')).toEqual(['retry', 'error', 'error']);
    expect(drawn('unavailable')).toEqual(['translate', 'ink3', 'ink']);
    const paths = new Set(['waiting', 'failed', 'unavailable'].map((status) => mount(markOf(status as MeeshyTranslationMarkStatus)).querySelector('[data-kit-translation-glyph] path')?.getAttribute('d')));
    expect(paths.size).toBe(3);
  });

  for (const status of ['pending', 'waiting'] as const)
    test(`${status} : le toucher, Entrée et Espace ne font rien ; tenir la marque ouvre toujours la feuille`, () => {
      let toggled = 0;
      let explored = 0;
      const container = mount(markOf(status, { onToggle: () => (toggled += 1), onExplore: () => (explored += 1) }));
      const toggle = toggleOf(container);
      act(() => toggle?.click());
      act(() => void toggle?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })));
      expect(toggled).toBe(0);
      expect(toggle?.getAttribute('aria-disabled')).toBe('true');
      act(() => void toggle?.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true })));
      act(() => void toggle?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
      expect(explored).toBe(2);
    });

  for (const status of ['failed', 'unavailable'] as const)
    test(`${status} : un toucher remet le geste à l’hôte, et la marque ne se dit ni occupée ni éteinte`, () => {
      let toggled = 0;
      const container = mount(markOf(status, { onToggle: () => (toggled += 1) }));
      act(() => toggleOf(container)?.click());
      expect(toggled).toBe(1);
      expect(toggleOf(container)?.hasAttribute('aria-disabled')).toBe(false);
      expect(toggleOf(container)?.hasAttribute('aria-busy')).toBe(false);
    });

  test('après un toucher, un état qui change se dit poliment, une fois ; la marque qui paraît ne dit rien', () => {
    const container = mount(markOf('failed'));
    const said = () => container.querySelector('[role="status"]');
    expect(said()?.getAttribute('aria-live')).toBe('polite');
    expect(said()?.textContent).toBe('');
    act(() => toggleOf(container)?.click());
    render(markOf('pending'));
    expect(said()?.textContent).toBe('Traduction en cours…');
    render(markOf('waiting'));
    expect(said()?.textContent).toBe('En attente du réseau');
    render(markOf(undefined));
    expect(said()?.textContent).toBe('');
    expect(toggleOf(container)?.textContent).toBe('Voir en français');
  });

  test('la légende touchable suit les mêmes états : occupée et inerte en cours', () => {
    let toggled = 0;
    const container = mount(<MeeshyTranslationMark density="legend" caption={<span>Le tram 28</span>} isShowingOriginal status="pending" onToggle={() => (toggled += 1)} words={{ ...WORDS, showTranslation: VERBS.pending }} />);
    const legend = container.querySelector<HTMLButtonElement>('button[data-kit-translation-legend]');
    act(() => legend?.click());
    expect(toggled).toBe(0);
    expect(legend?.getAttribute('aria-label')).toBe('Traduction en cours…');
    expect(legend?.getAttribute('aria-busy')).toBe('true');
    expect(container.querySelector('[data-kit-progress-ring]')).not.toBeNull();
  });
});

describe('MeeshyTranslationMark — le drapeau à la place de la phrase (#26779)', () => {
  const VECTORS = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../../docs/product/kit/K51-MeeshyTranslationMark.vectors.json', import.meta.url)), 'utf8')) as {
    readonly mesures: Readonly<Record<string, number>>;
    readonly drapeau: readonly { readonly etat: 'ready' | MeeshyTranslationMarkStatus; readonly signe: string | null }[];
  };
  const VERBS = { ready: 'Voir en français', pending: 'Traduction en cours…', waiting: 'En attente du réseau', failed: 'Réessayer', unavailable: 'Indisponible en français' } as const;
  const markOf = (state: keyof typeof VERBS, over: { readonly progress?: number; readonly onToggle?: () => void; readonly onExplore?: () => void } = {}) => (
    <MeeshyTranslationMark isShowingOriginal flag="🇫🇷" status={state === 'ready' ? undefined : state} words={{ ...WORDS, showTranslation: VERBS[state] }} onToggle={over.onToggle ?? (() => {})} {...over} />
  );

  test('chaque état montre le drapeau et son petit signe, dit sa phrase, et n’écrit aucun mot — les vecteurs communs', () => {
    expect(VECTORS.drapeau.map(({ etat }) => etat)).toEqual(['ready', 'pending', 'waiting', 'failed', 'unavailable']);
    for (const { etat, signe } of VECTORS.drapeau) {
      const container = mount(markOf(etat));
      const toggle = container.querySelector('button');
      expect(container.textContent).toBe('🇫🇷');
      expect(toggle?.getAttribute('aria-label')).toBe(VERBS[etat]);
      expect(toggle?.querySelector('[data-kit-translation-flag]')?.getAttribute('aria-hidden')).toBe('true');
      expect(toggle?.querySelector('[data-kit-translation-glyph]')?.getAttribute('data-glyph') ?? null).toBe(signe);
      expect(container.querySelector('[data-kit-translation-mention], [data-kit-translation-dot]')).toBeNull();
    }
  });

  test('ses mesures sont celles des vecteurs, et sa zone tactile fait la cible dans les deux sens', () => {
    const recipe = meeshyTranslationMarkRecipe({ density: 'line', mode: 'original', hasToggle: true });
    expect([recipe.flag, recipe.flagSign, recipe.tapTarget]).toEqual([VECTORS.mesures.drapeau ?? 0, VECTORS.mesures.signeDrapeau ?? 0, 44]);
    const sheet = readFileSync(fileURLToPath(new URL('../../styles/kit-translation-mark.css', import.meta.url)), 'utf8');
    expect(sheet).toMatch(/\[data-flag\] \.kit-translation__toggle::after \{\s*inset-inline: min\(0px, calc\(\(100% - var\(--kit-translation-target\)\) \/ 2\)\);/);
  });

  test('l’anneau se remplit quand le moteur mesure', () => {
    expect(mount(markOf('pending', { progress: 0.4 })).querySelector('[data-kit-progress-ring]')?.getAttribute('data-form')).toBe('determinate');
  });

  test('un toucher et un appui long font ce qu’ils faisaient sous la phrase ; en cours, le toucher ne fait rien', () => {
    let toggled = 0;
    let explored = 0;
    const hosts = { onToggle: () => (toggled += 1), onExplore: () => (explored += 1) };
    const ready = mount(markOf('ready', hosts)).querySelector('button');
    act(() => ready?.click());
    act(() => void ready?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    expect([toggled, explored]).toEqual([1, 1]);
    const pending = mount(markOf('pending', hosts)).querySelector('button');
    act(() => pending?.click());
    expect([toggled, pending?.getAttribute('aria-busy'), pending?.getAttribute('aria-disabled')]).toEqual([1, 'true', 'true']);
  });

  test('sans geste, aucun drapeau : un drapeau est un bouton, la marque qui informe garde ses mots', () => {
    const container = mount(<MeeshyTranslationMark isShowingOriginal={false} flag="🇬🇧" words={WORDS} />);
    expect(container.textContent).toBe('Traduit');
    expect(container.querySelector('button')).toBeNull();
  });
});

describe('MeeshyTranslationMark — le résultat d’un geste se dit une fois (#26430)', () => {
  const VERBS = { pending: 'Traduction en cours…', waiting: 'En attente du réseau', failed: 'Réessayer', unavailable: 'Indisponible en français' } as const;
  type Shown = { readonly status?: MeeshyTranslationMarkStatus; readonly translated?: boolean; readonly verb?: string; readonly onExplore?: () => void };
  const markOf = ({ status, translated = false, verb, onExplore }: Shown = {}) => (
    <MeeshyTranslationMark
      isShowingOriginal={!translated}
      status={status}
      words={{ ...WORDS, showTranslation: verb ?? (status === undefined ? 'Voir en français' : VERBS[status]) }}
      onToggle={() => {}}
      {...(onExplore === undefined ? {} : { onExplore })}
    />
  );
  const saidIn = (container: HTMLElement) => container.querySelector('[role="status"]')?.textContent;
  const touch = (container: HTMLElement) => act(() => container.querySelector<HTMLButtonElement>('button')?.click());

  test('la version déjà là : « Traduit en français », puis « Original affiché » au retour', () => {
    const container = mount(markOf());
    touch(container);
    render(markOf({ translated: true }));
    expect(saidIn(container)).toBe('Traduit en français');
    touch(container);
    expect(saidIn(container)).toBe('');
    render(markOf());
    expect(saidIn(container)).toBe('Original affiché');
  });

  test('la version demandée : en cours, puis traduite ; l’étape et la mesure ne se disent pas', () => {
    const container = mount(markOf());
    touch(container);
    render(markOf({ status: 'pending' }));
    expect(saidIn(container)).toBe('Traduction en cours…');
    render(markOf({ status: 'pending', verb: 'Traduction de la voix…' }));
    expect(saidIn(container)).toBe('Traduction en cours…');
    render(markOf({ translated: true }));
    expect(saidIn(container)).toBe('Traduit en français');
  });

  test('l’attente du réseau se dit une fois : le réseau qui va et vient ne répète rien', () => {
    const container = mount(markOf());
    touch(container);
    render(markOf({ status: 'waiting' }));
    expect(saidIn(container)).toBe('En attente du réseau');
    render(markOf({ status: 'pending' }));
    expect(saidIn(container)).toBe('En attente du réseau');
    render(markOf({ status: 'failed' }));
    expect(saidIn(container)).toBe('Réessayer');
  });

  test('rien de ce que ce lecteur n’a pas demandé ici : ni une traduction automatique, ni l’échec d’une autre fois', () => {
    const container = mount(markOf());
    render(markOf({ translated: true }));
    expect(saidIn(container)).toBe('');
    render(markOf({ status: 'pending' }));
    expect(saidIn(container)).toBe('');
    render(markOf({ status: 'failed' }));
    expect(saidIn(container)).toBe('');
  });

  test('un échec dit, le geste est conclu : ce qui suit sans toucher se tait et n’affirme plus l’échec', () => {
    const container = mount(markOf());
    touch(container);
    render(markOf({ status: 'failed' }));
    expect(saidIn(container)).toBe('Réessayer');
    render(markOf({ translated: true }));
    expect(saidIn(container)).toBe('');
  });

  describe('un choix fait dans la feuille', () => {
    type Picked = { readonly chosen?: string; readonly status?: MeeshyTranslationMarkStatus; readonly translated?: boolean; readonly said?: string };
    const picked = ({ chosen, status, translated = false, said = 'Traduit en allemand' }: Picked = {}) => (
      <MeeshyTranslationMark
        isShowingOriginal={!translated}
        status={status}
        chosen={chosen}
        words={{ ...WORDS, saidTranslation: said, showTranslation: status === undefined ? 'Voir en français' : VERBS[status] }}
        onToggle={() => {}}
        onExplore={() => {}}
      />
    );

    test('la langue choisie se nomme, en cours puis traduite, une fois', () => {
      const container = mount(picked());
      render(picked({ chosen: 'de', status: 'pending' }));
      expect(saidIn(container)).toBe('Traduction en cours…');
      render(picked({ chosen: 'de', translated: true }));
      expect(saidIn(container)).toBe('Traduit en allemand');
    });

    test('d’une traduction à une autre, la nouvelle langue se dit', () => {
      const container = mount(picked({ chosen: 'fr', translated: true, said: 'Traduit en français' }));
      expect(saidIn(container)).toBe('');
      render(picked({ chosen: 'de', translated: true }));
      expect(saidIn(container)).toBe('Traduit en allemand');
    });

    test('l’original rechoisi se dit', () => {
      const container = mount(picked({ chosen: 'de', translated: true }));
      render(picked({ chosen: 'es' }));
      expect(saidIn(container)).toBe('Original affiché');
    });

    test('la feuille refermée sans choix ne promet rien : ce qui change ensuite tout seul se tait', () => {
      const container = mount(picked());
      act(() => void container.querySelector('button')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
      render(picked({ translated: true }));
      expect(saidIn(container)).toBe('');
    });

    test('un choix oublié (changement de compte) n’est pas un geste', () => {
      const container = mount(picked({ chosen: 'de', translated: true }));
      render(picked());
      expect(saidIn(container)).toBe('');
    });
  });
});

describe('MeeshyTranslationMark — sa langue (#26430)', () => {
  test('la marque dit ses mots dans la langue de l’interface, même posée sous un texte d’une autre langue', () => {
    const container = mount(<MeeshyTranslationMark lang="fr" isShowingOriginal onToggle={() => {}} words={WORDS} />);
    const mark = container.querySelector('[data-kit-translation-mark]');
    expect(mark?.getAttribute('lang')).toBe('fr');
    expect(mark?.querySelector('button')?.closest('[lang]')).toBe(mark);
    expect(mark?.querySelector('[role="status"]')?.closest('[lang]')).toBe(mark);
  });
});

describe('MeeshyTranslationMark — l’encre de chaque état tient 4,5:1, mesuré sur les jetons (#26426)', () => {
  const { light, dark } = loadIosSchemes();
  const aliases = Object.fromEntries([...readFileSync(IOS_ALIAS_PATH, 'utf8').matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((match) => [match[1], (match[2] ?? '').trim()]));
  const sheet = readFileSync(fileURLToPath(new URL('../../styles/kit-translation-mark.css', import.meta.url)), 'utf8');
  type Rgba = ReturnType<typeof resolveColor>;
  const over = (top: Rgba, bottom: Rgba): Rgba => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
  const declared = (selector: string): string => {
    const rule = new RegExp(`${selector.replace(/[.*+?^$()|[\]\\]/g, '\\$&')}\\s*\\{[^}]*?\\bcolor:\\s*([^;]+);`).exec(sheet);
    if (rule?.[1] === undefined) throw new Error(`encre introuvable pour ${selector}`);
    return rule[1].trim();
  };
  const SCHEMES = {
    clair: { ...aliases, ...light, '--color-error': readTokens('light.css')['--color-danger'] ?? '' },
    sombre: { ...aliases, ...dark, '--color-error': readTokens('dark.css')['--color-danger'] ?? '' },
  };
  const WORST_TINT: Readonly<Record<keyof typeof SCHEMES, string>> = { clair: 'black', sombre: 'white' };

  for (const [scheme, vars] of Object.entries(SCHEMES) as readonly [keyof typeof SCHEMES, Record<string, string>][]) {
    const surfaceOf = (token: string) => resolveColor(vars[token] ?? '', vars);
    const tintOf = (color: string): Rgba => ({ ...resolveColor(color, vars), a: Number((vars['--ios-bubble-other-opacity'] ?? '').replace('%', '')) / 100 });
    const page = surfaceOf('--ios-surface');
    const grounds = {
      'la page': page,
      'la carte du fil': surfaceOf('--ios-surface-card'),
      'une bulle reçue à la couleur de la marque': over(tintOf('var(--ios-indigo-500)'), page),
    };
    const contrastOf = (selector: string, ground: Rgba): number => wcagContrastRatio(over(resolveColor(declared(selector), vars), ground), ground);

    for (const [name, ground] of Object.entries(grounds)) {
      test(`${scheme}, sur ${name} : en cours, en attente et indisponible à l’encre entière, « Réessayer » à l’encre d’erreur`, () => {
        expect(contrastOf(".kit-translation__toggle[data-tone='ink']", ground)).toBeGreaterThanOrEqual(4.5);
        expect(contrastOf(".kit-translation__toggle[data-tone='error']", ground)).toBeGreaterThanOrEqual(4.5);
      });
    }

    test(`${scheme} : l’encre entière tient encore sur la bulle reçue la plus défavorable, là où un demi-effacement tombait sous 4,5:1`, () => {
      const worst = over(tintOf(WORST_TINT[scheme]), page);
      const ink = resolveColor(declared(".kit-translation__toggle[data-tone='ink']"), vars);
      expect(wcagContrastRatio(over(ink, worst), worst)).toBeGreaterThanOrEqual(4.5);
      const accent = resolveColor('var(--color-ios-brand)', vars);
      expect(wcagContrastRatio(over({ ...accent, a: 0.5 }, page), page)).toBeLessThan(4.5);
    });
  }

  test('la feuille ne déclare plus d’opacité d’attente', () => {
    expect(sheet).not.toContain('--kit-translation-toggle-opacity');
  });
});

describe('MeeshyTranslationMark — ce qu’elle dit ne sort pas d’elle (#26426)', () => {
  const sheet = readFileSync(fileURLToPath(new URL('../../styles/kit-translation-mark.css', import.meta.url)), 'utf8');
  const rootRule = /\.kit-translation\s*\{([^}]*)\}/.exec(sheet)?.[1] ?? '';

  for (const density of ['line', 'legend'] as const)
    test(`${density} : la région d’annonce, posée hors flux, a la marque pour bloc conteneur — elle défile avec son hôte au lieu d’allonger le cadre de l’écran`, () => {
      const container = mount(<MeeshyTranslationMark density={density} caption={<span>Le tram 28</span>} isShowingOriginal onToggle={() => {}} words={WORDS} />);
      const said = container.querySelector('[role="status"]');
      expect(said?.classList.contains('sr-only')).toBe(true);
      expect(said?.parentElement).toBe(container.querySelector('[data-kit-translation-mark]'));
      expect(rootRule).toMatch(/\bposition:\s*relative;/);
    });
});

describe('MeeshyTranslationMark — pureté', () => {
  test('aucun type du domaine, aucun code de langue, aucun résolveur du Prisme, aucun flou', () => {
    for (const file of ['./meeshy-translation-mark.tsx', './meeshy-translation-mark-recipe.ts']) {
      const text = readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');
      expect(text).not.toMatch(/@meeshy\/shared|@\/stores|@\/lib\/api|resolvePrism|resolveUserLanguage|backdrop-filter|box-shadow/);
    }
  });
});

describe('MeeshyTranslationMark — revue : une bascule dont le libellé change ne se dit pas « enfoncée »', () => {
  test('légende touchable : nommée par le verbe, sans aria-pressed qui contredirait le libellé', () => {
    const container = mount(<MeeshyTranslationMark density="legend" caption={<span>Le tram 28</span>} isShowingOriginal onToggle={() => {}} words={WORDS} />);
    const legend = container.querySelector('button[data-kit-translation-legend]');
    expect(legend?.getAttribute('aria-label')).toBe('Voir la traduction');
    expect(legend?.hasAttribute('aria-pressed')).toBe(false);
  });
});
