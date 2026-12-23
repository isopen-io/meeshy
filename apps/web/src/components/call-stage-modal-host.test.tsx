import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { callStore, forgetIncomingForm, type ActiveCall } from '@/lib/calls/call-store';
import { baseCall } from '@/lib/calls/engine-session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubPrototype, type RendrePrototype } from '@/test-support/prototype-patch';

import CallStageLayer from './call-stage-layer';

/**
 * **UN APPEL RÉDUIT RESTE TOUCHABLE SOUS UNE MODALE** (#25924, `CallReturnPoint.showsBubble` d'iOS) — la
 * recherche générale est un `<dialog>` modal (#25910) : tout ce qui n'est pas son descendant est inerte et
 * recouvert. Un appel réduit sous elle était vivant, micro ouvert, sans rien pour le montrer ni le raccrocher.
 * L'étage d'appel — le MÊME nœud, jamais une jumelle — passe DANS la modale du dessus tant qu'il ne couvre
 * pas, revient sur `<body>` pour couvrir (il s'y rouvre en modale) et quand la modale se ferme.
 *
 * happy-dom ne connaît ni `:modal` ni l'API Popover : le témoin les lui prête à la lettre du navigateur.
 * Ce qu'il mesure, c'est OÙ l'étage vit ; qu'il reçoive le doigt se vérifie au navigateur
 * (`scripts/check-search-cover.mjs`).
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const modals = new WeakSet<Element>();
type Patched = { showModal: () => void; close: () => void; matches: (selector: string) => boolean };
let restores: RendrePrototype[] = [];
let queryAll: Document['querySelectorAll'] | null = null;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/chats' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  const proto = HTMLDialogElement.prototype as unknown as Patched;
  const { showModal, close, matches } = proto;
  const query = document.querySelectorAll;
  queryAll = query;
  const isModal = (dialog: Element) => modals.has(dialog) && (dialog as HTMLDialogElement).open;
  document.querySelectorAll = ((selector: string) =>
    selector === 'dialog:modal' ? [...query.call(document, 'dialog')].filter(isModal) : query.call(document, selector)) as Document['querySelectorAll'];
  restores = [
    stubPrototype(proto, 'matches', function (this: HTMLDialogElement, selector: string) {
      return selector === ':modal' ? isModal(this) : matches.call(this, selector);
    }),
    stubPrototype(proto, 'showModal', function (this: HTMLDialogElement) {
      modals.add(this);
      showModal.call(this);
    }),
    stubPrototype(proto, 'close', function (this: HTMLDialogElement) {
      modals.delete(this);
      close.call(this);
    }),
  ];
  (HTMLElement.prototype as unknown as { showPopover: () => void }).showPopover = () => undefined;
});

afterAll(async () => {
  await act(async () => {});
  restores.forEach((rendre) => rendre());
  if (queryAll !== null) document.querySelectorAll = queryAll;
  delete (HTMLElement.prototype as unknown as { showPopover?: () => void }).showPopover;
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const call = (display: ActiveCall['display']): ActiveCall => ({
  ...baseCall({ conversationId: 'c-amina', media: 'audio', isGroup: false, title: 'Amina', avatar: null }, 'outgoing', { kind: 'connected' }),
  display,
});

let host: HTMLDivElement;
let root: Root;
let originalError: typeof console.error;
const sheets: HTMLDialogElement[] = [];

beforeEach(() => {
  originalError = console.error;
  console.error = () => {};
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  sheets.splice(0).forEach((sheet) => sheet.remove());
  forgetIncomingForm();
  callStore.setState({ call: null });
  console.error = originalError;
});

const settle = async (): Promise<void> => {
  for (let i = 0; i < 3; i += 1) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
};

const openSheet = async (): Promise<HTMLDialogElement> => {
  const sheet = document.createElement('dialog');
  sheet.setAttribute('data-global-search', '');
  document.body.appendChild(sheet);
  sheets.push(sheet);
  sheet.showModal();
  await settle();
  return sheet;
};

const mountStage = async (display: ActiveCall['display']): Promise<void> => {
  callStore.setState({ call: call(display) });
  await act(async () => root.render(<CallStageLayer />));
  await settle();
};

const setDisplay = async (display: ActiveCall['display']): Promise<void> => {
  await act(async () => callStore.setState({ call: call(display) }));
  await settle();
};

const pillHangUp = async (): Promise<HTMLElement> => {
  for (let i = 0; i < 50; i += 1) {
    const button = document.querySelector<HTMLElement>('[data-call-pill-bar] button[aria-label="Raccrocher"]');
    if (button !== null) return button;
    await settle();
  }
  throw new Error('le bandeau de l’appel réduit ne se monte pas');
};

const stage = (): HTMLDialogElement | null => document.querySelector<HTMLDialogElement>('dialog[data-call-stage]');
const isModal = (dialog: HTMLDialogElement | null): boolean => dialog?.matches(':modal') === true;

describe('l’appel réduit et les modales', () => {
  test('sans modale : l’étage reste porté par `<body>`, hors de la couche supérieure', async () => {
    await mountStage('pill');
    expect(stage()?.parentElement?.parentElement).toBe(document.body);
    expect(stage()?.parentElement?.popover ?? null).toBeNull();
  });

  test('réduit sous la recherche : l’étage passe DANS la modale, en popover, sans être remonté', async () => {
    await mountStage('pill');
    const before = stage();
    const sheet = await openSheet();
    expect(sheet.contains(stage())).toBe(true);
    expect(stage()).toBe(before);
    expect(stage()?.parentElement?.popover).toBe('manual');
    expect(isModal(stage())).toBe(false);
  });

  test('« Agrandir » : l’étage revient sur `<body>` et s’y rouvre en modale ; « Réduire » : il rentre dans la recherche', async () => {
    const sheet = await openSheet();
    await mountStage('pill');
    const before = stage();
    expect(sheet.contains(stage())).toBe(true);

    await setDisplay('full');
    expect(stage()).toBe(before);
    expect(sheet.contains(stage())).toBe(false);
    expect(stage()?.parentElement?.parentElement).toBe(document.body);
    expect(isModal(stage())).toBe(true);
    expect(isModal(sheet)).toBe(true);

    await setDisplay('bubble');
    expect(stage()).toBe(before);
    expect(sheet.contains(stage())).toBe(true);
    expect(isModal(stage())).toBe(false);
    expect(stage()?.open).toBe(true);
  });

  test('la recherche se ferme : l’étage revient sur `<body>`, le même nœud', async () => {
    await mountStage('pill');
    const before = stage();
    const sheet = await openSheet();
    sheet.close();
    await settle();
    expect(stage()).toBe(before);
    expect(stage()?.parentElement?.parentElement).toBe(document.body);
    expect(stage()?.parentElement?.popover ?? null).toBeNull();
  });

  test('démonté avec l’appel, l’étage ne laisse aucun porteur dans la recherche', async () => {
    const sheet = await openSheet();
    await mountStage('pill');
    await act(async () => root.unmount());
    expect(stage()).toBeNull();
    expect(sheet.childElementCount).toBe(0);
    root = createRoot(host);
  });

  test('raccroché depuis le bandeau qui avait le focus : le focus revient au dernier champ focalisé de la recherche, pas au bouton traversé pour l’atteindre', async () => {
    const sheet = await openSheet();
    const other = document.createElement('input');
    const field = document.createElement('input');
    field.type = 'search';
    const tab = document.createElement('button');
    sheet.append(other, field, tab);
    field.focus();
    await mountStage('pill');
    const hangUp = await pillHangUp();
    tab.focus();
    hangUp.focus();
    expect(document.activeElement).toBe(hangUp);

    await act(async () => callStore.setState({ call: null }));
    await settle();
    expect(document.activeElement).toBe(field);
  });

  test('sans dernier champ focalisé dans la recherche, le focus revient à son premier champ', async () => {
    const sheet = await openSheet();
    const first = document.createElement('input');
    sheet.append(document.createElement('button'), first, document.createElement('input'));
    await mountStage('pill');
    const hangUp = await pillHangUp();
    hangUp.focus();

    await act(async () => callStore.setState({ call: null }));
    await settle();
    expect(document.activeElement).toBe(first);
  });

  test('le focus posé ailleurs que dans l’appel n’est pas déplacé quand l’appel finit', async () => {
    const sheet = await openSheet();
    const first = document.createElement('input');
    const second = document.createElement('input');
    sheet.append(first, second);
    await mountStage('pill');
    await pillHangUp();
    second.focus();

    await act(async () => callStore.setState({ call: null }));
    await settle();
    expect(document.activeElement).toBe(second);
  });

  test('l’étage démonté avec l’appel pendant que son bandeau a le focus : le focus revient au champ de la recherche', async () => {
    const sheet = await openSheet();
    const field = document.createElement('input');
    sheet.append(document.createElement('button'), field);
    field.focus();
    await mountStage('pill');
    (await pillHangUp()).focus();

    await act(async () => root.unmount());
    expect(document.activeElement).toBe(field);
    root = createRoot(host);
  });
});
