import { readFileSync } from 'node:fs';

import type { Virtualizer } from '@tanstack/react-virtual';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import type { ConversationReadingMode } from '@meeshy/shared/types/reading-modes';

import type { Message } from '@/lib/api/types';
import type { Viewer } from '@/lib/api/viewer';
import { place } from '@/lib/grouping';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { ThreadScene } from '@/lib/reading-mode/scene';
import { ARRIVAL_COURSE_MIN_PX, ARRIVAL_MOTION_CURVE, ARRIVAL_MOTION_MS, ARRIVAL_REVEAL_FRACTION } from '@/lib/view/arrival-motion';
import { FLAG_HANDOFF_IN_START, FLAG_HANDOFF_OUT_END } from '@/lib/view/flag-handoff';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { translationHostOf, WithTranslation } from '@/test-support/message-translation';
import { stubPrototype } from '@/test-support/prototype-patch';

import { ThreadModes } from './thread-modes';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => {
  mounter.unmountAll();
  Reflect.deleteProperty(window, 'matchMedia');
});

const ROW = 88;
const FLAGS = 26;
const VIEWPORT = 400;
const FLOOR = 700;
const OLD = 3_600_000;

const messageOf = (id: string, params: { readonly ageMs: number; readonly translated?: boolean; readonly senderId?: string }): Message =>
  ({
    id,
    conversationId: 'c-course',
    senderId: params.senderId ?? 'u-amina',
    content: `Message ${id}`,
    originalLanguage: 'en',
    messageType: 'text',
    messageSource: 'user',
    isEdited: false,
    isViewOnce: false,
    maxViewOnceCount: 1,
    viewOnceCount: 0,
    isBlurred: false,
    deliveredCount: 1,
    readCount: 1,
    reactionCount: 0,
    isEncrypted: false,
    createdAt: new Date(Date.now() - params.ageMs),
    updatedAt: new Date(Date.now() - params.ageMs),
    timestamp: new Date(Date.now() - params.ageMs),
    translations:
      params.translated === true
        ? [{ id: `t-${id}`, messageId: id, targetLanguage: 'fr', translatedContent: `Traduit ${id}`, translationModel: 'medium', createdAt: new Date(Date.now() - params.ageMs) }]
        : [],
  }) as unknown as Message;

type Stage = { top: number; total: number; liBottom: number };

const scrollerOf = (stage: Stage) => {
  const element = document.createElement('div');
  Object.defineProperty(element, 'scrollHeight', { get: () => stage.total });
  Object.defineProperty(element, 'clientHeight', { get: () => VIEWPORT });
  Object.defineProperty(element, 'scrollTop', { get: () => stage.top, set: (value: number) => void (stage.top = Math.min(value, stage.total - VIEWPORT)) });
  return element;
};

const VIEWER = { id: 'u-viewer', username: 'viewer', displayName: 'Vous' } as unknown as Viewer;
/** Seul ce qui est déjà traduit porte l'action : la traduction qui arrive la fait paraître. */
const TRANSLATION = translationHostOf([], { canRequest: () => false });
const SCENE = { elected: null, noteProgrammaticScroll: () => {} } as unknown as ThreadScene;

const view = (params: {
  readonly messages: readonly Message[];
  readonly stage: Stage;
  readonly scroller: HTMLElement;
  readonly mode?: ConversationReadingMode;
  readonly starts?: readonly number[];
}) => {
  const placed = place(params.messages, { locale: 'fr', translationOf: (message) => ((message.translations ?? []).length > 0 ? { action: 'show-original' } : { action: 'none' }) });
  const starts = params.starts ?? placed.map((_unused, index) => index * ROW);
  params.stage.total = (starts.at(-1) ?? 0) + ROW;
  const virtualizer = {
    scrollElement: params.scroller,
    getTotalSize: () => params.stage.total,
    getVirtualItems: () => placed.map((_unused, index) => ({ index, start: starts[index] ?? 0, end: (starts[index] ?? 0) + ROW, size: ROW, key: index, lane: 0 })),
    measureElement: () => {},
  } as unknown as Virtualizer<HTMLElement, Element>;
  return (
    <WithTranslation host={TRANSLATION}>
    <ThreadModes
      mode={params.mode ?? 'script'}
      viewer={VIEWER}
      placed={placed}
      virtualizer={virtualizer}
      scene={SCENE}
      readerLanguages={['fr']}
      group={false}
      highlightedId={null}
      expiredIds={new Set()}
      jumpToMessage={() => {}}
      typists={[]}
    />
    </WithTranslation>
  );
};

type Played = { readonly row: string; readonly from: string; readonly to: string; readonly duration: unknown; readonly easing: unknown };

const record = (stage: Stage, scroller: HTMLElement) => {
  const played: Played[] = [];
  const proto = HTMLElement.prototype;
  const rendreAnimate = stubPrototype(proto, 'animate', function animate(this: HTMLElement, keyframes: readonly Keyframe[], options?: KeyframeAnimationOptions) {
    played.push({
      row: this.querySelector('[data-row]')?.getAttribute('data-row') ?? '',
      from: String(keyframes[0]?.transform),
      to: String(keyframes[1]?.transform),
      duration: options?.duration,
      easing: options?.easing,
    });
    return { cancel: () => {}, playState: 'running' };
  });
  const rectOf = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) });
  const rendreRect = stubPrototype(proto, 'getBoundingClientRect', function rect(this: HTMLElement) {
    if (this === scroller) return rectOf(FLOOR - VIEWPORT, FLOOR);
    if (this.tagName === 'OL') return rectOf(-stage.top, -stage.top);
    if (this.tagName === 'LI') return rectOf(stage.liBottom - ROW, stage.liBottom);
    return rectOf(0, 0);
  });
  return {
    played,
    restore: () => {
      rendreRect();
      rendreAnimate();
    },
  };
};

const reduceMotion = (): void => {
  const reduced = (query: string) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  });
  Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: reduced });
};

const mounted = async (params: { readonly liBottom?: number; readonly mode?: ConversationReadingMode; readonly before: readonly Message[] }) => {
  const stage: Stage = { top: 0, total: 0, liBottom: params.liBottom ?? FLOOR - 96 };
  const scroller = scrollerOf(stage);
  const recording = record(stage, scroller);
  const render = (messages: readonly Message[], starts?: readonly number[]) =>
    view({ messages, stage, scroller, ...(params.mode === undefined ? {} : { mode: params.mode }), ...(starts === undefined ? {} : { starts }) });
  const first = render(params.before);
  stage.top = stage.total - VIEWPORT;
  const host = await mounter.mount(first);
  return { host, render, recording, stage };
};

const base = () => [messageOf('m-1', { ageMs: OLD }), messageOf('m-2', { ageMs: OLD }), messageOf('m-3', { ageMs: OLD })];
const courseOf = (host: HTMLElement): string => host.querySelector<HTMLElement>('[data-arriving]')?.style.getPropertyValue('--arrival-course') ?? '';

describe('un message arrivé part du bas de la page (#25180)', () => {
  for (const mode of ['bubbles', 'focal', 'script'] as const) {
    test(`${mode} : la rangée reçoit sa course, du bord bas du fil à sa place`, async () => {
      const { host, render, recording } = await mounted({ mode, before: base() });
      try {
        await mounter.rerender(host, render([...base(), messageOf('m-4', { ageMs: 0 })]));
        expect(courseOf(host)).toBe('96px');
      } finally {
        recording.restore();
      }
    });
  }

  test('la course est bornée à une demi-fenêtre', async () => {
    const { host, render, recording } = await mounted({ liBottom: -4000, before: base() });
    try {
      await mounter.rerender(host, render([...base(), messageOf('m-4', { ageMs: 0 })]));
      expect(courseOf(host)).toBe(`${window.innerHeight / 2}px`);
    } finally {
      recording.restore();
    }
  });

  test('la course ne se remesure pas en plein vol : un rendu de plus garde celle du départ', async () => {
    const { host, render, recording, stage } = await mounted({ before: base() });
    try {
      const fresh = messageOf('m-4', { ageMs: 0 });
      await mounter.rerender(host, render([...base(), fresh]));
      stage.liBottom = FLOOR - 10;
      await mounter.rerender(host, render([...base(), { ...fresh, readCount: 2 }]));
      expect(courseOf(host)).toBe('96px');
    } finally {
      recording.restore();
    }
  });

  test('les voisines glissent sur la durée et la courbe de l’arrivée : le fil monte d’un seul mouvement', async () => {
    const { host, render, recording } = await mounted({ before: base() });
    try {
      await mounter.rerender(host, render([...base(), messageOf('m-4', { ageMs: 0 })]));
      expect(recording.played.map((p) => p.row)).toEqual(['m-1', 'm-2', 'm-3']);
      expect(recording.played.every((p) => p.duration === ARRIVAL_MOTION_MS && p.easing === ARRIVAL_MOTION_CURVE)).toBe(true);
    } finally {
      recording.restore();
    }
  });

  test('« Réduire les animations » : aucune course, aucun glissement', async () => {
    reduceMotion();
    const { host, render, recording } = await mounted({ before: base() });
    try {
      await mounter.rerender(host, render([...base(), messageOf('m-4', { ageMs: 0 })]));
      expect(host.querySelector('[data-arriving]')).toBeNull();
      expect(recording.played).toEqual([]);
    } finally {
      recording.restore();
    }
  });
});

const vanishing = (host: HTMLElement): readonly string[] =>
  [...host.querySelectorAll('[data-flags-vanishing]')].map((node) => node.closest('[data-row]')?.getAttribute('data-row') ?? '');
const appearing = (host: HTMLElement): readonly string[] =>
  [...host.querySelectorAll('[data-flags-appearing]')].map((node) => node.closest('[data-row]')?.getAttribute('data-row') ?? '');
const flagsOf = (host: HTMLElement, row: string): number => host.querySelectorAll(`[data-row="${row}"] [data-kit-translation-mark]`).length;
const waited = (ms: number): Promise<void> => act(async () => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const pastTheFadeOut = (): Promise<void> => waited(ARRIVAL_MOTION_MS * FLAG_HANDOFF_OUT_END + 60);
const pastTheHold = (): Promise<void> => waited(ARRIVAL_MOTION_MS + 60);

const carried = () => [messageOf('m-1', { ageMs: OLD, senderId: 'u-bob' }), messageOf('m-2', { ageMs: 5000, translated: true })];
const REACTED_GLYPH = '👍';
const reacted = () => [
  messageOf('m-1', { ageMs: OLD, senderId: 'u-bob' }),
  { ...messageOf('m-2', { ageMs: 5000, translated: true }), reactionSummary: { [REACTED_GLYPH]: 2 }, reactionCount: 2 } as Message,
];
const bottomLineOf = (host: HTMLElement, row: string): HTMLElement | null => host.querySelector<HTMLElement>(`[data-row="${row}"] [data-row-bottom-line]`);
const chipOf = (host: HTMLElement, row: string): Element | null => [...(bottomLineOf(host, row)?.children ?? [])].find((child) => child.textContent?.includes(REACTED_GLYPH) === true) ?? null;

describe('les drapeaux d’une suite changent de porteur sur place (#25180)', () => {
  for (const mode of ['focal', 'script'] as const) {
    test(`${mode} : le message traduit qui rejoint la suite — les drapeaux s’effacent chez l’ancien porteur et paraissent chez le nouveau`, async () => {
      const { host, render, recording } = await mounted({ mode, before: carried() });
      try {
        expect(flagsOf(host, 'm-2')).toBe(1);
        await mounter.rerender(host, render([...carried(), messageOf('m-3', { ageMs: 0, translated: true })]));
        expect(vanishing(host)).toEqual(['m-2']);
        expect(appearing(host)).toEqual(['m-3']);
        expect(flagsOf(host, 'm-2')).toBe(1);
        expect(flagsOf(host, 'm-3')).toBe(1);
      } finally {
        recording.restore();
      }
    });
  }

  test('les drapeaux qui s’effacent ne tiennent aucune place, ne se lisent pas et ne se touchent pas', async () => {
    const { host, render, recording } = await mounted({ before: carried() });
    try {
      await mounter.rerender(host, render([...carried(), messageOf('m-3', { ageMs: 0, translated: true })]));
      const ghost = host.querySelector<HTMLElement>('[data-flags-vanishing]');
      expect(ghost?.style.height).toBe('0px');
      expect(ghost?.getAttribute('aria-hidden')).toBe('true');
      expect(ghost?.hasAttribute('inert')).toBe(true);
      expect(ghost?.classList.contains('thread-flags-vanishing')).toBe(true);
      expect(host.querySelector('[data-flags-appearing]')?.classList.contains('thread-flags-appearing')).toBe(true);
    } finally {
      recording.restore();
    }
  });

  test('passé le fondu sortant, les drapeaux effacés quittent le fil', async () => {
    const { host, render, recording } = await mounted({ before: carried() });
    try {
      await mounter.rerender(host, render([...carried(), messageOf('m-3', { ageMs: 0, translated: true })]));
      await pastTheFadeOut();
      expect(vanishing(host)).toEqual([]);
      expect(flagsOf(host, 'm-2')).toBe(0);
    } finally {
      recording.restore();
    }
  });

  test('la traduction du dernier message arrive plus tard : même passage, et les rangées décalées glissent sur la durée de l’arrivée', async () => {
    const late = messageOf('m-3', { ageMs: 5000 });
    const { host, render, recording } = await mounted({ before: [...carried(), late] });
    try {
      await pastTheHold();
      const translated = [...carried(), messageOf('m-3', { ageMs: 5000, translated: true })];
      await mounter.rerender(host, render(translated));
      expect(vanishing(host)).toEqual(['m-2']);
      expect(appearing(host)).toEqual(['m-3']);
      expect(recording.played).toEqual([]);
      await mounter.rerender(host, render(translated, [0, ROW, 2 * ROW - FLAGS]));
      expect(recording.played).toEqual([
        { row: 'm-3', from: `translateY(${2 * ROW}px)`, to: `translateY(${2 * ROW - FLAGS}px)`, duration: ARRIVAL_MOTION_MS, easing: ARRIVAL_MOTION_CURVE },
      ]);
    } finally {
      recording.restore();
    }
  });

  test('passé la tenue, plus rien ne joue : une rangée remontée ne rejoue pas le passage', async () => {
    const { host, render, recording } = await mounted({ before: carried() });
    try {
      const joined = [...carried(), messageOf('m-3', { ageMs: 0, translated: true })];
      await mounter.rerender(host, render(joined));
      await pastTheHold();
      await mounter.rerender(host, render(joined.map((m) => ({ ...m }))));
      expect(vanishing(host)).toEqual([]);
      expect(appearing(host)).toEqual([]);
    } finally {
      recording.restore();
    }
  });

  test('un rattrapage (message ancien ajouté d’un coup) : les drapeaux changent de porteur sans animation', async () => {
    const { host, render, recording } = await mounted({ before: carried() });
    try {
      await mounter.rerender(host, render([...carried(), messageOf('m-3', { ageMs: 60_000, translated: true })]));
      expect(vanishing(host)).toEqual([]);
      expect(appearing(host)).toEqual([]);
      expect(flagsOf(host, 'm-2')).toBe(0);
      expect(flagsOf(host, 'm-3')).toBe(1);
    } finally {
      recording.restore();
    }
  });

  test('premier rendu : aucun passage', async () => {
    const { host, recording } = await mounted({ before: [...carried(), messageOf('m-3', { ageMs: 4000, translated: true })] });
    try {
      expect(vanishing(host)).toEqual([]);
      expect(appearing(host)).toEqual([]);
    } finally {
      recording.restore();
    }
  });

  test('« Réduire les animations », à l’arrivée : rien ne joue, comme l’arrivée elle-même', async () => {
    reduceMotion();
    const { host, render, recording } = await mounted({ before: carried() });
    try {
      await mounter.rerender(host, render([...carried(), messageOf('m-3', { ageMs: 0, translated: true })]));
      expect(vanishing(host)).toEqual([]);
      expect(appearing(host)).toEqual([]);
      expect(flagsOf(host, 'm-2')).toBe(0);
      expect(recording.played).toEqual([]);
    } finally {
      recording.restore();
    }
  });

  test('« Réduire les animations », quand la traduction atterrit : les anciens drapeaux partent d’un coup, les nouveaux en fondu, rien ne glisse', async () => {
    reduceMotion();
    const { host, render, recording } = await mounted({ before: [...carried(), messageOf('m-3', { ageMs: 5000 })] });
    try {
      const translated = [...carried(), messageOf('m-3', { ageMs: 5000, translated: true })];
      await mounter.rerender(host, render(translated));
      await mounter.rerender(host, render(translated, [0, ROW, 2 * ROW - FLAGS]));
      expect(vanishing(host)).toEqual([]);
      expect(flagsOf(host, 'm-2')).toBe(0);
      expect(appearing(host)).toEqual(['m-3']);
      expect(recording.played).toEqual([]);
    } finally {
      recording.restore();
    }
  });

  test('en bulles, le pied n’est pas concerné', async () => {
    const { host, render, recording } = await mounted({ mode: 'bubbles', before: carried() });
    try {
      await mounter.rerender(host, render([...carried(), messageOf('m-3', { ageMs: 0, translated: true })]));
      expect(vanishing(host)).toEqual([]);
      expect(appearing(host)).toEqual([]);
    } finally {
      recording.restore();
    }
  });
});

describe('un ancien porteur qui a des réactions voit ses drapeaux se fondre en place, ses réactions ne bougent pas (#26609)', () => {
  const joined = () => [...reacted(), messageOf('m-3', { ageMs: 0, translated: true })];

  for (const mode of ['focal', 'script'] as const) {
    test(`${mode} : les drapeaux de l’ancien porteur s’effacent là où ils sont, ceux du nouveau paraissent, la ligne et les réactions restent les mêmes nœuds`, async () => {
      const { host, render, recording } = await mounted({ mode, before: reacted() });
      try {
        const line = bottomLineOf(host, 'm-2');
        const chip = chipOf(host, 'm-2');
        expect(chip).not.toBeNull();
        expect(flagsOf(host, 'm-2')).toBe(1);
        await mounter.rerender(host, render(joined()));
        expect(vanishing(host)).toEqual(['m-2']);
        expect(appearing(host)).toEqual(['m-3']);
        expect(flagsOf(host, 'm-2')).toBe(1);
        expect(flagsOf(host, 'm-3')).toBe(1);
        expect(bottomLineOf(host, 'm-2')).toBe(line);
        expect(chipOf(host, 'm-2')).toBe(chip);
      } finally {
        recording.restore();
      }
    });
  }

  test('les drapeaux qui s’effacent gardent leur place dans la ligne — les réactions ne glissent pas pendant le fondu — et ne se lisent ni ne se touchent', async () => {
    const { host, render, recording } = await mounted({ before: reacted() });
    try {
      await mounter.rerender(host, render(joined()));
      const ghost = host.querySelector<HTMLElement>('[data-row="m-2"] [data-flags-vanishing]');
      expect(ghost).not.toBeNull();
      expect(ghost?.style.height).toBe('');
      expect(ghost?.getAttribute('aria-hidden')).toBe('true');
      expect(ghost?.hasAttribute('inert')).toBe(true);
      expect(ghost?.classList.contains('thread-flags-vanishing')).toBe(true);
      expect(ghost?.nextElementSibling).toBe(chipOf(host, 'm-2'));
    } finally {
      recording.restore();
    }
  });

  test('passé le fondu sortant, les drapeaux effacés quittent la ligne et les réactions restent', async () => {
    const { host, render, recording } = await mounted({ before: reacted() });
    try {
      const line = bottomLineOf(host, 'm-2');
      const chip = chipOf(host, 'm-2');
      await mounter.rerender(host, render(joined()));
      await pastTheFadeOut();
      expect(vanishing(host)).toEqual([]);
      expect(flagsOf(host, 'm-2')).toBe(0);
      expect(bottomLineOf(host, 'm-2')).toBe(line);
      expect(chipOf(host, 'm-2')).toBe(chip);
    } finally {
      recording.restore();
    }
  });

  test('un rattrapage (message ancien ajouté d’un coup) : les drapeaux de l’ancien porteur partent sans fondu, les réactions restent', async () => {
    const { host, render, recording } = await mounted({ before: reacted() });
    try {
      const chip = chipOf(host, 'm-2');
      await mounter.rerender(host, render([...reacted(), messageOf('m-3', { ageMs: 60_000, translated: true })]));
      expect(vanishing(host)).toEqual([]);
      expect(appearing(host)).toEqual([]);
      expect(flagsOf(host, 'm-2')).toBe(0);
      expect(chipOf(host, 'm-2')).toBe(chip);
    } finally {
      recording.restore();
    }
  });

  test('« Réduire les animations » : les anciens drapeaux partent d’un coup, aucun fondu ne joue, les réactions restent', async () => {
    reduceMotion();
    const { host, render, recording } = await mounted({ before: reacted() });
    try {
      const chip = chipOf(host, 'm-2');
      await mounter.rerender(host, render(joined()));
      expect(vanishing(host)).toEqual([]);
      expect(flagsOf(host, 'm-2')).toBe(0);
      expect(chipOf(host, 'm-2')).toBe(chip);
    } finally {
      recording.restore();
    }
  });
});

describe('la feuille qui joue la course et le passage', () => {
  const sheet = readFileSync(new URL('../styles/thread-scene.css', import.meta.url).pathname, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const blockOf = (head: string): string => {
    const start = sheet.indexOf(head);
    return start === -1 ? '' : sheet.slice(start, sheet.indexOf('\n}\n', start));
  };
  const flat = (css: string): string => css.replace(/\s+/g, ' ');
  const percent = (fraction: number): string => `${Math.round(fraction * 100)}%`;
  const timing = `${ARRIVAL_MOTION_MS}ms ${ARRIVAL_MOTION_CURVE}`;

  test('la rangée part de sa course mesurée, la course minimale à défaut', () => {
    expect(flat(blockOf('@keyframes thread-row-arrive'))).toContain(`transform: translateY(var(--arrival-course, ${ARRIVAL_COURSE_MIN_PX}px))`);
  });

  test('l’opacité est entière à la fin de la première partie, et la translation court d’un seul trait', () => {
    const keyframes = flat(blockOf('@keyframes thread-row-arrive'));
    expect(keyframes).toContain(`${percent(ARRIVAL_REVEAL_FRACTION)} { opacity: 1; }`);
    expect(keyframes.match(/transform/g)?.length).toBe(2);
  });

  test('les drapeaux s’effacent sur la première partie, paraissent sur la dernière, même durée et même courbe que l’arrivée', () => {
    expect(flat(blockOf('.thread-flags-vanishing {'))).toContain(`animation: thread-flags-vanish ${timing} both`);
    expect(flat(blockOf('.thread-flags-appearing {'))).toContain(`animation: thread-flags-appear ${timing} both`);
    expect(flat(blockOf('@keyframes thread-flags-vanish'))).toContain(`${percent(FLAG_HANDOFF_OUT_END)}, to { opacity: 0; }`);
    expect(flat(blockOf('@keyframes thread-flags-appear'))).toContain(`from, ${percent(FLAG_HANDOFF_IN_START)} { opacity: 0; }`);
  });

  test('le passage ne joue que l’opacité : les drapeaux ne glissent jamais', () => {
    const properties = [blockOf('@keyframes thread-flags-vanish'), blockOf('@keyframes thread-flags-appear')].flatMap((block) => [...block.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]));
    expect(new Set(properties)).toEqual(new Set(['opacity']));
  });

  test('« Réduire les animations » : un fondu simple, sans attente', () => {
    const reduced = sheet.slice(sheet.indexOf('@media (prefers-reduced-motion: reduce)', sheet.indexOf('@keyframes thread-flags-appear')));
    expect(flat(reduced.slice(reduced.indexOf('.thread-flags-appearing'), reduced.indexOf('}', reduced.indexOf('.thread-flags-appearing'))))).toContain('animation-name: thread-row-fade');
  });
});
