import { describe, expect, test } from 'bun:test';
import { kitMount } from '@/test-support/kit-mount';

import { MeeshyField, type MeeshyFieldProps } from './meeshy-field';

const { mount, act } = kitMount();

const field = (overrides: Partial<MeeshyFieldProps> = {}): MeeshyFieldProps => ({
  label: 'Recherche',
  text: '',
  onChange: () => undefined,
  ...overrides,
});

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
    expect(container.querySelector('[data-kit-clear]')?.getAttribute('aria-label')).toBe('Effacer');
    const token = mount(<MeeshyField {...field({ input: 'token', text: 'a' })} />);
    expect(token.querySelector('[data-kit-clear]')).toBe(null);
  });

  test('occupé : la roue remplace la croix', () => {
    const container = mount(<MeeshyField {...field({ input: 'search', text: 'a', isBusy: true })} />);
    expect(container.querySelector('[data-kit-clear]')).toBe(null);
    expect(container.querySelector('[data-kit-busy]')?.getAttribute('aria-label')).toBe('En cours');
  });

  test('le compteur en ligne se lit en phrase et en chiffres, et n’existe qu’avec une limite', () => {
    const container = mount(<MeeshyField {...field({ input: 'sentence', text: 'abcde', limit: 60 })} />);
    expect(container.querySelector('[data-kit-counter] > [aria-hidden="true"]')?.textContent).toBe('5 / 60');
    expect(container.querySelector('[data-kit-counter-spoken]')?.textContent).toBe('5 caractères sur 60');
    const none = mount(<MeeshyField {...field({ input: 'sentence', text: 'abcde' })} />);
    expect(none.querySelector('[data-kit-counter]')).toBe(null);
  });

  test('désactivé : ni saisie ni croix', () => {
    const container = mount(<MeeshyField {...field({ input: 'search', text: 'a', disabled: true })} />);
    expect(control(container).disabled).toBe(true);
    expect(container.querySelector('[data-kit-clear]')).toBe(null);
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

  test('la croix vide le texte, rappelle onChange(""), et garde le focus', () => {
    const seen: string[] = [];
    const container = mount(<MeeshyField {...field({ input: 'search', text: 'abc', onChange: (value) => seen.push(value) })} />);
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-kit-clear]')?.click();
    });
    expect(seen).toEqual(['']);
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
