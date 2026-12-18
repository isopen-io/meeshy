import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { preloadComposerWandMenu } from '@/test-support/composer-tools';

import { Composer } from './composer';

/**
 * LA BARRE TIENT SUR UNE LIGNE (#24424, planche `docs/product/barre-de-saisie-une-ligne/README.md` § A–J, iOS
 * `UniversalComposerBar+OneLine.swift`). Au repos : `(+)` puis le champ, qui porte micro, baguette, emoji, @ et photo ;
 * aucune rangée d'outils au-dessus. Le texte qui s'allonge libère le champ par paliers (12 puis 60 caractères, avec
 * hystérésis), la baguette ouvre un menu, le micro garde la ligne et ouvre une bande au-dessus.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
type Sent = Parameters<Parameters<typeof Composer>[0]['onSend']>[0];
const mounted: { root: Root | null; container: HTMLDivElement | null } = { root: null, container: null };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await preloadComposerWandMenu();
});
afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(() => {
  act(() => mounted.root?.unmount());
  mounted.container?.remove();
  Reflect.deleteProperty(globalThis, 'MediaRecorder');
  Reflect.deleteProperty(navigator, 'mediaDevices');
});

function mount(onSend: (payload: Sent) => void = () => undefined): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  mounted.container = container;
  mounted.root = createRoot(container);
  act(() => mounted.root?.render(<Composer onSend={onSend} preferred={['fr']} />));
  return container;
}

const field = (el: ParentNode) => el.querySelector<HTMLTextAreaElement>('textarea')!;
const capsule = (el: ParentNode) => el.querySelector<HTMLElement>('[data-composer-field]')!;
const aboveAdd = (el: ParentNode) => el.querySelector<HTMLElement>('[data-composer-above-add]');
const raised = (el: ParentNode, name: string): boolean => el.querySelector(`[data-composer-above-add] [data-composer-door="${name}"]`) !== null;
const door = (el: ParentNode, name: string) => el.querySelector<HTMLButtonElement>(`[data-composer-${name}]`);
const type = (el: ParentNode, value: string) =>
  act(() => {
    const target = field(el);
    target.value = value;
    target.dispatchEvent(new Event('input', { bubbles: true }));
  });
const focus = (el: ParentNode) => act(() => field(el).focus());
const press = (button: HTMLElement | null) => act(() => button?.click());

describe('A — la ligne au repos', () => {
  test('aucune rangée d’outils ni ⌄ au-dessus : la ligne seule', () => {
    const el = mount();
    expect(el.querySelector('[data-composer-toolbar]')).toBeNull();
    expect(el.querySelector('[data-composer-quick-emoji]')).toBeNull();
    expect(door(el, 'send')).toBeNull();
  });

  test('le champ porte baguette, emoji, @ et photo, dans cet ordre', () => {
    const el = mount();
    const names = Array.from(capsule(el).querySelectorAll<HTMLElement>('[data-composer-door]')).map((node) => node.dataset.composerDoor);
    expect(names).toEqual(['wand', 'emoji', 'mention', 'photo']);
  });

  test('le focus remplace la photo par la langue d’écriture', () => {
    const el = mount();
    focus(el);
    expect(capsule(el).querySelector('[data-composer-language]')).not.toBeNull();
    expect(door(el, 'photo')).toBeNull();
  });

  test('chaque porte du champ est une cible de 44 px nommée', () => {
    const el = mount();
    const doors = Array.from(capsule(el).querySelectorAll<HTMLButtonElement>('[data-composer-door]'));
    expect(doors.length).toBe(4);
    for (const node of doors) {
      expect({ door: node.dataset.composerDoor, label: (node.getAttribute('aria-label') ?? '').length > 0 }).toEqual({ door: node.dataset.composerDoor, label: true });
      expect(node.className).toContain('size-11');
    }
  });
});

describe('B — le texte libère le champ par paliers', () => {
  test('au-delà de 12 caractères, la baguette monte au-dessus du (+) et l’emoji s’efface', () => {
    const el = mount();
    type(el, 'Bonjour à tous');
    expect(raised(el, 'wand')).toBe(true);
    expect(capsule(el).querySelector('[data-composer-door="emoji"]')).toBeNull();
  });

  test('au-delà de 60, @ rejoint la baguette et le champ ne porte plus aucune icône', () => {
    const el = mount();
    type(el, 'Une phrase assez longue pour dépasser soixante caractères sans aucun doute.');
    const above = Array.from(aboveAdd(el)?.querySelectorAll<HTMLElement>('[data-composer-door]') ?? []).map((node) => node.dataset.composerDoor);
    expect(above).toEqual(['mention', 'wand']);
    expect(capsule(el).querySelectorAll('[data-composer-door]').length).toBe(0);
  });

  test('l’hystérésis garde le palier en effaçant un peu, puis le rend', () => {
    const el = mount();
    type(el, 'Bonjour à tous');
    type(el, 'Bonjour à t');
    expect(raised(el, 'wand')).toBe(true);
    type(el, 'Bonj');
    expect(aboveAdd(el)).toBeNull();
  });

  test('H — au-delà de dix mots, la langue se fige : la pastille quitte le champ', () => {
    const el = mount();
    focus(el);
    type(el, 'un deux trois');
    expect(capsule(el).querySelector('[data-composer-language]')).not.toBeNull();
    type(el, 'un deux trois quatre cinq six sept huit neuf dix onze');
    expect(el.querySelector('[data-composer-language]')).toBeNull();
  });
});

describe('C — le bouton de droite', () => {
  test('du texte sans clavier logiciel : Envoyer', () => {
    const el = mount();
    type(el, 'Salut');
    expect(door(el, 'send')).not.toBeNull();
  });
});

describe('E — la baguette', () => {
  test('elle ouvre un menu Protection, Apparition, En continu', () => {
    const el = mount();
    press(el.querySelector('[data-composer-door="wand"]'));
    const menu = el.querySelector('[data-composer-wand-menu="root"]');
    expect(menu).not.toBeNull();
    expect(menu?.querySelector('[data-composer-ephemeral]')).not.toBeNull();
    expect(menu?.querySelector('[data-composer-blur]')).not.toBeNull();
    expect(menu?.querySelector('[data-composer-view-once]')).not.toBeNull();
    expect(menu?.querySelector('[data-wand-page="appearance"]')).not.toBeNull();
    expect(menu?.querySelector('[data-wand-page="continuous"]')).not.toBeNull();
  });

  test('le flou armé dans le menu part avec le message, et la baguette compte ce qui est armé', () => {
    const sent: Sent[] = [];
    const el = mount((payload) => sent.push(payload));
    press(el.querySelector('[data-composer-door="wand"]'));
    press(el.querySelector('[data-composer-blur]'));
    expect(el.querySelector('[data-composer-blur]')?.getAttribute('aria-checked')).toBe('true');
    expect(el.querySelector('[data-composer-door="wand"]')?.getAttribute('data-composer-wand')).toBe('1');
    type(el, 'Secret');
    press(door(el, 'send'));
    expect(sent[0]?.protection.blurred).toBe(true);
  });

  test('l’éphémère ouvre sa barre d’options, dont la durée part avec le message', () => {
    const sent: Sent[] = [];
    const el = mount((payload) => sent.push(payload));
    press(el.querySelector('[data-composer-door="wand"]'));
    press(el.querySelector('[data-composer-ephemeral]'));
    const bar = el.querySelector('[data-composer-ephemeral-picker]');
    expect(bar).not.toBeNull();
    const choices = Array.from(bar?.querySelectorAll<HTMLButtonElement>('button[aria-pressed]') ?? []);
    press(choices[2] ?? null);
    type(el, 'Bientôt effacé');
    press(door(el, 'send'));
    expect(typeof sent[0]?.protection.ephemeralSeconds).toBe('number');
  });

  test('un effet d’apparition part avec le message, et repart à zéro après l’envoi', () => {
    const sent: Sent[] = [];
    const el = mount((payload) => sent.push(payload));
    press(el.querySelector('[data-composer-door="wand"]'));
    press(el.querySelector('[data-wand-page="appearance"]'));
    press(el.querySelector('[data-wand-effect="confetti"]'));
    type(el, 'Bravo');
    press(door(el, 'send'));
    expect((sent[0]?.protection.effectFlags ?? 0) > 0).toBe(true);
    expect(el.querySelector('[data-composer-door="wand"]')?.getAttribute('data-composer-wand')).toBe('0');
  });

  test('Échap referme le menu', () => {
    const el = mount();
    press(el.querySelector('[data-composer-door="wand"]'));
    expect(el.querySelector('[data-composer-wand-menu]')).not.toBeNull();
    act(() => {
      el.querySelector('[data-composer-wand-menu]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(el.querySelector('[data-composer-wand-menu]')).toBeNull();
  });
});

describe('F — emojis et mentions dans la bande', () => {
  test('la porte emoji ouvre un rail dont un emoji s’écrit au curseur, sans partir', () => {
    const sent: Sent[] = [];
    const el = mount((payload) => sent.push(payload));
    press(el.querySelector('[data-composer-door="emoji"]'));
    const rail = el.querySelector('[data-composer-emoji-rail]');
    expect(rail).not.toBeNull();
    const first = rail?.querySelector<HTMLButtonElement>('[data-emoji]');
    press(first ?? null);
    expect(field(el).value).toBe(first?.dataset.emoji ?? 'absent');
    expect(sent).toEqual([]);
  });

  test('le (+) du rail est fixe à sa droite : il suit les emojis, qui défilent sans lui (F1)', () => {
    const el = mount();
    press(el.querySelector('[data-composer-door="emoji"]'));
    const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>('[data-composer-emoji-rail] button'));
    expect(buttons.length > 1).toBe(true);
    expect(buttons.at(-1)?.hasAttribute('data-composer-emoji-more')).toBe(true);
    expect(buttons.at(-1)?.closest('.overflow-x-auto')).toBeNull();
  });

  test('la porte @ écrit « @ » au curseur', () => {
    const el = mount();
    press(el.querySelector('[data-composer-door="mention"]'));
    expect(field(el).value).toBe('@');
  });
});

describe('G5 — l’appui long du (+) ouvre la caméra, seulement si une image peut partir (loi 4)', () => {
  const rightsWithoutImages = {
    canSendMessages: true,
    canSendFiles: true,
    canSendImages: false,
    canSendVideos: true,
    canSendAudios: true,
    canSendLocations: true,
    canSendLinks: true,
  };
  const plusButton = (el: ParentNode) => el.querySelector('[data-composer-attach-glyph]')?.closest('button') ?? null;
  const mountWithout = (): HTMLDivElement => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    mounted.container = container;
    mounted.root = createRoot(container);
    act(() => mounted.root?.render(<Composer onSend={() => undefined} preferred={['fr']} rights={rightsWithoutImages} />));
    return container;
  };

  test('avec le droit d’image, le (+) porte l’appui long de la caméra', () => {
    const el = mount();
    expect(plusButton(el)?.hasAttribute('data-long-press-action')).toBe(true);
  });

  test('sans le droit d’image, ni au repos ni champ au focus, le (+) n’a d’appui long', () => {
    const el = mountWithout();
    expect(plusButton(el)?.hasAttribute('data-long-press-action')).toBe(false);
    focus(el);
    expect(plusButton(el)?.hasAttribute('data-long-press-action')).toBe(false);
  });
});

describe('G — la photo du champ', () => {
  test('la photothèque qu’ouvre l’appui long est une entrée de fichiers nommée, sans capture imposée', () => {
    const el = mount();
    const input = el.querySelector<HTMLInputElement>('input[type="file"][data-composer-library]');
    expect({
      label: input?.getAttribute('aria-label') ?? null,
      accept: input?.getAttribute('accept') ?? null,
      capture: input?.hasAttribute('capture') ?? null,
    }).toEqual({ label: 'Ajouter une image', accept: 'image/*,video/*', capture: false });
  });
});

describe('I — le vocal garde la ligne', () => {
  const microphone = () => {
    class FakeMediaRecorder {
      ondataavailable: (() => void) | null = null;
      start() {}
      stop() {}
    }
    Object.defineProperty(globalThis, 'MediaRecorder', { value: FakeMediaRecorder, configurable: true });
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: () => Promise.resolve({ getTracks: () => [] } as unknown as MediaStream) },
      configurable: true,
    });
  };
  const bandLoaded = async (el: ParentNode) => {
    for (let tries = 0; tries < 50 && el.querySelector('[data-composer-voice-band]') === null; tries += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
  };
  const settle = () =>
    act(async () => {
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });

  test('un clic au clavier lance un vocal mains libres : bande au-dessus, ■, (+) devient ×, le champ reste libre', async () => {
    microphone();
    const el = mount();
    press(el.querySelector('[data-composer-mic]'));
    await settle();
    await bandLoaded(el);
    expect(el.querySelector('[data-composer-voice-band="stop"]')).not.toBeNull();
    expect(el.querySelector('[data-composer-voice-stop]')).not.toBeNull();
    expect(el.querySelector('[data-composer-plus-cancel]')).not.toBeNull();
    expect(el.querySelector('[data-composer-recording]')).toBeNull();
    expect(field(el).disabled).toBe(false);
    expect(field(el).placeholder).toBe('Écrire…');
    expect(el.querySelector('[data-composer-mic]')).toBeNull();
  });

  test('après un vocal tenu au doigt puis annulé, le clavier relance un vocal (J1) : le clic d’un geste fini n’en avale pas un autre', async () => {
    microphone();
    const el = mount();
    const pointer = (type: string, target: EventTarget) =>
      act(() => {
        target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientX: 10, clientY: 10 }));
      });
    pointer('pointerdown', el.querySelector('[data-composer-mic]')!);
    await settle();
    expect(el.querySelector('[data-composer-mic]')).toBeNull();
    pointer('pointerup', window);
    await settle();
    press(el.querySelector('[data-composer-plus-cancel]'));
    await settle();
    expect(el.querySelector('[data-composer-plus-cancel]')).toBeNull();
    press(el.querySelector('[data-composer-mic]'));
    await settle();
    expect(el.querySelector('[data-composer-plus-cancel]')).not.toBeNull();
  });

  test('× annule le vocal et rend la ligne', async () => {
    microphone();
    const el = mount();
    press(el.querySelector('[data-composer-mic]'));
    await settle();
    press(el.querySelector('[data-composer-plus-cancel]'));
    await settle();
    expect(el.querySelector('[data-composer-voice-band]')).toBeNull();
    expect(el.querySelector('[data-composer-mic]')).not.toBeNull();
  });
});
