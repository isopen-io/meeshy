import { describe, expect, test } from 'bun:test';

import { kitMount } from '@/test-support/kit-mount';

import { MeeshyColorDots, type MeeshyColorDot } from './meeshy-color-dots';

const { mount, act } = kitMount();

const dots: readonly MeeshyColorDot[] = [
  { id: 'a', fill: { solid: '#ff2e63' }, name: 'Rose' },
  { id: 'b', fill: { solid: '#08d9d6' } },
  { id: 'c', fill: { gradient: ['#ffd319', '#ff2975'] } },
];
const dot = (container: HTMLElement, id: string): HTMLElement => container.querySelector(`[data-kit-color-id="${id}"]`) as HTMLElement;
const key = (container: HTMLElement, id: string, name: string): void => {
  act(() => dot(container, id).dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })));
};

describe('MeeshyColorDots — un seul choix, cerclé', () => {
  test('un groupe radio nommé, une pastille par couleur, une seule cochée', () => {
    const container = mount(<MeeshyColorDots dots={dots} selection="b" label="Couleur du texte" onSelect={() => {}} />);
    expect(container.querySelector('[role="radiogroup"]')?.getAttribute('aria-label')).toBe('Couleur du texte');
    expect(container.querySelectorAll('[role="radio"]').length).toBe(3);
    expect(container.querySelectorAll('[role="radio"][aria-checked="true"]').length).toBe(1);
    expect(dot(container, 'b').getAttribute('aria-checked')).toBe('true');
  });

  test('le cercle n’existe que sur la pastille choisie ; aucun pour null ou un identifiant inconnu', () => {
    const ringed = (selection: string | null): readonly string[] =>
      Array.from(mount(<MeeshyColorDots dots={dots} selection={selection} label="Couleur" onSelect={() => {}} />).querySelectorAll('[data-selected="true"]')).map((node) =>
        node.getAttribute('data-kit-color-id') ?? '',
      );
    expect(ringed('b')).toEqual(['b']);
    expect(ringed(null)).toEqual([]);
    expect(ringed('z')).toEqual([]);
  });

  test('toucher une pastille rend son identifiant ; la courante rappelle aussi', () => {
    const picked: string[] = [];
    const container = mount(<MeeshyColorDots dots={dots} selection="a" label="Couleur" onSelect={(id) => picked.push(id)} />);
    act(() => dot(container, 'c').click());
    act(() => dot(container, 'a').click());
    expect(picked).toEqual(['c', 'a']);
  });

  test('désactivé : aucune action, les pastilles ne prennent pas le focus', () => {
    const picked: string[] = [];
    const container = mount(<MeeshyColorDots dots={dots} selection="a" label="Couleur" disabled onSelect={(id) => picked.push(id)} />);
    act(() => dot(container, 'b').click());
    expect(picked).toEqual([]);
    expect(container.querySelector('[role="radiogroup"]')?.getAttribute('aria-disabled')).toBe('true');
    expect(dot(container, 'b').hasAttribute('disabled')).toBe(true);
  });
});

describe('MeeshyColorDots — le nom dit', () => {
  test('le nom traduit par l’hôte, sinon la position en chiffres ; jamais le code', () => {
    const container = mount(
      <MeeshyColorDots dots={dots} selection="a" label="Couleur" words={{ position: (position, total) => `Couleur ${position} sur ${total}` }} onSelect={() => {}} />,
    );
    expect(dot(container, 'a').getAttribute('aria-label')).toBe('Rose');
    expect(dot(container, 'b').getAttribute('aria-label')).toBe('Couleur 2 sur 3');
    expect(dot(container, 'b').getAttribute('aria-label')).not.toContain('#08d9d6');
  });

  test('un nom vide compte comme absent', () => {
    const container = mount(<MeeshyColorDots dots={[{ id: 'x', fill: { solid: '#000000' }, name: '' }]} selection={null} label="Couleur" onSelect={() => {}} />);
    expect(dot(container, 'x').getAttribute('aria-label')).toBe('1 / 1');
  });
});

describe('MeeshyColorDots — clavier', () => {
  test('un seul arrêt de tabulation : la courante, sinon la première', () => {
    const withSelection = mount(<MeeshyColorDots dots={dots} selection="b" label="Couleur" onSelect={() => {}} />);
    expect([...withSelection.querySelectorAll('[role="radio"]')].map((node) => node.getAttribute('tabindex'))).toEqual(['-1', '0', '-1']);
    const without = mount(<MeeshyColorDots dots={dots} selection={null} label="Couleur" onSelect={() => {}} />);
    expect([...without.querySelectorAll('[role="radio"]')].map((node) => node.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
  });

  test('les flèches déplacent et choisissent ; Début et Fin aussi', () => {
    const picked: string[] = [];
    const container = mount(<MeeshyColorDots dots={dots} selection="a" label="Couleur" onSelect={(id) => picked.push(id)} />);
    key(container, 'a', 'ArrowRight');
    key(container, 'a', 'End');
    key(container, 'c', 'Home');
    expect(picked).toEqual(['b', 'c', 'a']);
  });

  test('une liste vide ne rend rien, pas même le groupe', () => {
    const container = mount(<MeeshyColorDots dots={[]} selection={null} label="Couleur" onSelect={() => {}} />);
    expect(container.querySelector('[role="radiogroup"]')).toBeNull();
    expect(container.textContent).toBe('');
  });
});

describe('MeeshyColorDots — l’emplacement d’action', () => {
  test('« trailing » est posé après le groupe, hors des pastilles choisissables', () => {
    const container = mount(<MeeshyColorDots dots={dots} selection="a" label="Couleur" trailing={<button type="button" data-testid="hasard">Aléatoire</button>} onSelect={() => {}} />);
    const group = container.querySelector('[role="radiogroup"]');
    expect(group?.querySelector('[data-testid="hasard"]')).toBeNull();
    expect(container.querySelector('[data-testid="hasard"]')).not.toBeNull();
  });
});
