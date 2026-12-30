import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ParticipantPermissions } from '@meeshy/shared/types/participant';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { readFileSync } from 'node:fs';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import type { SafeStorage } from '@/lib/storage';
import { composerFoldMemory, type ComposerFoldMemory } from '@/lib/view/composer-fold-memory';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Composer } from './composer';
import { COMPOSER_LINE_GLYPHS } from './glyphs-composer-line';
import { ThreadComposerChrome } from './thread-composer-chrome';

/**
 * #16341 (et #9955 côté web) — LA BARRE D'UNE CONVERSATION SE REPLIE, ET LA
 * CONVERSATION S'EN SOUVIENT. Le ⌄, tout à droite, la réduit à une bulle ; la
 * bulle la rouvre ; le brouillon reste monté. Revenir dans la conversation, ou
 * recharger, la retrouve repliée ; une autre conversation reste dépliée.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const disk = (): SafeStorage => {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
};

function mount(conversationId: string, memory: ComposerFoldMemory, onSend: () => void = () => {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() =>
    root.render(
      <ThreadComposerChrome fold={{ conversationId, memory }}>
        <Composer onSend={onSend} />
      </ThreadComposerChrome>,
    ),
  );
  const field = () => container.querySelector<HTMLTextAreaElement>('[aria-label="Écrire un message"]')!;
  act(() => {
    field().value = 'brouillon';
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => field().blur());
  return {
    container,
    field,
    folded: () => container.querySelector('[data-composer-unfold]') !== null,
    click: (selector: string) => act(() => container.querySelector<HTMLElement>(selector)!.click()),
    close: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('le repli de la barre d’une conversation (#16341)', () => {
  test('dépliée par défaut, le ⌄ tout à droite porte son libellé', () => {
    const view = mount('c-1', composerFoldMemory(disk()));
    expect(view.folded()).toBe(false);
    expect(view.container.querySelector('[data-composer-fold]')?.getAttribute('aria-label')).toBe('Réduire la barre de message');
    view.close();
  });

  test('le ⌄ replie en une bulle, le brouillon reste monté, la bulle rouvre', () => {
    const view = mount('c-1', composerFoldMemory(disk()));
    view.click('[data-composer-fold]');
    expect(view.folded()).toBe(true);
    expect(view.container.querySelector('[data-composer-unfold]')?.getAttribute('aria-label')).toBe('Afficher la barre de message, Un message attend');
    expect(view.container.querySelector('[data-composer-pending-dot]')).not.toBeNull();
    expect(view.container.querySelector('[data-composer-fold]')).toBeNull();
    expect(view.field().value).toBe('brouillon');
    view.click('[data-composer-unfold]');
    expect(view.folded()).toBe(false);
    view.close();
  });

  test('revenir dans la conversation (ou recharger) la retrouve repliée ; une autre reste dépliée', () => {
    const storage = disk();
    const first = mount('c-1', composerFoldMemory(storage));
    first.click('[data-composer-fold]');
    first.close();
    const again = mount('c-1', composerFoldMemory(storage));
    expect(again.folded()).toBe(true);
    again.close();
    const other = mount('c-2', composerFoldMemory(storage));
    expect(other.folded()).toBe(false);
    other.close();
  });

  test('rouvrir s’en souvient aussi', () => {
    const storage = disk();
    const first = mount('c-1', composerFoldMemory(storage));
    first.click('[data-composer-fold]');
    first.click('[data-composer-unfold]');
    first.close();
    const again = mount('c-1', composerFoldMemory(storage));
    expect(again.folded()).toBe(false);
    again.close();
  });

  test('une saisie qui commence (focus sur le champ, ex. « Répondre ») rouvre la barre', () => {
    const view = mount('c-1', composerFoldMemory(disk()));
    view.click('[data-composer-fold]');
    act(() => view.field().focus());
    expect(view.folded()).toBe(false);
    view.close();
  });

  test('« Réduire », l’action nommée du glissé, vit dans la ligne, cible de 44 px peinte au seul focus clavier (§ D4)', () => {
    const view = mount('c-1', composerFoldMemory(disk()));
    const fold = view.container.querySelector<HTMLElement>('[data-composer-fold]');
    expect(fold?.closest('[data-composer-line]')).not.toBeNull();
    expect(fold?.className).toContain('sr-only');
    expect(fold?.className).toContain('focus-visible:not-sr-only');
    expect(fold?.style.width).toBe('44px');
    expect(fold?.getAttribute('aria-controls')).toBe(view.container.querySelector('[data-composer-fold-body]')?.id ?? null);
    view.close();
  });

  test('glisser le (+) vers le bas replie la barre ; un glissé court la laisse, et n’ouvre pas le panneau (§ D1, D2)', () => {
    const view = mount('c-1', composerFoldMemory(disk()));
    const handle = view.container.querySelector<HTMLElement>('[data-composer-reduce]')!;
    const fire = (type: string, y: number) =>
      act(() => {
        handle.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, clientX: 10, clientY: y }));
      });
    fire('pointerdown', 100);
    fire('pointermove', 120);
    fire('pointerup', 120);
    expect(view.folded()).toBe(false);
    fire('pointerdown', 100);
    fire('pointermove', 170);
    fire('pointerup', 170);
    expect(view.folded()).toBe(true);
    view.close();
  });

  test('le glissé ne part que de (+) : ni Envoyer ni le sticker ne portent la poignée (§ D1, retour porteur #24546)', () => {
    const view = mount('c-1', composerFoldMemory(disk()));
    const handles = Array.from(view.container.querySelectorAll<HTMLElement>('[data-composer-reduce]'));
    expect(handles.length).toBe(1);
    expect(handles[0]?.querySelector('[data-composer-attach-glyph]')).not.toBeNull();
    expect(view.container.querySelector('[data-composer-send-slot]')?.hasAttribute('data-composer-reduce')).toBe(false);
    view.close();
  });

  test('glisser Envoyer vers le bas ne replie rien, et le clic envoie (§ D1)', () => {
    const sent: string[] = [];
    const view = mount('c-1', composerFoldMemory(disk()), () => void sent.push('sent'));
    const send = view.container.querySelector<HTMLElement>('[data-composer-send]')!;
    const fire = (type: string, y: number) =>
      act(() => {
        send.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 3, clientX: 10, clientY: y }));
      });
    fire('pointerdown', 100);
    fire('pointermove', 170);
    fire('pointerup', 170);
    act(() => send.click());
    expect(view.folded()).toBe(false);
    expect(sent).toEqual(['sent']);
    view.close();
  });

  test('un toucher d’Envoyer, sans glissé, envoie toujours', () => {
    const sent: string[] = [];
    const view = mount('c-1', composerFoldMemory(disk()), () => void sent.push('sent'));
    const send = view.container.querySelector<HTMLElement>('[data-composer-send]')!;
    act(() => {
      send.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 4, clientX: 10, clientY: 100 }));
      send.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 4, clientX: 10, clientY: 101 }));
    });
    act(() => send.click());
    expect(view.folded()).toBe(false);
    expect(sent).toEqual(['sent']);
    view.close();
  });

  for (const [dx, dy] of [
    [8, 0],
    [0, -8],
    [12, 3],
  ] as const) {
    test(`un toucher du (+) qui dérive de (${dx}, ${dy}) px n’est pas un glissé : il ouvre le panneau`, () => {
      const view = mount('c-1', composerFoldMemory(disk()));
      const handle = view.container.querySelector<HTMLElement>('[data-composer-reduce]')!;
      const plus = handle.querySelector<HTMLButtonElement>('button')!;
      const fire = (type: string, x: number, y: number) =>
        act(() => {
          plus.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 9, clientX: x, clientY: y }));
        });
      fire('pointerdown', 100, 100);
      fire('pointermove', 100 + dx, 100 + dy);
      fire('pointerup', 100 + dx, 100 + dy);
      act(() => plus.click());
      expect(view.folded()).toBe(false);
      expect(plus.getAttribute('aria-expanded')).toBe('true');
      view.close();
    });
  }

  test('un appui sans glissé ne capture pas le pointeur : le clic revient au (+), seul un glissé le capture', () => {
    const view = mount('c-1', composerFoldMemory(disk()));
    const handle = view.container.querySelector<HTMLElement>('[data-composer-reduce]')!;
    const captured: number[] = [];
    handle.setPointerCapture = (pointerId: number) => {
      captured.push(pointerId);
    };
    const fire = (type: string, y: number) =>
      act(() => {
        handle.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, clientX: 10, clientY: y }));
      });
    fire('pointerdown', 100);
    fire('pointermove', 103);
    expect(captured).toEqual([]);
    fire('pointerup', 103);
    fire('pointerdown', 100);
    fire('pointermove', 130);
    expect(captured).toEqual([7]);
    fire('pointerup', 130);
    view.close();
  });

  test('sans texte ni vocal ni citation, la bulle repliée ne porte aucun point (§ D3)', () => {
    const view = mount('c-1', composerFoldMemory(disk()));
    act(() => {
      view.field().value = '';
      view.field().dispatchEvent(new Event('input', { bubbles: true }));
    });
    view.click('[data-composer-fold]');
    expect(view.container.querySelector('[data-composer-pending-dot]')).toBeNull();
    view.close();
  });

  test('pendant qu’on compose, le ⌄ se retire ; il revient quand le champ est quitté', () => {
    const view = mount('c-1', composerFoldMemory(disk()));
    act(() => view.field().focus());
    expect(view.container.querySelector('[data-composer-fold]')).toBeNull();
    act(() => view.field().blur());
    expect(view.container.querySelector('[data-composer-fold]')).not.toBeNull();
    view.close();
  });

  test('sans conversation (le bandeau qui remplace la barre), aucun repli n’est offert', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => root.render(<ThreadComposerChrome><p>verrou</p></ThreadComposerChrome>));
    expect(container.querySelector('[data-composer-fold]')).toBeNull();
    act(() => root.unmount());
    container.remove();
  });
});

/**
 * LE REPLI NE TRAVERSE PAS LE `memo` DU COMPOSEUR (revue de #24570, constat `optimisation-composer-fold-contexte-rerend`)
 * — `thread.tsx` se redessine à chaque image de défilement ; `Composer` est `memo` pour ne pas repasser par son corps
 * (#6175). Il lit le contexte du repli (`useComposerFold`, le glissé du (+)) : une valeur de contexte NEUVE à chaque
 * rendu de l'hôte forçait ce corps à chaque image. On compte les lectures d'un droit que le corps lit à chaque passage
 * (`canSendImages`, la caméra de la ligne) : zéro tant que les props sont égales.
 */
describe('le contexte du repli garde le composeur `memo` au repos', () => {
  test('N rendus de l’hôte à props égales : le corps du composeur ne s’exécute pas', () => {
    const reads = { count: 0 };
    const rights: ParticipantPermissions = {
      canSendMessages: true,
      canSendFiles: true,
      get canSendImages() {
        reads.count += 1;
        return true;
      },
      canSendVideos: true,
      canSendAudios: true,
      canSendLocations: true,
      canSendLinks: true,
    };
    const memory = composerFoldMemory(disk());
    const onSend = () => {};
    const redraw: { current: () => void } = { current: () => {} };
    function Host() {
      const [, setFrame] = useState(0);
      redraw.current = () => setFrame((n) => n + 1);
      return (
        <ThreadComposerChrome fold={{ conversationId: 'c-1', memory }}>
          <Composer onSend={onSend} rights={rights} />
        </ThreadComposerChrome>
      );
    }
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => root.render(<Host />));
    expect(reads.count > 0).toBe(true);
    const before = reads.count;
    for (let frame = 0; frame < 20; frame += 1) act(() => redraw.current());
    expect(reads.count - before).toBe(0);
    act(() => root.unmount());
    container.remove();
  });
});

describe('la bulle de réouverture est un verre du kit qui rebondit, et le repli se sent', () => {
  test('la bulle est un disque de verre du kit à 44 px, glyphe à l’encre du thème, qui contrôle le corps', () => {
    const view = mount('c-1', composerFoldMemory(disk()));
    view.click('[data-composer-fold]');
    const bubble = view.container.querySelector<HTMLElement>('[data-composer-unfold]');
    expect(bubble?.classList.contains('kit-btn')).toBe(true);
    expect(bubble?.style.background).toBe('');
    expect(bubble?.getAttribute('aria-expanded')).toBe('false');
    expect(bubble?.getAttribute('aria-controls')).toBe(view.container.querySelector('[data-composer-fold-body]')?.id ?? null);
    expect(bubble?.style.getPropertyValue('--kit-btn-ink')).toBe('var(--color-ios-ink)');
    expect(bubble?.closest('[data-composer-unfold-pop]')).not.toBeNull();
    expect(bubble?.querySelector('svg path')?.getAttribute('d')).toBe(/ d="([^"]+)"/u.exec(COMPOSER_LINE_GLYPHS.chatCircleFill.body)?.[1] ?? 'absent');
    view.close();
  });

  test('replier et rouvrir vibrent léger, une fois chacun', () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    const view = mount('c-1', composerFoldMemory(disk()));
    view.click('[data-composer-fold]');
    view.click('[data-composer-unfold]');
    installHapticsDriver(null);
    expect(cues).toEqual(['light', 'light']);
    view.close();
  });

  test('la bulle entre en rebond, en fondu seul sous mouvement réduit', () => {
    const css = readFileSync(new URL('../styles/thread-composer.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\[data-composer-unfold-pop\]\s*\{\s*animation:\s*composer-unfold-pop var\(--motion-morph-duration\) var\(--motion-morph\)/);
    expect(css).toMatch(/@keyframes composer-unfold-pop/);
  });
});
