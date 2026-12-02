import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { kitMount } from '@/test-support/kit-mount';

import { MeeshyColorDots, type MeeshyColorDot } from './meeshy-color-dots';
import { MeeshyGlassScope } from './meeshy-glass-tone';

const { mount, render, act } = kitMount();

const recordHaptics = (): HapticCue[] => {
  const played: HapticCue[] = [];
  installHapticsDriver({
    cue: (name) => {
      played.push(name);
      return true;
    },
    pattern: () => true,
  });
  return played;
};

afterEach(() => installHapticsDriver(null));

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

describe('MeeshyColorDots — le retour au toucher', () => {
  test('un seul impact léger par choix, aucun avec « none », aucun désactivé', () => {
    const played = recordHaptics();
    const light = mount(<MeeshyColorDots dots={dots} selection="a" label="Couleur" onSelect={() => {}} />);
    act(() => dot(light, 'b').click());
    expect(played).toEqual(['light']);
    const silent = mount(<MeeshyColorDots dots={dots} selection="a" label="Couleur" haptic="none" onSelect={() => {}} />);
    act(() => dot(silent, 'b').click());
    const off = mount(<MeeshyColorDots dots={dots} selection="a" label="Couleur" disabled onSelect={() => {}} />);
    act(() => dot(off, 'b').click());
    expect(played).toEqual(['light']);
  });

  test('le doigt posé ne choisit rien ; le pré-cercle forcé ne marque que sa pastille', () => {
    const picked: string[] = [];
    const container = mount(<MeeshyColorDots dots={dots} selection="a" label="Couleur" pressedDot="c" onSelect={(id) => picked.push(id)} />);
    act(() => dot(container, 'b').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    expect(picked).toEqual([]);
    expect(['a', 'b', 'c'].map((id) => dot(container, id).hasAttribute('data-pressed'))).toEqual([false, false, true]);
  });

  test('le cercle se dessine en CSS : aucun style posé sur lui par pastille', () => {
    const container = mount(<MeeshyColorDots dots={dots} selection="a" label="Couleur" onSelect={() => {}} />);
    expect([...container.querySelectorAll('.kit-color-dots__ring')].map((ring) => ring.getAttribute('style'))).toEqual([null, null, null]);
  });
});

describe('MeeshyColorDots — le ton de l’hôte', () => {
  test('sans ton donné, il prend celui de K01 ; un ton donné l’emporte', () => {
    const hosted = mount(
      <MeeshyGlassScope tone="theme">
        <MeeshyColorDots dots={dots} selection="a" label="Couleur" onSelect={() => {}} />
      </MeeshyGlassScope>,
    );
    expect(hosted.querySelector('.kit-color-dots')?.getAttribute('data-ink')).toBe('theme');
    const forced = mount(
      <MeeshyGlassScope tone="theme">
        <MeeshyColorDots dots={dots} selection="a" label="Couleur" tone="deep" onSelect={() => {}} />
      </MeeshyGlassScope>,
    );
    expect(forced.querySelector('.kit-color-dots')?.getAttribute('data-ink')).toBe('media');
    const open = mount(<MeeshyColorDots dots={dots} selection="a" label="Couleur" onSelect={() => {}} />);
    expect(open.querySelector('.kit-color-dots')?.getAttribute('data-ink')).toBe('media');
  });
});

describe('MeeshyColorDots — clavier, suite', () => {
  test('en RTL la flèche droite recule et choisit', () => {
    const picked: string[] = [];
    const container = mount(
      <div dir="rtl">
        <MeeshyColorDots dots={dots} selection="b" label="Couleur" onSelect={(id) => picked.push(id)} />
      </div>,
    );
    key(container, 'b', 'ArrowRight');
    key(container, 'b', 'ArrowLeft');
    expect(picked).toEqual(['a', 'c']);
  });

  test('Espace et Entrée restent au bouton natif : le groupe ne les retient pas', () => {
    const container = mount(<MeeshyColorDots dots={dots} selection="a" label="Couleur" onSelect={() => {}} />);
    const events = [' ', 'Enter'].map((name) => new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    act(() => events.forEach((event) => dot(container, 'b').dispatchEvent(event)));
    expect(events.map((event) => event.defaultPrevented)).toEqual([false, false]);
    expect(dot(container, 'b').tagName).toBe('BUTTON');
    expect(dot(container, 'b').getAttribute('type')).toBe('button');
  });
});

describe('MeeshyColorDots — la ligne qui défile', () => {
  const recordScrolls = (): { readonly calls: string[]; readonly restore: () => void } => {
    const calls: string[] = [];
    const proto = HTMLElement.prototype as unknown as { scrollBy?: unknown; scrollIntoView?: unknown };
    const saved = { scrollBy: proto.scrollBy, scrollIntoView: proto.scrollIntoView };
    proto.scrollBy = function scrollBy(this: HTMLElement, options: ScrollToOptions) {
      calls.push(`${this.className}:${options.behavior ?? ''}`);
    };
    proto.scrollIntoView = () => calls.push('scrollIntoView');
    return {
      calls,
      restore: () => {
        proto.scrollBy = saved.scrollBy;
        proto.scrollIntoView = saved.scrollIntoView;
      },
    };
  };

  test('elle se cale sur la courante sans animation à l’apparition, avec ensuite, sans faire défiler la page', () => {
    const probe = recordScrolls();
    try {
      mount(<MeeshyColorDots dots={dots} selection="b" label="Couleur" layout="row" onSelect={() => {}} />);
      render(<MeeshyColorDots dots={dots} selection="c" label="Couleur" layout="row" onSelect={() => {}} />);
      expect(probe.calls).toEqual(['kit-color-dots__scroll:auto', 'kit-color-dots__scroll:smooth']);
    } finally {
      probe.restore();
    }
  });

  test('en « wrap », rien ne défile', () => {
    const probe = recordScrolls();
    try {
      mount(<MeeshyColorDots dots={dots} selection="b" label="Couleur" onSelect={() => {}} />);
      expect(probe.calls).toEqual([]);
    } finally {
      probe.restore();
    }
  });
});

describe('MeeshyColorDots — l’emplacement d’action, dans le flux', () => {
  test('« trailing » suit la dernière pastille dans le même flux, dans sa cellule ; absent, aucune cellule', () => {
    const container = mount(<MeeshyColorDots dots={dots} selection="a" label="Couleur" trailing={<button type="button" data-testid="hasard" aria-label="Aléatoire" />} onSelect={() => {}} />);
    const cell = container.querySelector('.kit-color-dots__trailing');
    expect(cell?.previousElementSibling?.getAttribute('role')).toBe('radiogroup');
    expect(cell?.parentElement?.classList.contains('kit-color-dots__scroll')).toBe(true);
    const bare = mount(<MeeshyColorDots dots={dots} selection="a" label="Couleur" onSelect={() => {}} />);
    expect(bare.querySelector('.kit-color-dots__trailing')).toBeNull();
  });
});

describe('MeeshyColorDots — gardes de source', () => {
  const read = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
  const files = ['./meeshy-color-dots.tsx', './meeshy-color-dots-recipe.ts', './catalog/k07.tsx', '../../styles/kit-color-dots.css'];

  test('ni verre ni flou dans les fichiers de K07', () => {
    for (const file of files) {
      expect(read(file)).not.toMatch(/backdrop-filter|glassEffect|adaptiveGlass|className="glass|\.glass[-\s{]/);
    }
  });

  test('aucun code de couleur dans la vue, la feuille ni le catalogue', () => {
    for (const file of ['./meeshy-color-dots.tsx', './catalog/k07.tsx', '../../styles/kit-color-dots.css']) {
      expect(read(file)).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
    }
  });

  test('la feuille : survol au seul pointeur, filet accru en contraste élevé, aucun ressort en mouvement réduit', () => {
    const css = read('../../styles/kit-color-dots.css');
    expect(css).toContain('@media (hover: hover)');
    expect(css).toContain('@media (prefers-contrast: more)');
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[^}]*\{[^}]*transition: none/);
  });
});
