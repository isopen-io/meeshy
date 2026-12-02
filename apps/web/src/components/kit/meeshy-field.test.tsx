import { afterEach, describe, expect, test } from 'bun:test';
import { kitMount } from '@/test-support/kit-mount';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';

import { MeeshyField, type MeeshyFieldProps, type MeeshyFieldWords } from './meeshy-field';
import { MeeshyGlassScope } from './meeshy-glass-tone';

const { mount, render, act } = kitMount();

const WORDS: MeeshyFieldWords = {
  clear: 'Effacer',
  busy: 'En cours',
  limitReached: 'Limite de caractères atteinte',
  spokenCount: (count, limit) => `${count} caractères sur ${limit}`,
};

const field = (overrides: Partial<MeeshyFieldProps> = {}): MeeshyFieldProps => ({
  label: 'Recherche',
  text: '',
  words: WORDS,
  onChange: () => undefined,
  ...overrides,
});

const recordHaptics = (): HapticCue[] => {
  const cues: HapticCue[] = [];
  installHapticsDriver({ cue: (name) => { cues.push(name); return true; }, pattern: () => true });
  return cues;
};

afterEach(() => installHapticsDriver(null));

const shownClear = (container: HTMLElement): HTMLButtonElement | null =>
  container.querySelector<HTMLButtonElement>('[data-kit-clear][data-shown="true"]');

const shownCounter = (container: HTMLElement): Element | null => container.querySelector('[data-kit-counter][data-shown="true"]');

const typeInto = (input: HTMLInputElement | HTMLTextAreaElement, value: string): void => {
  act(() => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

const press = (element: Element, key: string): void => {
  act(() => {
    if (element instanceof HTMLElement) element.focus();
  });
  act(() => {
    element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
};

const control = (container: HTMLElement): HTMLInputElement => {
  const found = container.querySelector<HTMLInputElement>('[data-kit-field-input]');
  if (found === null) throw new Error('pas de saisie');
  return found;
};

describe('MeeshyField, le rendu', () => {
  test('le nom accessible est le libellé, jamais l’invite seule', () => {
    const container = mount(<MeeshyField {...field({ prompt: 'Rechercher' })} />);
    expect(control(container).getAttribute('aria-label')).toBe('Recherche');
  });

  test('search : rôle searchbox, touche Rechercher, invite visible champ vide', () => {
    const container = mount(<MeeshyField {...field({ input: 'search', prompt: 'Rechercher' })} />);
    expect(control(container).getAttribute('role')).toBe('searchbox');
    expect(control(container).getAttribute('enterkeyhint')).toBe('search');
    expect(control(container).getAttribute('placeholder')).toBe('Rechercher');
  });

  test('l’invite disparaît dès qu’il y a du texte ou une légende', () => {
    const withText = mount(<MeeshyField {...field({ prompt: 'Rechercher', text: 'a' })} />);
    expect(control(withText).getAttribute('placeholder')).toBe(null);
    const withCaption = mount(<MeeshyField {...field({ prompt: 'Rechercher', caption: 'Ta légende' })} />);
    expect(control(withCaption).getAttribute('placeholder')).toBe(null);
  });

  test('paragraph : un textarea de 3 lignes', () => {
    const container = mount(<MeeshyField {...field({ input: 'paragraph' })} />);
    const area = container.querySelector('textarea');
    expect(area?.getAttribute('rows')).toBe('3');
  });

  test('la croix n’existe que dans search, avec du texte', () => {
    const container = mount(<MeeshyField {...field({ input: 'search', text: 'a' })} />);
    expect(shownClear(container)?.getAttribute('aria-label')).toBe('Effacer');
    const token = mount(<MeeshyField {...field({ input: 'token', text: 'a' })} />);
    expect(token.querySelector('[data-kit-clear]')).toBe(null);
    expect(token.querySelector('[data-kit-cell]')).toBe(null);
  });

  test('search vide : la cellule de la croix est réservée, la croix ni vue, ni dite, ni atteinte au clavier', () => {
    const container = mount(<MeeshyField {...field({ input: 'search', text: '' })} />);
    const hidden = container.querySelector<HTMLButtonElement>('[data-kit-clear]');
    expect(container.querySelector('[data-kit-cell]')).not.toBe(null);
    expect(shownClear(container)).toBe(null);
    expect(hidden?.getAttribute('aria-hidden')).toBe('true');
    expect(hidden?.tabIndex).toBe(-1);
  });

  test('la croix apparaît à la frappe sans changer la mise en page : la même cellule la porte', () => {
    const container = mount(<MeeshyField {...field({ input: 'search', text: '' })} />);
    const cell = container.querySelector('[data-kit-cell]');
    typeInto(control(container), 'a');
    expect(container.querySelector('[data-kit-cell]')).toBe(cell);
    expect(shownClear(container)).not.toBe(null);
  });

  test('occupé : la roue remplace la croix', () => {
    const container = mount(<MeeshyField {...field({ input: 'search', text: 'a', isBusy: true })} />);
    expect(shownClear(container)).toBe(null);
    expect(container.querySelector('[data-kit-busy]')?.getAttribute('aria-label')).toBe('En cours');
  });

  test('le compteur en ligne se lit en phrase et en chiffres, et n’existe qu’avec une limite', () => {
    const container = mount(<MeeshyField {...field({ input: 'sentence', text: 'abcde', limit: 60 })} />);
    expect(shownCounter(container)?.querySelector('[aria-hidden="true"]')?.textContent).toBe('5 / 60');
    expect(shownCounter(container)?.querySelector('[aria-hidden="true"]')?.getAttribute('dir')).toBe('ltr');
    expect(container.querySelector('[data-kit-counter-spoken]')?.textContent).toBe('5 caractères sur 60');
    const none = mount(<MeeshyField {...field({ input: 'sentence', text: 'abcde' })} />);
    expect(none.querySelector('[data-kit-counter]')).toBe(null);
  });

  test('le compteur est réservé mais muet tant que le champ est vide, et ne décrit pas la saisie', () => {
    const container = mount(<MeeshyField {...field({ input: 'sentence', text: '', limit: 60 })} />);
    expect(shownCounter(container)).toBe(null);
    expect(container.querySelector('[data-kit-counter]')?.getAttribute('aria-hidden')).toBe('true');
    expect(control(container).getAttribute('aria-describedby')).toBe(null);
  });

  test('hosted : le champ ne dessine aucun compteur', () => {
    const container = mount(<MeeshyField {...field({ input: 'paragraph', text: 'abc', limit: 1000, counter: 'hosted' })} />);
    expect(container.querySelector('[data-kit-counter]')).toBe(null);
  });

  test('désactivé : ni saisie ni croix', () => {
    const container = mount(<MeeshyField {...field({ input: 'search', text: 'a', disabled: true })} />);
    expect(control(container).disabled).toBe(true);
    expect(shownClear(container)).toBe(null);
  });

  test('la légende est une indication : décrit la saisie, masquée elle-même au lecteur', () => {
    const container = mount(<MeeshyField {...field({ input: 'paragraph', caption: 'Décrire l’image' })} />);
    const area = container.querySelector('textarea');
    const caption = container.querySelector('[data-kit-caption]');
    expect(caption?.getAttribute('aria-hidden')).toBe('true');
    expect(area?.getAttribute('aria-describedby')).toBe(caption?.id ?? 'absent');
  });

  test('numeric avec onStep : réglable (spinbutton), la valeur dite est le texte, de gauche à droite', () => {
    const container = mount(<MeeshyField {...field({ input: 'numeric', text: '0:02', onStep: () => undefined })} />);
    expect(control(container).getAttribute('role')).toBe('spinbutton');
    expect(control(container).getAttribute('aria-valuetext')).toBe('0:02');
    expect(control(container).getAttribute('dir')).toBe('ltr');
    const plain = mount(<MeeshyField {...field({ input: 'numeric', text: '0:02' })} />);
    expect(control(plain).getAttribute('role')).toBe(null);
  });

  test('les autres saisies suivent la direction du texte tapé', () => {
    const container = mount(<MeeshyField {...field({ input: 'sentence' })} />);
    expect(control(container).getAttribute('dir')).toBe('auto');
  });

  test('le ton vient de l’hôte (K01) quand le champ n’en dit pas', () => {
    const container = mount(
      <MeeshyGlassScope tone="onLight">
        <MeeshyField {...field()} />
      </MeeshyGlassScope>,
    );
    expect(container.querySelector('[data-kit-field]')?.getAttribute('data-kit-ink')).toBe('onLight');
    const theme = mount(
      <MeeshyGlassScope tone="theme">
        <MeeshyField {...field()} />
      </MeeshyGlassScope>,
    );
    expect(theme.querySelector('[data-kit-field]')?.getAttribute('data-kit-ink')).toBe('themeInk');
  });

  test('ni tête ni trailing absents ne prennent de cellule ; trailing vit au bord de fin', () => {
    const bare = mount(<MeeshyField {...field({ input: 'token' })} />);
    expect(bare.querySelector('.kit-field-lead')).toBe(null);
    expect(bare.querySelector('.kit-field-trailing')).toBe(null);
    const withTrailing = mount(<MeeshyField {...field({ input: 'token', trailing: <button type="button">FR</button> })} />);
    expect(withTrailing.querySelector('.kit-field-trailing button')?.textContent).toBe('FR');
  });

  test('inputRef reçoit la saisie et data pose les sondes sur la racine', () => {
    const seen: (HTMLInputElement | HTMLTextAreaElement | null)[] = [];
    const container = mount(<MeeshyField {...field({ inputRef: (node) => seen.push(node), data: { probe: 'k08' } })} />);
    expect(seen[0]).toBe(control(container));
    expect(container.querySelector('[data-kit-field]')?.getAttribute('data-probe')).toBe('k08');
  });
});

describe('MeeshyField, la saisie', () => {
  test('onChange part à chaque frappe', () => {
    const seen: string[] = [];
    const container = mount(<MeeshyField {...field({ onChange: (value) => seen.push(value) })} />);
    typeInto(control(container), 'a');
    typeInto(control(container), 'ab');
    expect(seen).toEqual(['a', 'ab']);
  });

  test('au-delà du plafond, le texte est coupé et l’annonce part une fois', () => {
    const seen: string[] = [];
    let reached = 0;
    const container = mount(
      <MeeshyField {...field({ limit: 4, onChange: (value) => seen.push(value), onLimitReached: () => { reached += 1; } })} />,
    );
    typeInto(control(container), 'abcdef');
    expect(seen).toEqual(['abcd']);
    expect(control(container).value).toBe('abcd');
    expect(reached).toBe(1);
  });

  test('Entrée valide : onSubmit puis onCommit, une seule fois par valeur changée', () => {
    const events: string[] = [];
    const container = mount(
      <MeeshyField {...field({ onChange: () => undefined, onSubmit: (value) => events.push(`submit:${value}`), onCommit: (value) => events.push(`commit:${value}`) })} />,
    );
    typeInto(control(container), 'abc');
    press(control(container), 'Enter');
    press(control(container), 'Enter');
    expect(events).toEqual(['submit:abc', 'commit:abc', 'submit:abc']);
  });

  test('paragraph : Entrée est une ligne de plus, pas une validation', () => {
    const events: string[] = [];
    const container = mount(<MeeshyField {...field({ input: 'paragraph', onSubmit: () => events.push('submit') })} />);
    press(container.querySelector('textarea') as HTMLTextAreaElement, 'Enter');
    expect(events).toEqual([]);
  });

  test('la croix vide le texte, rappelle onChange(""), garde le focus et joue un light', () => {
    const seen: string[] = [];
    const cues = recordHaptics();
    const container = mount(<MeeshyField {...field({ input: 'search', text: 'abc', onChange: (value) => seen.push(value) })} />);
    act(() => {
      shownClear(container)?.click();
    });
    expect(seen).toEqual(['']);
    expect(control(container).value).toBe('');
    expect(document.activeElement).toBe(control(container));
    expect(cues).toEqual(['light']);
  });

  test('au plafond : un warning, jamais à la frappe ; rien avec haptic none', () => {
    const cues = recordHaptics();
    const container = mount(<MeeshyField {...field({ limit: 4 })} />);
    typeInto(control(container), 'ab');
    typeInto(control(container), 'abcd');
    expect(cues).toEqual(['warning']);
    const quiet = recordHaptics();
    const silent = mount(<MeeshyField {...field({ limit: 4, haptic: 'none' })} />);
    typeInto(control(silent), 'abcd');
    expect(quiet).toEqual([]);
  });

  test('Échap dans search efface et garde l’événement pour lui ; champ vide, la feuille le reçoit', () => {
    const reached: string[] = [];
    const listen = (event: KeyboardEvent): void => {
      reached.push(event.key);
    };
    document.addEventListener('keydown', listen);
    const container = mount(<MeeshyField {...field({ input: 'search', text: 'abc' })} />);
    press(control(container), 'Escape');
    expect(control(container).value).toBe('');
    expect(reached).toEqual([]);
    press(control(container), 'Escape');
    expect(reached).toEqual(['Escape']);
    document.removeEventListener('keydown', listen);
  });

  test('Entrée pendant une composition du clavier ne valide rien', () => {
    const events: string[] = [];
    const container = mount(<MeeshyField {...field({ onSubmit: (value) => events.push(value) })} />);
    act(() => {
      control(container).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }));
    });
    expect(events).toEqual([]);
  });

  test('un text venu de l’hôte après montage remplace le brouillon sans rappeler onChange', () => {
    const seen: string[] = [];
    const container = mount(<MeeshyField {...field({ text: 'abc', onChange: (value) => seen.push(value) })} />);
    render(<MeeshyField {...field({ text: 'xyz', onChange: (value) => seen.push(value) })} />);
    expect(control(container).value).toBe('xyz');
    expect(seen).toEqual([]);
  });

  test('perte de focus et démontage committent une fois la valeur changée', () => {
    const commits: string[] = [];
    const container = mount(<MeeshyField {...field({ onCommit: (value) => commits.push(value) })} />);
    typeInto(control(container), 'abc');
    act(() => {
      control(container).focus();
    });
    act(() => {
      control(container).blur();
    });
    typeInto(control(container), 'abcd');
    render(<span />);
    expect(commits).toEqual(['abc', 'abcd']);
  });

  test('numeric : flèche haut et bas émettent onStep(+1) et onStep(-1)', () => {
    const steps: number[] = [];
    const container = mount(<MeeshyField {...field({ input: 'numeric', text: '2', onStep: (delta) => steps.push(delta) })} />);
    press(control(container), 'ArrowUp');
    press(control(container), 'ArrowDown');
    expect(steps).toEqual([1, -1]);
  });

  test('un text venu de l’hôte remplace le brouillon', () => {
    const container = mount(<MeeshyField {...field({ text: 'abc' })} />);
    expect(control(container).value).toBe('abc');
  });
});

describe('MeeshyField, la fiche de contrat', () => {
  test('la boîte porte son entrée et son ton ; l’encre suit le ton', () => {
    const container = mount(<MeeshyField {...field({ input: 'search', text: 'a', tone: 'onLight' })} />);
    expect(container.querySelector('[data-kit-box]')?.getAttribute('data-kit-input')).toBe('search');
    expect(container.querySelector('[data-kit-field]')?.getAttribute('data-kit-ink')).toBe('onLight');
  });

  test('toucher la boîte, hors croix, donne le focus à la saisie', () => {
    const container = mount(<MeeshyField {...field({ input: 'token' })} />);
    const box = container.querySelector<HTMLElement>('[data-kit-box]');
    act(() => {
      box?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(control(container));
  });
});
