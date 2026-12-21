import { act } from 'react';
import { describe, expect, test } from 'bun:test';

import { addDoor, flush, harness, image, mount, registerStudioBench, selectFile, typeText } from '@/test-support/story-studio-bench';
import { isolateInterfaceLanguage } from '@/test-support/interface-language-isolation';

isolateInterfaceLanguage();
registerStudioBench();

const click = (element: Element | null) => {
  if (element === null) throw new Error('élément absent');
  act(() => (element as HTMLElement).click());
};

const classes = (element: Element | null): readonly string[] => (element?.getAttribute('class') ?? '').split(/\s+/);

const discOf = (control: Element): Element | null => (control.classList.contains('kit-btn') ? control : control.querySelector('.kit-btn'));

const roundControls = (el: ParentNode): readonly Element[] => [
  ...el.querySelectorAll('[data-story-studio-top] a, [data-story-studio-top] button:not([role="menuitem"])'),
  ...el.querySelectorAll('[data-story-tile]'),
  ...el.querySelectorAll('[data-story-animated]'),
];

describe('les boutons ronds du studio sont le verre du kit', () => {
  test('barre haute, rails et bascules : chaque disque est un bouton du kit, sans aplat ni blanc écrits à la main, et répond à l’appui', async () => {
    const el = mount(harness({}).deps);
    selectFile(el, 'visual', image());
    await flush(() => el.querySelector('[data-story-option="frame"]') !== null);
    typeText(el, 'Bonjour');
    click(el.querySelector('[data-story-option="edit:exit"]'));
    const controls = roundControls(el);
    expect(controls.length).toBeGreaterThan(5);
    for (const control of controls) {
      expect(discOf(control)).not.toBeNull();
      expect(classes(control)).toContain('btn-press');
      expect(classes(control).some((token) => token.startsWith('bg-['))).toBe(false);
      expect(classes(control)).not.toContain('active:opacity-80');
    }
  });

  test('une bascule enfoncée prend l’état actif du kit : Cadre ouvert, porte Ajouter ouverte, éclair allumé', async () => {
    const el = mount(harness({}).deps);
    click(addDoor(el));
    expect(addDoor(el)?.getAttribute('aria-pressed')).toBe('true');
    expect(discOf(addDoor(el)!)?.getAttribute('data-kit-btn-kind')).toBe('active');
    click(addDoor(el));
    selectFile(el, 'visual', image());
    await flush(() => el.querySelector('[data-story-option="frame"]') !== null);
    click(el.querySelector('[data-story-option="frame"]'));
    await flush(() => el.querySelector('[data-story-frame-panel]') !== null);
    const frame = el.querySelector('[data-story-option="frame"]')!;
    expect(frame.getAttribute('aria-pressed')).toBe('true');
    expect(discOf(frame)?.getAttribute('data-kit-btn-kind')).toBe('active');
  });

  test('l’éclair rebondit quand il s’allume, et seulement alors', async () => {
    const el = mount(harness({}).deps);
    typeText(el, 'Bonjour');
    click(el.querySelector('[data-story-option="edit:exit"]'));
    const bolt = () => el.querySelector('[data-story-animated]');
    expect(classes(bolt())).not.toContain('studio-rebound');
    click(bolt());
    await flush(() => el.querySelector('[data-story-timeline]') !== null);
    expect(classes(bolt())).toContain('studio-rebound');
    click(bolt());
    expect(classes(bolt())).not.toContain('studio-rebound');
  });

  test('le son de la scène se coupe par un disque du kit posé sur le média, sans peinture écrite à la main', async () => {
    const el = mount(harness({}).deps);
    selectFile(el, 'sound', new File([new Uint8Array([1, 2, 3])], 'son.m4a', { type: 'audio/mp4' }));
    await flush(() => el.querySelector('[data-story-studio-sound-toggle]') !== null);
    const toggle = el.querySelector('[data-story-studio-sound-toggle]')!;
    expect(toggle.classList.contains('kit-btn')).toBe(true);
    expect(toggle.getAttribute('data-glass-tone')).toBe('deep');
    expect(classes(toggle)).toContain('btn-press');
    expect(toggle.getAttribute('style') ?? '').not.toContain('rgba(');
  });
});
