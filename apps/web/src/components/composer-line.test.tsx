import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { preloadComposerWandMenu } from '@/test-support/composer-tools';
import { deviceWandRecents } from '@/lib/send/wand-recents-store';

import { Composer } from './composer';

/**
 * LA BARRE TIENT SUR UNE LIGNE (#24424, planche `docs/product/barre-de-saisie-une-ligne/README.md` § A–J, iOS
 * `UniversalComposerBar+OneLine.swift`). Au repos : `(+)` puis le champ, qui porte micro, baguette, @ et photo ;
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

type ComposerProps = Parameters<typeof Composer>[0];

function mount(onSend: (payload: Sent) => void = () => undefined, props: Partial<ComposerProps> = {}): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  mounted.container = container;
  mounted.root = createRoot(container);
  act(() => mounted.root?.render(<Composer onSend={onSend} {...props} />));
  return container;
}

/** Un navigateur qui sait enregistrer : le micro a sa porte (la prise elle-même n'est pas servie ici). */
const microphoneSupported = () => {
  Object.defineProperty(globalThis, 'MediaRecorder', { value: class {}, configurable: true });
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: () => Promise.reject(new Error('aucun micro')) }, configurable: true });
};

/** Un champ dont le texte occupe `height` px : la ligne y lit la place au-dessus de (+). */
const tallField = (el: ParentNode, height: number) => Object.defineProperty(field(el), 'scrollHeight', { configurable: true, value: height });
const frame = () => act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
const key = (target: Element | null, init: KeyboardEventInit) =>
  act(() => {
    target?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
  });

const field = (el: ParentNode) => el.querySelector<HTMLTextAreaElement>('textarea')!;
const capsule = (el: ParentNode) => el.querySelector<HTMLElement>('[data-composer-field]')!;
const aboveAdd = (el: ParentNode) => el.querySelector<HTMLElement>('[data-composer-above-add]');
const raised = (el: ParentNode, name: string): boolean => el.querySelector(`[data-composer-above-add] [data-composer-door="${name}"]`) !== null;
const beside = (el: ParentNode) => el.querySelector<HTMLElement>('[data-composer-beside]');
const door = (el: ParentNode, name: string) => el.querySelector<HTMLButtonElement>(`[data-composer-${name}]`);
const type = (el: ParentNode, value: string) =>
  act(() => {
    const target = field(el);
    target.value = value;
    target.dispatchEvent(new Event('input', { bubbles: true }));
  });
const focus = (el: ParentNode) => act(() => field(el).focus());
const press = (button: HTMLElement | null) => act(() => button?.click());

/** La vue visible et le pointeur d'origine, rendus après chaque témoin qui simule un appareil. */
const savedDevice: { viewport?: PropertyDescriptor | undefined; matchMedia?: PropertyDescriptor | undefined } = {};
beforeAll(() => {
  savedDevice.viewport = Object.getOwnPropertyDescriptor(window, 'visualViewport');
  savedDevice.matchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');
});
afterEach(() => {
  if (savedDevice.viewport === undefined) Reflect.deleteProperty(window, 'visualViewport');
  else Object.defineProperty(window, 'visualViewport', savedDevice.viewport);
  if (savedDevice.matchMedia === undefined) Reflect.deleteProperty(window, 'matchMedia');
  else Object.defineProperty(window, 'matchMedia', savedDevice.matchMedia);
});
/** Un appareil (tactile ou non) dont la vue visible rétrécit de 384 px quand le champ prend le focus. */
const device = ({ touch }: { readonly touch: boolean }) => {
  const viewport = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0, width: window.innerWidth });
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({ matches: touch && query.includes('pointer: coarse'), media: query, addEventListener() {}, removeEventListener() {} }),
  });
  return {
    shrink: () =>
      act(() => {
        viewport.height = window.innerHeight - 384;
        viewport.dispatchEvent(new Event('resize'));
      }),
  };
};
/**
 * La rangée d'emojis, sans porte emoji dans la ligne (iOS #24592) : au téléphone, clavier ouvert, un texte long pose le
 * sticker à droite, qui l'ouvre.
 */
const LONG_TEXT = 'Bonjour à tous';
/** La rangée se charge à la demande (`lazy()`, préchargée au repos) : on attend qu'elle paraisse, comme l'œil. */
const railShown = async (el: ParentNode) => {
  for (let tries = 0; tries < 50 && el.querySelector('[data-composer-emoji-rail]') === null; tries += 1) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  }
};
const mountPhoneWithEmojiRail = async (onSend: (payload: Sent) => void = () => undefined): Promise<HTMLDivElement> => {
  const phone = device({ touch: true });
  const el = mount(onSend);
  tallField(el, 120);
  focus(el);
  phone.shrink();
  type(el, LONG_TEXT);
  press(door(el, 'sticker'));
  await railShown(el);
  return el;
};

describe('A — la ligne au repos', () => {
  test('aucune rangée d’outils ni ⌄ au-dessus : la ligne seule', () => {
    const el = mount();
    expect(el.querySelector('[data-composer-toolbar]')).toBeNull();
    expect(el.querySelector('[data-composer-quick-emoji]')).toBeNull();
    expect(door(el, 'send')).toBeNull();
  });

  test('sans plaque derrière lui, le champ porte le verre dense du kit, sans ton réécrit sur place (#25712, #25719)', () => {
    const el = mount();
    expect([capsule(el).dataset.glassTone, capsule(el).dataset.glassDensity]).toEqual(['theme', 'dense']);
    expect(capsule(el).style.getPropertyValue('--glass-tone')).toBe('');
  });

  test('le champ porte baguette et @, dans cet ordre — ni photo ni micro, qui sont À CÔTÉ de lui (#25394)', () => {
    const el = mount();
    const names = Array.from(capsule(el).querySelectorAll<HTMLElement>('[data-composer-door]')).map((node) => node.dataset.composerDoor);
    expect(names).toEqual(['wand', 'mention']);
  });

  test('le focus et un texte posent la langue d’écriture au bout du champ (#26317) ; la caméra reste à côté', () => {
    const el = mount();
    focus(el);
    expect(capsule(el).querySelector('[data-composer-language]')).toBeNull();
    type(el, 'Oui');
    expect(capsule(el).querySelector('[data-composer-language]')).not.toBeNull();
    expect(capsule(el).querySelector('[data-composer-photo]')).toBeNull();
    expect(beside(el)?.querySelector('[data-composer-photo]')).not.toBeNull();
  });

  test('au focus, le champ ne porte que la langue : ni baguette, ni emoji, ni @ (retour porteur #24546)', () => {
    microphoneSupported();
    const el = mount();
    focus(el);
    type(el, 'Oui');
    expect(Array.from(capsule(el).querySelectorAll<HTMLElement>('[data-composer-door]')).map((node) => node.dataset.composerDoor)).toEqual([]);
    expect(capsule(el).querySelector('[data-composer-language]')).not.toBeNull();
    expect(aboveAdd(el)).toBeNull();
  });

  test('au focus, la baguette remonte au-dessus de (+) dès que la hauteur du champ lui fait la place', () => {
    const el = mount();
    tallField(el, 120);
    focus(el);
    type(el, 'Un deux trois');
    expect(raised(el, 'wand')).toBe(true);
    expect(raised(el, 'mention')).toBe(false);
  });

  test('chaque porte du champ est une cible de 44 px nommée', () => {
    const el = mount();
    const doors = Array.from(capsule(el).querySelectorAll<HTMLButtonElement>('[data-composer-door]'));
    expect(doors.length).toBe(2);
    for (const node of doors) {
      expect({ door: node.dataset.composerDoor, label: (node.getAttribute('aria-label') ?? '').length > 0 }).toEqual({ door: node.dataset.composerDoor, label: true });
      expect(node.className).toContain('size-11');
    }
  });
});

describe('B — le texte libère le champ par paliers', () => {
  test('au-delà de 12 caractères, la baguette monte au-dessus du (+)', () => {
    const el = mount();
    type(el, LONG_TEXT);
    expect(raised(el, 'wand')).toBe(true);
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

  describe('clavier logiciel ouvert (A5, C2)', () => {
    test('au téléphone, la touche Retour envoie : Envoyer laisse sa place', () => {
      const phone = device({ touch: true });
      const el = mount();
      focus(el);
      phone.shrink();
      type(el, 'Bonjour');
      expect(door(el, 'send')).toBeNull();
    });

    test('un texte qui finit par un emoji (clavier d’emojis, sans Retour qui envoie) : Envoyer paraît', () => {
      const phone = device({ touch: true });
      const el = mount();
      focus(el);
      phone.shrink();
      type(el, 'Bonjour 😂');
      expect(door(el, 'send')).not.toBeNull();
    });

    test('au bureau, une fenêtre raccourcie n’est pas un clavier : Envoyer reste', () => {
      const desk = device({ touch: false });
      const el = mount();
      focus(el);
      desk.shrink();
      type(el, 'Bonjour');
      expect(door(el, 'send')).not.toBeNull();
    });
  });

  test('double clic sur Envoyer avec du texte ⇒ UN seul envoi', () => {
    const sent: Sent[] = [];
    const el = mount((payload) => sent.push(payload));
    type(el, 'bonjour');
    act(() => {
      const button = door(el, 'send')!;
      button.click();
      button.click();
    });
    expect(sent.map((payload) => payload.text)).toEqual(['bonjour']);
  });

  test('après un envoi, le logement d’Envoyer reste, inerte, le temps d’un double clic : le second clic ne tombe sur aucune porte (#7985)', async () => {
    const sent: Sent[] = [];
    const el = mount((payload) => sent.push(payload));
    focus(el);
    type(el, 'bonjour');
    press(door(el, 'send'));
    const slot = el.querySelector<HTMLElement>('[data-composer-send-slot]')!;
    expect(slot.style.width).toBe('44px');
    expect(slot.querySelector('button')).toBeNull();
    press(slot);
    expect(sent.length).toBe(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => new Promise((resolve) => setTimeout(resolve, 530)));
    expect(el.querySelector<HTMLElement>('[data-composer-send-slot]')?.style.width).toBe('0px');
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

  test('toucher une durée de la barre d’options garde le menu ouvert : la barre fait partie du menu', () => {
    const el = mount();
    press(el.querySelector('[data-composer-door="wand"]'));
    press(el.querySelector('[data-composer-ephemeral]'));
    const choice = el.querySelector<HTMLButtonElement>('[data-composer-ephemeral-picker] button[aria-pressed]');
    act(() => {
      choice?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1, button: 0 }));
      choice?.click();
    });
    expect(el.querySelector('[data-composer-wand-menu]')).not.toBeNull();
    expect(el.querySelector('[data-composer-blur]')).not.toBeNull();
  });

  test('toucher hors du menu et de sa barre le referme', () => {
    const el = mount();
    press(el.querySelector('[data-composer-door="wand"]'));
    act(() => {
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1, button: 0 }));
    });
    expect(el.querySelector('[data-composer-wand-menu]')).toBeNull();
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

  test('le menu se tient au clavier : un seul arrêt de tabulation, flèches, Début et Fin', async () => {
    const el = mount();
    press(el.querySelector('[data-composer-door="wand"]'));
    await frame();
    const menu = el.querySelector('[role="menu"]');
    const items = Array.from(menu?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []);
    expect(items.length > 3).toBe(true);
    expect(items.filter((item) => item.tabIndex === 0).length).toBe(1);
    expect(document.activeElement).toBe(items[0] ?? null);
    key(document.activeElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1] ?? null);
    key(document.activeElement, { key: 'End' });
    expect(document.activeElement).toBe(items.at(-1) ?? null);
    key(document.activeElement, { key: 'Home' });
    expect(document.activeElement).toBe(items[0] ?? null);
  });

  test('« Protection » est un groupe nommé : aucun paragraphe n’est enfant direct du menu', () => {
    const el = mount();
    press(el.querySelector('[data-composer-door="wand"]'));
    const menu = el.querySelector('[role="menu"]');
    expect(menu?.querySelector(':scope > p')).toBeNull();
    const group = menu?.querySelector<HTMLElement>('[role="group"]');
    const labelId = group?.getAttribute('aria-labelledby') ?? '';
    expect(el.querySelector(`[id="${labelId}"]`)?.textContent).toBe('Protection');
    expect(group?.querySelector('[data-composer-blur]')).not.toBeNull();
  });

  test('refermé par la baguette, le menu rend le focus à la baguette (le champ ne l’avait pas)', async () => {
    const el = mount();
    const wand = () => el.querySelector<HTMLButtonElement>('[data-composer-door="wand"]');
    press(wand());
    await frame();
    press(wand());
    await frame();
    expect(el.querySelector('[data-composer-wand-menu]')).toBeNull();
    expect(document.activeElement).toBe(wand());
  });

  test('ouvert champ au focus, le menu garde la ligne au focus et rend le focus au champ à la fermeture (#24546)', async () => {
    const el = mount();
    tallField(el, 120);
    focus(el);
    type(el, 'Un deux trois');
    press(el.querySelector('[data-composer-above-add] [data-composer-door="wand"]'));
    await frame();
    expect(el.querySelector('[data-composer-wand-menu]')?.contains(document.activeElement)).toBe(true);
    expect(capsule(el).querySelector('[data-composer-language]')).not.toBeNull();
    key(document.activeElement, { key: 'Escape' });
    await frame();
    expect(el.querySelector('[data-composer-wand-menu]')).toBeNull();
    expect(document.activeElement).toBe(field(el));
  });

  test('« Tout effacer » désarme tout ce qui est armé', () => {
    const sent: Sent[] = [];
    const el = mount((payload) => sent.push(payload));
    press(el.querySelector('[data-composer-door="wand"]'));
    press(el.querySelector('[data-composer-blur]'));
    press(el.querySelector('[data-wand-page="appearance"]'));
    press(el.querySelector('[data-wand-effect="confetti"]'));
    press(el.querySelector('[data-wand-back]'));
    expect(el.querySelector('[data-composer-door="wand"]')?.getAttribute('data-composer-wand')).toBe('2');
    press(el.querySelector('[data-wand-clear-all]'));
    expect(el.querySelector('[data-composer-door="wand"]')?.getAttribute('data-composer-wand')).toBe('0');
    type(el, 'Rien d’armé');
    press(door(el, 'send'));
    expect(sent[0]?.protection).toEqual({});
  });

  test('« Tout effacer » au clavier referme le menu et rend le focus à la baguette — jamais à la page (revue de #24570)', async () => {
    const el = mount();
    const wand = () => el.querySelector<HTMLButtonElement>('[data-composer-door="wand"]');
    press(wand());
    await frame();
    press(el.querySelector('[data-composer-blur]'));
    await frame();
    key(document.activeElement, { key: 'End' });
    const clear = el.querySelector<HTMLButtonElement>('[data-wand-clear-all]');
    expect(document.activeElement).toBe(clear);
    press(clear);
    await frame();
    expect(el.querySelector('[data-composer-wand-menu]')).toBeNull();
    expect(wand()?.getAttribute('data-composer-wand')).toBe('0');
    expect(document.activeElement).toBe(wand());
  });

  test('la préférence de la conversation ARME le composeur à l’ouverture, et chaque envoi la porte (#8306)', () => {
    const sent: Sent[] = [];
    const el = mount((payload) => sent.push(payload), { stickyProtection: { blurred: true } });
    expect(el.querySelector('[data-composer-door="wand"]')?.getAttribute('data-composer-wand')).toBe('1');
    type(el, 'Un');
    press(door(el, 'send'));
    type(el, 'Deux');
    press(door(el, 'send'));
    expect(sent.map((payload) => payload.protection.blurred)).toEqual([true, true]);
  });

  describe('« Récemment ici » (E4, E6)', () => {
    const scope = 'u_temoin.conv-recents';
    afterEach(() => {
      Object.keys(localStorage)
        .filter((name) => name.startsWith('meeshy.composer-wand.'))
        .forEach((name) => localStorage.removeItem(name));
    });
    const sendArmed = (el: HTMLElement) => {
      press(el.querySelector('[data-composer-door="wand"]'));
      press(el.querySelector('[data-composer-blur]'));
      type(el, 'Flouté');
      press(door(el, 'send'));
      press(el.querySelector('[data-composer-door="wand"]'));
      press(el.querySelector('[data-wand-clear-all]'));
    };

    test('une combinaison envoyée revient dans « Récemment ici », et la toucher la réapplique', () => {
      const el = mount(() => undefined, { scope });
      sendArmed(el);
      press(el.querySelector('[data-composer-door="wand"]'));
      press(el.querySelector('[data-wand-page="recent"]'));
      const recent = el.querySelector<HTMLButtonElement>('[data-wand-recent]');
      expect(recent?.textContent).toContain('Flou');
      press(recent);
      expect(el.querySelector('[data-composer-wand-menu]')).toBeNull();
      expect(el.querySelector('[data-composer-door="wand"]')?.getAttribute('data-composer-wand')).toBe('1');
    });

    test('l’appui long de la baguette (Maj+F10) réapplique la dernière combinaison, sans ouvrir le menu', () => {
      const el = mount(() => undefined, { scope });
      sendArmed(el);
      expect(el.querySelector('[data-composer-wand-menu]')).toBeNull();
      key(el.querySelector('[data-composer-door="wand"]'), { key: 'F10', shiftKey: true });
      expect(el.querySelector('[data-composer-wand-menu]')).toBeNull();
      expect(el.querySelector('[data-composer-door="wand"]')?.getAttribute('data-composer-wand')).toBe('1');
    });

    test('les combinaisons sont gardées par compte : un autre lecteur de la même conversation n’en lit aucune', () => {
      const el = mount(() => undefined, { scope });
      sendArmed(el);
      expect(deviceWandRecents().recents(scope)).toHaveLength(1);
      expect(deviceWandRecents().recents('u_autre.conv-recents')).toEqual([]);
      expect(deviceWandRecents().recents('local.conv-recents')).toEqual([]);
    });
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
  test('au téléphone, le sticker de droite ouvre un rail dont un emoji s’écrit au curseur, sans partir', async () => {
    const sent: Sent[] = [];
    const el = await mountPhoneWithEmojiRail((payload) => sent.push(payload));
    const rail = el.querySelector('[data-composer-emoji-rail]');
    expect(rail).not.toBeNull();
    const first = rail?.querySelector<HTMLButtonElement>('[data-emoji]');
    press(first ?? null);
    expect(field(el).value).toBe(`${LONG_TEXT}${first?.dataset.emoji ?? 'absent'}`);
    expect(sent).toEqual([]);
  });

  test('le (+) du rail est fixe à sa droite : il suit les emojis, qui défilent sans lui (F1)', async () => {
    const el = await mountPhoneWithEmojiRail();
    const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>('[data-composer-emoji-rail] button'));
    expect(buttons.length > 1).toBe(true);
    expect(buttons.at(-1)?.hasAttribute('data-composer-emoji-more')).toBe(true);
    expect(buttons.at(-1)?.closest('.overflow-x-auto')).toBeNull();
  });

  test('la bande n’a qu’un occupant : ouvrir le menu de la baguette referme le rail d’emojis', async () => {
    const el = await mountPhoneWithEmojiRail();
    expect(el.querySelector('[data-composer-emoji-rail]')).not.toBeNull();
    press(el.querySelector('[data-composer-door="wand"]'));
    expect(el.querySelector('[data-composer-wand-menu]')).not.toBeNull();
    expect(el.querySelector('[data-composer-emoji-rail]')).toBeNull();
  });

  test('le panneau (+) ouvert vide la bande', async () => {
    const el = await mountPhoneWithEmojiRail();
    expect(el.querySelector('[data-composer-emoji-rail]')).not.toBeNull();
    press(el.querySelector('[data-composer-attach-glyph]')?.closest('button') ?? null);
    expect(el.querySelector('[data-composer-emoji-rail]')).toBeNull();
    expect(el.querySelector('[data-composer-wand-menu]')).toBeNull();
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
    act(() => mounted.root?.render(<Composer onSend={() => undefined} rights={rightsWithoutImages} />));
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

describe('le micro à gauche du champ, la caméra à droite, hors de lui (#25394, #25553)', () => {
  test('de gauche à droite : (+), le micro, le champ, la caméra, le sticker — au repos comme au focus (#25553)', () => {
    microphoneSupported();
    const el = mount();
    const line = el.querySelector<HTMLElement>('[data-composer-line]')!;
    const order = () =>
      Array.from(line.querySelectorAll<HTMLElement>('[data-composer-attach-glyph], [data-composer-mic], [data-composer-field], [data-composer-photo], [data-composer-send-slot]')).map(
        (node) => ['attachGlyph', 'mic', 'field', 'photo', 'sendSlot'].find((name) => node.hasAttribute(`data-composer-${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`)),
      );
    expect(order()).toEqual(['attachGlyph', 'mic', 'field', 'photo', 'sendSlot']);
    focus(el);
    expect(order()).toEqual(['attachGlyph', 'mic', 'field', 'photo', 'sendSlot']);
  });

  test('le champ prend toute la largeur restante, au repos comme au focus (#25553)', () => {
    const el = mount();
    expect(capsule(el).style.flex).toBe('1 1 0%');
    focus(el);
    expect(capsule(el).style.flex).toBe('1 1 0%');
  });

  test('au repos, (+) à gauche et le sticker à droite flottent autour du champ', () => {
    const el = mount();
    expect(el.querySelector('[data-composer-reduce], [data-composer-attach-glyph]')).not.toBeNull();
    expect(door(el, 'sticker')).not.toBeNull();
  });

  test('la caméra et le micro sont des portes rondes de 44 px, nommées, HORS de la capsule — au repos comme au focus', () => {
    microphoneSupported();
    const el = mount();
    for (const step of ['repos', 'focus'] as const) {
      if (step === 'focus') focus(el);
      for (const name of ['photo', 'mic'] as const) {
        const node = el.querySelector<HTMLElement>(`[data-composer-beside] [data-composer-${name}]`);
        expect(capsule(el).contains(node)).toBe(false);
        expect({ step, name, label: (node?.getAttribute('aria-label') ?? '').length > 0, size: node?.className.includes('size-11') ?? false }).toEqual({ step, name, label: true, size: true });
      }
      expect(el.querySelectorAll('[data-composer-beside-door]')).toHaveLength(2);
    }
  });

  test('toucher une porte de côté ne retire pas le focus au champ : la barre ne se replie pas sous le doigt', () => {
    const el = mount();
    const group = beside(el)!;
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    act(() => {
      group.querySelector('[data-composer-photo]')?.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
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
  /** L'arrêt d'un vrai `MediaRecorder` rend son audio APRÈS coup (86 ms mesurés, 371 ms sur un téléphone moyen). */
  const microphone = ({ stopDelayMs = 0 }: { readonly stopDelayMs?: number } = {}) => {
    class FakeMediaRecorder {
      mimeType = 'audio/webm';
      ondataavailable: ((event: { readonly data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {}
      stop() {
        setTimeout(() => {
          this.ondataavailable?.({ data: new Blob(['voix'], { type: 'audio/webm' }) });
          this.onstop?.();
        }, stopDelayMs);
      }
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
  /** L'horloge de la prise (`useRecorder` lit `Date.now`) : une durée se pose, elle ne s'attend pas. */
  const clock = { ms: 0 };
  const realDateNow = Date.now;
  afterEach(() => {
    Date.now = realDateNow;
  });
  const fakeClock = () => {
    clock.ms = realDateNow();
    Date.now = () => clock.ms;
  };
  const elapse = (ms: number) => {
    clock.ms += ms;
  };
  const wait = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
  const until = async (predicate: () => boolean) => {
    for (let tries = 0; tries < 60 && !predicate(); tries += 1) await wait(10);
  };
  const handsFree = async (el: ParentNode) => {
    press(el.querySelector('[data-composer-mic]'));
    await settle();
    await bandLoaded(el);
  };
  const enter = (el: ParentNode) =>
    act(() => {
      field(el).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
  const pointer = (kind: string, target: EventTarget, init: PointerEventInit = {}) =>
    act(() => {
      target.dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientX: 10, clientY: 10, ...init }));
    });
  const shapeOf = (payload: Sent) => ({ text: payload.text, audio: payload.attachments.filter((piece) => piece.file.type.startsWith('audio/')).length });

  test('Entrée pendant une prise emporte l’audio ET le texte, en UN message (I8)', async () => {
    fakeClock();
    microphone({ stopDelayMs: 10 });
    const sent: Sent[] = [];
    const el = mount((payload) => sent.push(payload));
    await handsFree(el);
    elapse(1200);
    type(el, 'Bonjour');
    enter(el);
    await until(() => sent.length > 0);
    expect(sent.map(shapeOf)).toEqual([{ text: 'Bonjour', audio: 1 }]);
    expect(el.querySelector('[data-composer-voice-band]')).toBeNull();
  });

  test('le bouton Envoyer pendant une prise emporte l’audio ET le texte, en UN message (I8)', async () => {
    fakeClock();
    microphone({ stopDelayMs: 10 });
    const sent: Sent[] = [];
    const el = mount((payload) => sent.push(payload));
    await handsFree(el);
    elapse(1200);
    type(el, 'Bonjour');
    press(door(el, 'send'));
    await until(() => sent.length > 0);
    expect(sent.map(shapeOf)).toEqual([{ text: 'Bonjour', audio: 1 }]);
    expect(el.querySelector('[data-composer-voice-band]')).toBeNull();
  });

  test('ce qu’on tape pendant l’arrêt de la prise part avec elle : le brouillon du moment, jamais celui du clic', async () => {
    fakeClock();
    microphone({ stopDelayMs: 80 });
    const sent: Sent[] = [];
    const el = mount((payload) => sent.push(payload));
    await handsFree(el);
    elapse(1200);
    type(el, 'Bonjour');
    press(door(el, 'send'));
    type(el, 'Bonjour à tous');
    await until(() => sent.length > 0);
    expect(sent.map(shapeOf)).toEqual([{ text: 'Bonjour à tous', audio: 1 }]);
    expect(field(el).value).toBe('');
  });

  test('relâcher le micro tenu envoie le vocal (I1)', async () => {
    fakeClock();
    microphone();
    const sent: Sent[] = [];
    const el = mount((payload) => sent.push(payload));
    pointer('pointerdown', el.querySelector('[data-composer-mic]')!);
    await settle();
    elapse(1200);
    await wait(400);
    pointer('pointerup', window);
    await until(() => sent.length > 0);
    expect(sent.map(shapeOf)).toEqual([{ text: '', audio: 1 }]);
  });

  describe('seul le doigt qui tient le micro décide de la prise (revue de #24570)', () => {
    const holding = (el: ParentNode) => field(el).placeholder === 'Écrire…';
    const holdMic = async (el: ParentNode) => {
      pointer('pointerdown', el.querySelector('[data-composer-mic]')!);
      await settle();
      elapse(1200);
      await wait(400);
    };

    test('un autre doigt qui se lève ailleurs n’envoie rien ; le relâcher du doigt qui tient envoie', async () => {
      fakeClock();
      microphone();
      const sent: Sent[] = [];
      const el = mount((payload) => sent.push(payload));
      await holdMic(el);
      expect(holding(el)).toBe(true);
      pointer('pointerup', document.body, { pointerId: 2, clientX: 200, clientY: 300 });
      await wait(50);
      expect(sent).toEqual([]);
      expect(holding(el)).toBe(true);
      pointer('pointerup', window);
      await until(() => sent.length > 0);
      expect(sent.map(shapeOf)).toEqual([{ text: '', audio: 1 }]);
    });

    test('un autre doigt qui bouge loin du micro n’annule pas la prise', async () => {
      fakeClock();
      microphone();
      const sent: Sent[] = [];
      const el = mount((payload) => sent.push(payload));
      await holdMic(el);
      pointer('pointermove', document.body, { pointerId: 2, clientX: 200, clientY: 300 });
      pointer('pointercancel', document.body, { pointerId: 2 });
      await wait(50);
      expect(holding(el)).toBe(true);
      expect(sent).toEqual([]);
    });
  });

  test('sous la durée minimale, relâcher n’envoie rien et rend la ligne (I11)', async () => {
    fakeClock();
    microphone();
    const sent: Sent[] = [];
    const el = mount((payload) => sent.push(payload));
    pointer('pointerdown', el.querySelector('[data-composer-mic]')!);
    await settle();
    elapse(300);
    await wait(400);
    pointer('pointerup', window);
    await wait(30);
    expect(sent).toEqual([]);
    expect(el.querySelector('[data-composer-voice-band]')).toBeNull();
    expect(el.querySelector('[data-composer-mic]')).not.toBeNull();
  });

  test('■ joint l’audio au message sans rien envoyer ; Envoyer le fait partir ensuite (I7)', async () => {
    fakeClock();
    microphone();
    const sent: Sent[] = [];
    const el = mount((payload) => sent.push(payload));
    await handsFree(el);
    elapse(1200);
    await until(() => el.querySelector('[data-composer-voice-stop]:not([aria-disabled])') !== null);
    press(el.querySelector('[data-composer-voice-stop]'));
    await until(() => el.querySelector('[data-composer-plus-count="1"]') !== null);
    expect(sent).toEqual([]);
    expect(el.querySelector('[data-composer-voice-band]')).toBeNull();
    press(door(el, 'send'));
    expect(sent.map(shapeOf)).toEqual([{ text: '', audio: 1 }]);
  });

  describe('un seul arrêt en vol : la dernière intention décide de la prise (revue de #24570)', () => {
    const stopReady = (el: ParentNode) => until(() => el.querySelector('[data-composer-voice-stop]:not([aria-disabled])') !== null);
    const recording = (el: ParentNode) => field(el).placeholder === 'Écrire…';

    test('Envoyer puis ■ pendant l’arrêt : le vocal rejoint le tiroir, rien ne part ; la prise suivante part', async () => {
      fakeClock();
      microphone({ stopDelayMs: 80 });
      const sent: Sent[] = [];
      const el = mount((payload) => sent.push(payload));
      await handsFree(el);
      elapse(1200);
      await stopReady(el);
      type(el, 'Bonjour');
      press(door(el, 'send'));
      press(el.querySelector('[data-composer-voice-stop]'));
      await until(() => el.querySelector('[data-composer-plus-count="1"]') !== null);
      await wait(150);
      expect(sent).toEqual([]);
      expect(field(el).value).toBe('Bonjour');
      expect(recording(el)).toBe(false);
      press(door(el, 'send'));
      expect(sent.map(shapeOf)).toEqual([{ text: 'Bonjour', audio: 1 }]);

      await handsFree(el);
      elapse(1200);
      type(el, 'Encore');
      press(door(el, 'send'));
      await until(() => sent.length > 1);
      expect(sent.map(shapeOf)).toEqual([
        { text: 'Bonjour', audio: 1 },
        { text: 'Encore', audio: 1 },
      ]);
      expect(recording(el)).toBe(false);
    });
  });

  test('un clic au clavier lance un vocal mains libres : bande au-dessus, ■, (+) reste (+), Envoyer à droite, le champ reste libre', async () => {
    microphone();
    const el = mount();
    press(el.querySelector('[data-composer-mic]'));
    await settle();
    await bandLoaded(el);
    expect(el.querySelector('[data-composer-voice-band="stop"]')).not.toBeNull();
    expect(el.querySelector('[data-composer-voice-stop]')).not.toBeNull();
    expect(el.querySelector('[data-composer-plus-cancel]')).toBeNull();
    expect(el.querySelector('[data-composer-attach-glyph]')).not.toBeNull();
    expect(el.querySelector('[data-composer-attach-glyph][data-open]')).toBeNull();
    expect(door(el, 'send')).not.toBeNull();
    expect(el.querySelector('[data-composer-recording]')).toBeNull();
    expect(field(el).disabled).toBe(false);
    expect(field(el).placeholder).toBe('Écrire…');
    expect(el.querySelector('[data-composer-mic]')).toBeNull();
  });

  test('après un vocal tenu au doigt puis annulé, le clavier relance un vocal (J1) : le clic d’un geste fini n’en avale pas un autre', async () => {
    microphone();
    const el = mount();
    const recording = () => field(el).placeholder === 'Écrire…';
    pointer('pointerdown', el.querySelector('[data-composer-mic]')!);
    await settle();
    expect(el.querySelector('[data-composer-mic]')).toBeNull();
    pointer('pointermove', window, { clientX: 300 });
    pointer('pointerup', window, { clientX: 300 });
    await settle();
    expect(recording()).toBe(false);
    press(el.querySelector('[data-composer-mic]'));
    await settle();
    expect(recording()).toBe(true);
  });

  test('Envoyer paraît pendant une prise seule : il l’arrête et la fait partir (#24927)', async () => {
    fakeClock();
    microphone();
    const sent: Sent[] = [];
    const el = mount((payload) => sent.push(payload));
    await handsFree(el);
    elapse(1200);
    press(door(el, 'send'));
    await until(() => sent.length > 0);
    expect(sent.map(shapeOf)).toEqual([{ text: '', audio: 1 }]);
    expect(el.querySelector('[data-composer-voice-band]')).toBeNull();
  });
});
