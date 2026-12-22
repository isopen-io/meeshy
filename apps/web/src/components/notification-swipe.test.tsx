import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { NotificationSwipe } from './notification-swipe';

/**
 * **GLISSER UNE NOTIFICATION VERS LA GAUCHE LA SUPPRIME** (#8960) — la rangée
 * montée en DOM réel : au-delà du seuil, relâcher appelle `onDelete` une fois ;
 * en deçà, rien ; un geste vertical appartient au défilement ; la souris ne
 * glisse pas (elle a le menu) ; le clic qui suit un glissé est avalé.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement | undefined;
let root: Root | undefined;

afterEach(async () => {
  if (root !== undefined) await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

const pointer = (type: string, x: number, y: number, pointerType = 'touch') =>
  new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 3, pointerType, isPrimary: true });

async function monter(onDelete: () => void, onClick: () => void = () => undefined) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root?.render(
      <NotificationSwipe onDelete={onDelete} background="white">
        <button type="button" onClick={onClick}>
          rangée
        </button>
      </NotificationSwipe>,
    ),
  );
  const surface = container.querySelector('[data-notification-swipe]');
  if (surface === null) throw new Error('surface absente');
  return surface;
}

async function glisser(surface: Element, path: readonly (readonly [number, number])[], pointerType = 'touch') {
  const [first, ...rest] = path;
  if (first === undefined) return;
  await act(async () => surface.dispatchEvent(pointer('pointerdown', first[0], first[1], pointerType)));
  for (const [x, y] of rest) await act(async () => surface.dispatchEvent(pointer('pointermove', x, y, pointerType)));
  const last = rest[rest.length - 1] ?? first;
  await act(async () => surface.dispatchEvent(pointer('pointerup', last[0], last[1], pointerType)));
}

const transitionEnd = (propertyName: string): Event =>
  Object.defineProperty(new Event('transitionend', { bubbles: true }), 'propertyName', { value: propertyName });

const sortieFinie = () => container?.querySelector('[data-notification-swipe-content]')?.dispatchEvent(transitionEnd('transform'));

describe('NotificationSwipe', () => {
  test('au-delà de 66 px vers la gauche, relâcher SUPPRIME — une fois', async () => {
    let deleted = 0;
    const surface = await monter(() => (deleted += 1));
    await act(async () => surface.dispatchEvent(pointer('pointerdown', 200, 10)));
    await act(async () => surface.dispatchEvent(pointer('pointermove', 120, 12)));
    expect(container?.querySelector('[data-notification-swipe-indicator]')?.getAttribute('data-notification-swipe-indicator')).toBe('armed');
    await act(async () => surface.dispatchEvent(pointer('pointerup', 120, 12)));
    await act(async () => sortieFinie());
    expect(deleted).toBe(1);
  });

  test('au lâcher armé, la rangée part hors champ en fondu et n’est supprimée qu’à la fin de sa sortie', async () => {
    let deleted = 0;
    const surface = await monter(() => (deleted += 1));
    await glisser(surface, [[200, 10], [120, 12]]);
    const content = container?.querySelector<HTMLElement>('[data-notification-swipe-content]');
    expect(deleted).toBe(0);
    expect(content?.hasAttribute('data-notification-swipe-leaving')).toBe(true);
    expect(content?.style.transform).toContain('100%');
    expect(content?.style.opacity).toBe('0');
    await act(async () => content?.dispatchEvent(transitionEnd('opacity')));
    expect(deleted).toBe(0);
    await act(async () => sortieFinie());
    expect(deleted).toBe(1);
  });

  test('supprimée, la rangée reste hors champ pendant que la liste la replie ; gardée par l’hôte, elle revient', async () => {
    let deleted = 0;
    const surface = await monter(() => (deleted += 1));
    await glisser(surface, [[200, 10], [120, 12]]);
    await act(async () => sortieFinie());
    expect(deleted).toBe(1);
    const content = () => container?.querySelector<HTMLElement>('[data-notification-swipe-content]');
    expect(content()?.style.opacity).toBe('0');
    expect(content()?.style.transform).toContain('100%');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 900)));
    expect(deleted).toBe(1);
    expect(content()?.hasAttribute('data-notification-swipe-leaving')).toBe(false);
    expect(content()?.style.opacity).toBe('');
  });

  test('un second glissé pendant la sortie ne l’interrompt pas : la rangée part et n’est supprimée qu’une fois', async () => {
    let deleted = 0;
    const surface = await monter(() => (deleted += 1));
    await glisser(surface, [[200, 10], [120, 12]]);
    await act(async () => surface.dispatchEvent(pointer('pointerdown', 200, 10)));
    await act(async () => surface.dispatchEvent(pointer('pointermove', 150, 12)));
    const content = container?.querySelector<HTMLElement>('[data-notification-swipe-content]');
    expect(content?.hasAttribute('data-notification-swipe-leaving')).toBe(true);
    expect(content?.style.transition).toContain('var(--motion-rise)');
    await act(async () => surface.dispatchEvent(pointer('pointerup', 150, 12)));
    await act(async () => sortieFinie());
    expect(deleted).toBe(1);
  });

  test('le retour élastique cite le ressort du kit, jamais une courbe écrite à la main', async () => {
    const surface = await monter(() => undefined);
    await glisser(surface, [[200, 10], [160, 10]]);
    const transition = container?.querySelector<HTMLElement>('[data-notification-swipe-content]')?.style.transition ?? '';
    expect(transition).toContain('var(--motion-morph)');
    expect(transition).not.toContain('cubic-bezier');
  });

  test('la corbeille se révèle sans changer de géométrie : pleine largeur, seule l’opacité suit le doigt', async () => {
    const surface = await monter(() => undefined);
    await act(async () => surface.dispatchEvent(pointer('pointerdown', 200, 10)));
    await act(async () => surface.dispatchEvent(pointer('pointermove', 170, 10)));
    const first = container?.querySelector<HTMLElement>('[data-notification-swipe-indicator]');
    const widthBefore = first?.style.width;
    const sizeBefore = first?.style.inlineSize;
    await act(async () => surface.dispatchEvent(pointer('pointermove', 130, 10)));
    const second = container?.querySelector<HTMLElement>('[data-notification-swipe-indicator]');
    expect(second?.style.width).toBe(widthBefore ?? '');
    expect(second?.style.width).toBe('');
    expect(second?.style.inlineSize).toBe(sizeBefore ?? '');
    expect(second?.style.inlineSize).toBe('100%');
  });

  test('relâché avant le seuil, rien n’est supprimé et la rangée revient au repos', async () => {
    let deleted = 0;
    const surface = await monter(() => (deleted += 1));
    await glisser(surface, [[200, 10], [160, 10]]);
    expect(deleted).toBe(0);
    expect(container?.querySelector<HTMLElement>('[data-notification-swipe-content]')?.style.transform ?? '').toBe('');
  });

  test('vers la droite, la rangée ne bouge pas', async () => {
    let deleted = 0;
    const surface = await monter(() => (deleted += 1));
    await glisser(surface, [[10, 10], [120, 10]]);
    expect(deleted).toBe(0);
  });

  test('un glissé vertical appartient au défilement', async () => {
    let deleted = 0;
    const surface = await monter(() => (deleted += 1));
    await glisser(surface, [[200, 10], [120, 80]]);
    expect(deleted).toBe(0);
  });

  test('la souris ne glisse pas — elle a le menu de la rangée', async () => {
    let deleted = 0;
    const surface = await monter(() => (deleted += 1));
    await glisser(surface, [[200, 10], [100, 10]], 'mouse');
    expect(deleted).toBe(0);
  });

  test('le clic qui suit un glissé n’ouvre pas la rangée', async () => {
    let opened = 0;
    const surface = await monter(
      () => undefined,
      () => (opened += 1),
    );
    await glisser(surface, [[200, 10], [160, 10]]);
    await act(async () => container?.querySelector('button')?.click());
    expect(opened).toBe(0);
  });
});

async function monterNonLue(onDelete: () => void, onMarkRead: () => void) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root?.render(
      <NotificationSwipe onDelete={onDelete} background="white" markRead={{ label: 'Marquer comme lue', deleteLabel: 'Supprimer', onMarkRead }}>
        <button type="button">rangée</button>
      </NotificationSwipe>,
    ),
  );
  const surface = container.querySelector('[data-notification-swipe]');
  if (surface === null) throw new Error('surface absente');
  return surface;
}

const actionNamed = (name: string) => container?.querySelector<HTMLButtonElement>(`[data-notification-swipe-actions] button[aria-label="${name}"]`) ?? null;

describe('NotificationSwipe — une notification non lue découvre « Lu » à côté de la corbeille', () => {
  test('glissée puis relâchée, la rangée reste ouverte sur « Lu » et la corbeille ; « Lu » la marque lue et la ramène au repos', async () => {
    let read = 0;
    let deleted = 0;
    const surface = await monterNonLue(
      () => (deleted += 1),
      () => (read += 1),
    );
    await glisser(surface, [[300, 10], [270, 10], [200, 10]]);
    const content = () => container?.querySelector<HTMLElement>('[data-notification-swipe-content]');
    expect(content()?.style.transform).toContain('translateX(-');
    expect(actionNamed('Marquer comme lue')).not.toBeNull();
    expect(actionNamed('Supprimer')).not.toBeNull();
    await act(async () => actionNamed('Marquer comme lue')?.click());
    expect(read).toBe(1);
    expect(deleted).toBe(0);
    expect(content()?.hasAttribute('data-notification-swipe-leaving')).toBe(false);
    expect(content()?.style.transform ?? '').toBe('');
    expect(actionNamed('Marquer comme lue')).toBeNull();
  });

  test('ouverte, la corbeille la fait partir par la sortie du glissé, puis supprime une fois', async () => {
    let deleted = 0;
    const surface = await monterNonLue(
      () => (deleted += 1),
      () => undefined,
    );
    await glisser(surface, [[300, 10], [270, 10], [200, 10]]);
    await act(async () => actionNamed('Supprimer')?.click());
    expect(container?.querySelector('[data-notification-swipe-leaving]')).not.toBeNull();
    await act(async () => sortieFinie());
    expect(deleted).toBe(1);
  });

  test('un glissé jusqu’au bout supprime, comme sur iOS', async () => {
    let deleted = 0;
    const surface = await monterNonLue(
      () => (deleted += 1),
      () => undefined,
    );
    await glisser(surface, [[380, 10], [350, 10], [0, 10]]);
    await act(async () => sortieFinie());
    expect(deleted).toBe(1);
  });

  test('sans notification à marquer, aucune action « Lu » n’est découverte', async () => {
    const surface = await monter(() => undefined);
    await act(async () => surface.dispatchEvent(pointer('pointerdown', 200, 10)));
    await act(async () => surface.dispatchEvent(pointer('pointermove', 150, 10)));
    expect(container?.querySelector('[data-notification-swipe-actions]')).toBeNull();
  });
});
