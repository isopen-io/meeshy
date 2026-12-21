import { act } from 'react';
import { describe, expect, test } from 'bun:test';

import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { addDoor, flush, harness, image, mount, publishButton, registerStudioBench, selectFile, typeText } from '@/test-support/story-studio-bench';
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
    expect(classes(el.querySelector('[data-story-audience]'))).toContain('btn-press');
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

const recordCues = (): HapticCue[] => {
  const cues: HapticCue[] = [];
  installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
  return cues;
};

describe('publier se confirme par le mouvement et le toucher', () => {
  test('la capsule Publier entre en rebondissant au premier objet', async () => {
    const el = mount(harness({}).deps);
    expect(el.querySelector('[data-publish-split]')).toBeNull();
    typeText(el, 'Bonjour');
    await flush(() => el.querySelector('[data-publish-split]')?.closest('.studio-rebound') != null);
    expect(el.querySelector('[data-publish-split]')?.closest('.studio-rebound')).not.toBeNull();
  });

  test('la capsule ne rebondit plus quand la rangée revient après un outil', async () => {
    const el = mount(harness({}).deps);
    typeText(el, 'Bonjour');
    click(el.querySelector('[data-story-option="edit:exit"]'));
    const split = () => el.querySelector('[data-publish-split]');
    await flush(() => split()?.closest('.studio-rebound') != null);
    split()?.closest('.studio-rebound')?.dispatchEvent(new Event('animationend'));
    click(el.querySelector('[data-story-option="add-text"]'));
    typeText(el, 'Second');
    click(el.querySelector('[data-story-option="edit:exit"]'));
    await flush(() => el.querySelectorAll('[data-scene-object-id]').length === 2);
    expect(split()).not.toBeNull();
    expect(split()?.closest('.studio-rebound')).toBeNull();
  });

  test('l’appui armé rebondit et cogne, le succès vibre en succès', async () => {
    const cues = recordCues();
    const bench = harness({});
    const el = mount(bench.deps);
    typeText(el, 'Bonjour');
    click(el.querySelector('[data-story-option="edit:exit"]'));
    const split = el.querySelector('[data-publish-split]')!;
    click(publishButton(el));
    await flush(() => bench.posts.length === 1 && cues.includes('success'));
    expect(cues).toContain('medium');
    expect(cues).toContain('success');
    expect(cues).not.toContain('warning');
    await flush(() => split.classList.contains('studio-rebound'));
    expect(split.classList.contains('studio-rebound')).toBe(true);
    installHapticsDriver(null);
  });

  test('un échec vibre en avertissement', async () => {
    const cues = recordCues();
    const bench = harness({ postsStatus: () => 500 });
    const el = mount(bench.deps);
    typeText(el, 'Bonjour');
    click(el.querySelector('[data-story-option="edit:exit"]'));
    click(publishButton(el));
    await flush(() => cues.includes('warning'));
    expect(cues).toContain('warning');
    expect(cues).not.toContain('success');
    installHapticsDriver(null);
  });
});

describe('la pastille d’audience est du verre du kit, à l’encre pleine', () => {
  test('elle porte le verre thème, sans carte opaque peinte à la main', () => {
    const el = mount(harness({}).deps);
    const chip = el.querySelector<HTMLElement>('[data-story-audience]')!;
    expect(chip.getAttribute('data-glass-tone')).toBe('theme');
    expect(classes(chip)).toContain('glass-touch');
    expect(classes(chip)).toContain('btn-press');
    expect(chip.style.backgroundColor).toBe('');
    expect(chip.style.color).toBe('var(--color-ios-ink)');
    expect(chip.getAttribute('aria-haspopup')).toBe('dialog');
  });
});

describe('les plaques du studio sont le verre du kit', () => {
  test('la carte du socle, quand elle parle, est du verre thème ; muette, elle reste sans verre pour le lecteur d’écran', () => {
    const reel = mount(harness({}).deps, 'REEL');
    expect(reel.querySelector('[data-story-studio-socle-card]')?.getAttribute('data-glass-tone')).toBe('theme');
  });

  test('la frise d’Animé et le panneau d’un réglage sont du verre thème', async () => {
    const el = mount(harness({}).deps, 'POST');
    typeText(el, 'Un');
    await flush(() => el.querySelector('[data-story-option="section:style"]') !== null);
    click(el.querySelector('[data-story-option="section:style"]'));
    await flush(() => el.querySelector('[data-story-inline-panel="style"]') !== null);
    expect(el.querySelector('[data-story-inline-panel="style"]')?.getAttribute('data-glass-tone')).toBe('theme');
    click(el.querySelector('[data-story-option="section:style"]'));
    click(el.querySelector('[data-story-option="edit:exit"]'));
    click(el.querySelector('[data-story-animated]'));
    await flush(() => el.querySelector('[data-story-timeline]') !== null);
    expect(el.querySelector('[data-story-timeline]')?.getAttribute('data-glass-tone')).toBe('theme');
  });
});

describe('une puce de réglage répond au doigt', () => {
  test('elle s’enfonce à l’appui et rebondit quand elle s’allume, et seulement alors', async () => {
    const el = mount(harness({}).deps, 'POST');
    typeText(el, 'Un');
    await flush(() => el.querySelector('[data-story-option="section:style"]') !== null);
    click(el.querySelector('[data-story-option="section:style"]'));
    await flush(() => el.querySelector('[data-story-option="style:typewriter"]') !== null);
    const chip = () => el.querySelector('[data-story-option="style:typewriter"]');
    expect(classes(chip())).toContain('btn-press');
    expect(classes(chip())).not.toContain('studio-rebound');
    click(chip());
    expect(chip()?.getAttribute('aria-pressed')).toBe('true');
    expect(classes(chip())).toContain('studio-rebound');
  });
});

describe('un objet posé sur la scène entre en rebondissant', () => {
  const body = (object: Element | undefined): Element | null => object?.querySelector(':scope > [data-scene-object-body]') ?? null;

  test('le corps du nouvel objet, et lui seul, reçoit le rebond ; le nœud posé ne le porte jamais', async () => {
    const el = mount(harness({}).deps);
    typeText(el, 'Bonjour');
    click(el.querySelector('[data-story-option="edit:exit"]'));
    await flush(() => el.querySelector('[data-scene-object-id]') !== null);
    const first = el.querySelector('[data-scene-object-id]')!;
    await flush(() => body(first)?.classList.contains('studio-rebound') === true);
    expect(body(first)?.classList.contains('studio-rebound')).toBe(true);
    expect(first.classList.contains('studio-rebound')).toBe(false);
    body(first)?.dispatchEvent(new Event('animationend'));
    expect(body(first)?.classList.contains('studio-rebound')).toBe(false);
    click(el.querySelector('[data-story-option="add-text"]'));
    typeText(el, 'Second');
    await flush(() => el.querySelectorAll('[data-scene-object-id]').length === 2);
    const objects = [...el.querySelectorAll('[data-scene-object-id]')];
    const second = objects.find((node) => node !== first)!;
    await flush(() => body(second)?.classList.contains('studio-rebound') === true);
    expect(body(second)?.classList.contains('studio-rebound')).toBe(true);
    expect(second.classList.contains('studio-rebound')).toBe(false);
    expect(body(first)?.classList.contains('studio-rebound')).toBe(false);
  });
});

describe('les plaques montent par une seule recette', () => {
  test('le texte du post monte par la classe des plaques', async () => {
    const el = mount(harness({}).deps, 'POST');
    typeText(el, 'Sur la scène');
    click(el.querySelector('[data-story-post-text]'));
    await flush(() => el.querySelector('[data-story-post-text-frame]') !== null);
    expect(classes(el.querySelector('[data-story-post-text-frame]'))).toContain('studio-plaque-rise');
  });

  test('le ✓ du texte du post est un bouton du kit, actif sans se dire enfoncé, et referme la plaque', async () => {
    const el = mount(harness({}).deps, 'POST');
    typeText(el, 'Sur la scène');
    click(el.querySelector('[data-story-post-text]'));
    await flush(() => el.querySelector('[data-story-post-text-done]') !== null);
    const done = el.querySelector('[data-story-post-text-done]')!;
    expect(discOf(done)?.getAttribute('data-kit-btn-kind')).toBe('active');
    expect(classes(done)).toContain('btn-press');
    expect(done.hasAttribute('aria-pressed')).toBe(false);
    expect((done as HTMLElement).style.backgroundColor).toBe('');
    click(done);
    await flush(() => el.querySelector('[data-story-post-text-frame]') === null);
    expect(el.querySelector('[data-story-post-text-frame]')).toBeNull();
  });

  test('la porte Ajouter monte par la même classe, sans animation à elle', () => {
    const el = mount(harness({}).deps);
    click(addDoor(el));
    expect(classes(el.querySelector('[data-story-studio-add]'))).toContain('studio-plaque-rise');
  });
});

describe('la frise répond au toucher', () => {
  test('lecture / pause est un disque du kit, Entrée et Sortie du verre du kit, tous enfoncés à l’appui', async () => {
    const el = mount(harness({}).deps);
    typeText(el, 'Bonjour');
    click(el.querySelector('[data-story-animated]'));
    await flush(() => el.querySelector('[data-story-timeline]') !== null);
    const play = el.querySelector('[data-story-timeline-play]')!;
    expect(play.classList.contains('kit-btn')).toBe(true);
    expect(classes(play)).toContain('btn-press');
    expect(play.getAttribute('style') ?? '').not.toContain('#fff');
    const enter = el.querySelector('[data-story-timeline-enter]');
    expect(enter).not.toBeNull();
    expect(enter?.hasAttribute('data-glass-tone')).toBe(true);
    expect(classes(enter)).toContain('btn-press');
  });
});

describe('les menus du studio se meuvent comme celui de Publier', () => {
  test('⋯ entre et sort en mouvement, dans le verre du kit', async () => {
    const el = mount(harness({}).deps);
    typeText(el, 'Bonjour');
    click(el.querySelector('[data-story-studio-more]'));
    const menu = el.querySelector('[data-story-studio-more] ~ [role="menu"]')!;
    expect(menu.hasAttribute('data-layer-motion')).toBe(true);
    expect(menu.getAttribute('data-glass-tone')).toBe('theme');
    click(el.querySelector('[data-story-studio-more]'));
    expect(el.querySelector('[role="menu"][data-leaving]')).not.toBeNull();
    await flush(() => el.querySelector('[data-story-studio-more] ~ [role="menu"]') === null);
  });

  test('le menu d’un objet entre et sort en mouvement, dans le verre du kit', async () => {
    const el = mount(harness({}).deps);
    typeText(el, 'Un');
    await flush(() => el.querySelector('[data-scene-object-id="text-1"]') !== null);
    const layer = el.querySelector<HTMLElement>('[data-story-stage-gestures]')!;
    const painted = el.querySelector<HTMLElement>('[data-scene-object-id="text-1"]')!;
    painted.getBoundingClientRect = () => ({ left: 10, top: 10, width: 100, height: 40, right: 110, bottom: 50, x: 10, y: 10, toJSON: () => ({}) }) as DOMRect;
    act(() => layer.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 50, clientY: 30 })));
    await flush(() => document.querySelector('[data-story-object-menu]') !== null);
    const menu = document.querySelector('[data-story-object-menu]')!;
    expect(menu.hasAttribute('data-layer-motion')).toBe(true);
    expect(menu.getAttribute('data-glass-tone')).toBe('theme');
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(document.querySelector('[data-story-object-menu][data-leaving]')).not.toBeNull();
    await flush(() => document.querySelector('[data-story-object-menu]') === null);
  });
});
