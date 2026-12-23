import { act } from 'react';
import { clearPlaques, postPlaque } from '@/lib/calls/call-plaque-store';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { callJournalHeight } from '@/lib/calls/call-journal-height';
import { PILL_TEXT_EXIT } from '@/lib/calls/call-pill-text-exit';
import type { ActiveCall, CallMember } from '@/lib/calls/call-store';
import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import { STOW_REDUCED_MS } from '@/lib/calls/call-pill-motion';
import { loadModeMotion } from '@/lib/calls/use-mode-motion';
import { loadPillMotion } from '@/lib/calls/use-pill-motion';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallScreen } from './call-screen';

/**
 * LES SOUS-TITRES ET LE JOURNAL VIVENT DANS LA PILULE (#17343, #17479, vues P3 et
 * P6 de `docs/product/appels-vue-finale.md`) — au-dessus de la rangée de base,
 * dans le même verre, en duo comme en groupe. `(…)` ouvert les garde (#24206), une
 * option les remplace et les rend ;
 * toucher qui range la pilule laisse les sous-titres seuls ; « Journal », au pied
 * des sous-titres (#17346), ouvre tout l'appel à leur place — sous-titres allumés
 * ou non (#17342) —, et la rangée de base reste touchable.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const member = (userId: string, name: string): CallMember => ({ userId, name, avatar: null, micMuted: false, cameraOn: true, screenSharing: false, weakNetwork: false, capturing: false, link: 'connected' });

const said = (n: number, translated: string | null = `Ligne ${n}`) => ({ id: `w-${n}`, speakerId: 'u-awa', speakerName: 'Awa', original: `Line ${n}`, translated, pair: translated === null ? null : { from: 'en', to: 'fr' }, isFinal: true, at: n, mine: false });

const call = (overrides: Partial<ActiveCall> = {}): ActiveCall => ({
  callId: 'call-1',
  conversationId: 'c-1',
  media: 'video',
  direction: 'outgoing',
  isGroup: false,
  title: 'Awa',
  avatar: null,
  callerName: null,
  phase: { kind: 'connected' },
  connectedAt: 0,
  endedDurationSec: null,
  micMuted: false,
  cameraOn: true,
  facing: 'user',
  screenSharing: false,
  members: { 'u-awa': member('u-awa', 'Awa') },
  display: 'full',
  localStream: null,
  remoteStreams: {},
  captions: [said(1), said(2)],
  captionsMode: 'translated',
  captionPeers: [],
  preview: null,
  previewed: false,
  transcription: 'idle',
  initiatorId: null,
  invitedBy: null,
  quality: null,
  ...overrides,
});

const group: Partial<ActiveCall> = { isGroup: true, title: 'Équipe', members: { 'u-awa': member('u-awa', 'Awa'), 'u-karim': member('u-karim', 'Karim'), 'u-lina': member('u-lina', 'Lina') } };

beforeAll(async () => {
  await loadPillMotion();
  await loadCallControlsCatalog('fr');
  renderToStaticMarkup(<CallScreen call={call()} canShare initiallyExpanded />);
  await import('./call-control-actions');
  await import('./call-journal-panel');
  await import('./call-captions-panel');
  await new Promise((resolve) => setTimeout(resolve, 0));
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mount = (overrides: Partial<ActiveCall> = {}) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const draw = (next: Partial<ActiveCall>) => act(() => root.render(<CallScreen call={call(next)} canShare effectsSupport={{ color: false, blur: false }} wide={false} />));
  draw(overrides);
  const rerender = (changes: Partial<ActiveCall>) => draw({ ...overrides, ...changes });
  /* Le double d'une sortie (`data-call-pill-ghost`) n'est pas le contenu : il s'efface et part. */
  const find = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)].find((node) => node.closest('[data-call-pill-ghost]') === null) ?? null;
  const press = (selector: string) => act(() => find(selector)?.click());
  const settle = () => act(async () => {});
  const layer = () => find('[data-call-screen]')?.getAttribute('data-call-layer');
  const done = () => {
    act(() => root.unmount());
    host.remove();
  };
  return { host, find, press, settle, layer, rerender, done };
};

type View = ReturnType<typeof mount>;

const inPill = (view: View, selector: string) => view.find(`[data-call-control-pill] ${selector}`);

const tapStage = (view: View) => act(() => view.find('[data-call-stage-surface]')?.click());

/** Le temps de la sortie du texte, et un peu plus (#17406). */
const outlast = () => act(() => new Promise((resolve) => setTimeout(resolve, PILL_TEXT_EXIT.exitMs + 40)));

/** « Réduire les animations » allumé, le temps d'un témoin. */
const reducedMotion = () => {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({ ...original.call(window, query), matches: query.includes('reduce') })) as typeof window.matchMedia;
  return { restore: () => void (window.matchMedia = original) };
};

/**
 * Les fondus joués par le moteur (Web Animations) : la règle générale de « Réduire les
 * animations » (`app.css`, durées CSS ramenées à zéro) n'éteint qu'une animation de la
 * feuille ; le témoin tient chaque animation demandée — sa cible, ses images, sa durée.
 */
const spyAnimate = () => {
  const runs: { readonly target: Element; readonly frames: readonly Keyframe[]; readonly duration: number }[] = [];
  const saved = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
  Object.defineProperty(HTMLElement.prototype, 'animate', {
    configurable: true,
    value(this: Element, frames: Keyframe[], options: KeyframeAnimationOptions) {
      runs.push({ target: this, frames, duration: Number(options.duration) });
      return { finished: new Promise(() => undefined), cancel: () => undefined, effect: null };
    },
  });
  return {
    of: (selector: string) => runs.filter((run) => run.target.matches(selector)),
    restore: () => (saved === undefined ? Reflect.deleteProperty(HTMLElement.prototype, 'animate') : Object.defineProperty(HTMLElement.prototype, 'animate', saved)),
  };
};

/** Un texte qui repart : marqué sortant et caché au lecteur d'écran, mais TOUCHABLE jusqu'à la fin de son fondu (loi 17.11, comme iOS `CallChromeVisibility`). */
const leavingOf = (node: Element | null | undefined) => {
  const leaving = node?.closest('[data-leaving]');
  return leaving === null || leaving === undefined ? null : { inert: leaving.hasAttribute('inert'), hidden: leaving.getAttribute('aria-hidden') === 'true' };
};

describe('les sous-titres, dans le verre de la pilule (P3.1)', () => {
  for (const [shape, overrides] of [
    ['en duo', {}],
    ['en groupe', group],
  ] as const) {
    test(`${shape}, au repos, ils sont DANS la pilule, au-dessus de sa rangée de base — pas dans un verre à eux`, async () => {
      const view = mount(overrides);
      await view.settle();
      const panel = inPill(view, '[data-call-captions-panel]');
      expect(panel?.getAttribute('data-call-captions-surface')).toBe('inset');
      expect(view.find('[data-call-captions-band] [data-call-captions-panel]')).toBeNull();
      const pill = view.find('[data-call-control-pill]');
      expect(pill?.getAttribute('data-call-control-pill')).toBe('pill');
      const order = [...(pill?.querySelectorAll('[data-call-captions-panel], [data-call-more]') ?? [])].map((node) => (node.hasAttribute('data-call-more') ? 'base' : 'captions'));
      expect(order).toEqual(['captions', 'base']);
      view.done();
    });
  }

  test('sous-titres éteints, la pilule ne porte rien', async () => {
    const view = mount({ captionsMode: 'off' });
    await view.settle();
    expect(view.find('[data-call-captions-panel]')).toBeNull();
    expect(view.find('[data-call-control-pill]')?.className.split(' ')).toContain('w-fit');
    view.done();
  });

  test('le pied dit la paire et le geste (« EN → FR · toucher = original »), et porte le bouton Journal (#17346)', async () => {
    const view = mount();
    await view.settle();
    expect(inPill(view, '[data-call-captions-footer]')?.textContent).toContain('EN → FR · toucher = original');
    expect(inPill(view, '[data-call-captions-journal]')?.textContent).toBe('Journal');
    view.done();
  });

  test('une plaque prend la ligne secondaire : la note et « Journal » s’effacent tant qu’elle est là (#24262)', async () => {
    const view = mount();
    await view.settle();
    act(() => postPlaque({ id: 'recording.waiting', text: 'En attente', what: { kind: 'waiting', cancel: 'Annuler' } }));
    expect(inPill(view, '[data-call-captions-footer]')).toBeNull();
    act(() => clearPlaques());
    expect(inPill(view, '[data-call-captions-footer]')).not.toBeNull();
    view.done();
  });
});

/** Ce qui remplace encore les sous-titres depuis (…) : une option dessinée dans la pilule, ici Réagir. */
const openOption = async (view: View) => {
  view.press('[data-call-more]');
  await view.settle();
  view.press('[data-call-control="react"]');
  await view.settle();
};

const backToMenu = async (view: View) => {
  view.press('[data-panel-back]');
  await view.settle();
};

describe('#24206 — (…) ouvert garde les sous-titres (`keepsCaptionsInThePill`, iOS)', () => {
  for (const [shape, overrides] of [
    ['en duo', {}],
    ['en groupe', group],
  ] as const) {
    test(`${shape}, (…) ouvert, la zone reste dans la pilule, sans repartir ni revenir`, async () => {
      const view = mount(overrides);
      await view.settle();
      view.press('[data-call-more]');
      await view.settle();
      await outlast();
      expect(view.layer()).toBe('menu');
      expect(inPill(view, '[data-call-captions-panel]')).not.toBeNull();
      expect(leavingOf(inPill(view, '[data-call-captions-panel]'))).toBeNull();
      view.press('[data-call-more]');
      await view.settle();
      expect(view.host.querySelectorAll('[data-call-captions-panel]')).toHaveLength(1);
      expect(leavingOf(inPill(view, '[data-call-captions-panel]'))).toBeNull();
      view.done();
    });

    test(`${shape}, activer la transcription (…) ouvert montre aussitôt la zone, sans second toucher`, async () => {
      const view = mount({ ...overrides, captionsMode: 'off', captions: [] });
      await view.settle();
      view.press('[data-call-more]');
      await view.settle();
      expect(view.find('[data-call-captions-panel]')).toBeNull();
      view.rerender({ captionsMode: 'translated', captions: [] });
      await view.settle();
      expect(view.layer()).toBe('menu');
      expect(inPill(view, '[data-call-captions-panel]')).not.toBeNull();
      view.done();
    });
  }

  test('en groupe, la zone se tient AU-DESSUS des rangées, et la rangée de base reste en bas', async () => {
    const view = mount(group);
    await view.settle();
    view.press('[data-call-more]');
    await view.settle();
    expect(view.find('[data-call-control-pill]')?.getAttribute('data-call-control-pill')).toBe('grown');
    const pill = view.find('[data-call-control-pill]');
    const order = [...(pill?.querySelectorAll('[data-call-captions-panel], [data-call-row], [data-call-more]') ?? [])].map((node) => (node.hasAttribute('data-call-captions-panel') ? 'captions' : node.hasAttribute('data-call-more') ? 'base' : 'rows'));
    expect(order.at(0)).toBe('captions');
    expect(order).toContain('rows');
    expect(order.at(-1)).toBe('base');
    view.done();
  });

  test('« Journal » reste touchable au pied de la zone, (…) ouvert : il ouvre le journal', async () => {
    const view = mount();
    await view.settle();
    view.press('[data-call-more]');
    await view.settle();
    view.press('[data-call-captions-journal]');
    await view.settle();
    expect(inPill(view, '[data-call-journal-panel]')).not.toBeNull();
    view.done();
  });
});

describe('une option de (…) les remplace, et les rend (P6.12)', () => {
  test('en duo, Réagir remplace les sous-titres ; revenir au menu les rend', async () => {
    const view = mount();
    await view.settle();
    await openOption(view);
    await outlast();
    expect(view.find('[data-call-captions-panel]')).toBeNull();
    await backToMenu(view);
    expect(inPill(view, '[data-call-captions-panel]')).not.toBeNull();
    expect(leavingOf(inPill(view, '[data-call-captions-panel]'))).toBeNull();
    view.done();
  });

  test('#17406 — ils ne partent pas d’un coup : ils repartent en fondu, à leur place et dans le même verre', async () => {
    const view = mount();
    await view.settle();
    await openOption(view);
    const leaving = inPill(view, '[data-call-captions-panel]');
    expect(leaving?.getAttribute('data-call-captions-surface')).toBe('inset');
    expect(leavingOf(leaving)).toEqual({ inert: false, hidden: true });
    expect(leaving?.closest('[data-call-pill-text="captions"][data-leaving]')).not.toBeNull();
    await outlast();
    expect(view.find('[data-call-captions-panel]')).toBeNull();
    view.done();
  });

  test('loi 17.11 — une phrase touchée pendant le fondu de sortie répond : son original se déplie, rien n’est rendu insensible', async () => {
    const view = mount();
    await view.settle();
    await openOption(view);
    const line = inPill(view, '[data-call-captions-panel] button[data-call-caption-line]');
    expect(line?.closest('[data-leaving]')).not.toBeNull();
    expect(line?.closest('[inert]')).toBeNull();
    act(() => line?.click());
    await view.settle();
    expect(line?.closest('[data-call-captions-panel]')?.querySelector('[data-call-unfolded-original]')).not.toBeNull();
    view.done();
  });

  test('#17406 — la sortie est interruptible : revenir pendant le fondu rend les mêmes sous-titres, aussitôt', async () => {
    const view = mount();
    await view.settle();
    await openOption(view);
    await backToMenu(view);
    expect(view.host.querySelectorAll('[data-call-captions-panel]')).toHaveLength(1);
    expect(leavingOf(inPill(view, '[data-call-captions-panel]'))).toBeNull();
    await outlast();
    expect(inPill(view, '[data-call-captions-panel]')).not.toBeNull();
    view.done();
  });

  for (const [shape, overrides] of [
    ['en duo', {}],
    ['en groupe', group],
  ] as const) {
    test(`#17700 — ${shape}, sous « Réduire les animations », une option ne les coupe pas net : ils partent en fondu COURT, opacité seule, joué par le moteur — puis reviennent de même`, async () => {
      await loadModeMotion();
      const reduced = reducedMotion();
      const animations = spyAnimate();
      try {
        const view = mount(overrides);
        await view.settle();
        await openOption(view);
        const leaving = view.find('[data-call-pill-text="captions"]');
        expect(leaving?.hasAttribute('data-leaving')).toBe(true);
        expect(leavingOf(leaving?.querySelector('[data-call-captions-panel]'))).toEqual({ inert: false, hidden: true });
        const out = animations.of('[data-call-pill-text="captions"]').at(-1);
        expect(out?.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
        expect(out?.duration).toBe(STOW_REDUCED_MS);
        await act(() => new Promise((resolve) => setTimeout(resolve, STOW_REDUCED_MS + 40)));
        expect(view.find('[data-call-captions-panel]')).toBeNull();
        await backToMenu(view);
        expect(animations.of('[data-call-pill-text="captions"]').at(-1)?.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
        view.done();
      } finally {
        animations.restore();
        reduced.restore();
      }
    });
  }

  test('#17700 — en duo, « Journal » ne coupe pas net les sous-titres sous « Réduire les animations » : ils lui cèdent la place en fondu court', async () => {
    await loadModeMotion();
    const reduced = reducedMotion();
    const animations = spyAnimate();
    try {
      const view = mount();
      await view.settle();
      view.press('[data-call-captions-journal]');
      await view.settle();
      expect(view.find('[data-call-pill-text="captions"]')?.hasAttribute('data-leaving')).toBe(true);
      expect(animations.of('[data-call-pill-text="captions"]').at(-1)?.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
      await act(() => new Promise((resolve) => setTimeout(resolve, STOW_REDUCED_MS + 40)));
      expect(view.find('[data-call-captions-panel]')).toBeNull();
      view.done();
    } finally {
      animations.restore();
      reduced.restore();
    }
  });

  test('#17700 (P13.12) — le journal ouvert depuis les sous-titres les remplace en fondu, pas d’un coup', async () => {
    const view = mount();
    await view.settle();
    view.press('[data-call-captions-journal]');
    await view.settle();
    expect(inPill(view, '[data-call-journal-panel]')).not.toBeNull();
    expect(leavingOf(inPill(view, '[data-call-captions-panel]'))).toEqual({ inert: false, hidden: true });
    await outlast();
    expect(view.find('[data-call-captions-panel]')).toBeNull();
    view.done();
  });

  test('#17700 (P13.12) — refermer le journal les rend aussitôt, même pendant leur fondu (interruptible)', async () => {
    const view = mount(group);
    await view.settle();
    view.press('[data-call-more]');
    await view.settle();
    view.press('[data-call-more]');
    await view.settle();
    expect(view.host.querySelectorAll('[data-call-captions-panel]')).toHaveLength(1);
    expect(leavingOf(inPill(view, '[data-call-captions-panel]'))).toBeNull();
    view.done();
  });

  test('(…) sur un journal ouvert le RANGE : il n’est pas fermé, refermer les actions le rend — le focus reste sur (…)', async () => {
    const view = mount();
    await view.settle();
    view.press('[data-call-captions-journal]');
    await view.settle();
    expect(inPill(view, '[data-call-journal-panel]')).not.toBeNull();
    view.find('[data-call-more]')?.focus();
    view.press('[data-call-more]');
    await view.settle();
    expect(view.layer()).toBe('menu');
    expect(view.find('[data-call-journal-panel]')).toBeNull();
    expect(view.find('[data-call-rail="call"]')).not.toBeNull();
    expect(view.find('[data-call-control="journal"]')).toBeNull();
    expect(document.activeElement?.hasAttribute('data-call-more')).toBe(true);
    view.press('[data-call-more]');
    await view.settle();
    expect(view.layer()).toBe('panel');
    expect(inPill(view, '[data-call-journal-panel]')).not.toBeNull();
    view.done();
  });

  test('#19670 — (…) ouvert, couper les sous-titres referme le journal rangé : refermer les actions ne le rend plus', async () => {
    const view = mount();
    await view.settle();
    view.press('[data-call-captions-journal]');
    await view.settle();
    view.press('[data-call-more]');
    await view.settle();
    view.rerender({ captionsMode: 'off' });
    await view.settle();
    expect(view.layer()).toBe('menu');
    view.press('[data-call-more]');
    await view.settle();
    expect(view.find('[data-call-journal-panel]')).toBeNull();
    view.done();
  });
});

describe('le journal, DANS la pilule, à la place des sous-titres (P6)', () => {
  test('il s’ouvre au-dessus de la rangée de base, qui reste touchable ; les sous-titres lui cèdent la place', async () => {
    const view = mount();
    await view.settle();
    view.press('[data-call-captions-journal]');
    await view.settle();
    expect(inPill(view, '[data-call-journal-panel]')).not.toBeNull();
    await outlast();
    expect(view.find('[data-call-captions-panel]')).toBeNull();
    expect(view.find('[data-call-control-pill]')?.className.split(' ')).toContain('w-[min(calc(100%-1.5rem),560px)]');
    expect(inPill(view, '[data-call-more]')).not.toBeNull();
    expect(inPill(view, '[data-call-more]')?.closest('[aria-hidden="true"]')).toBeNull();
    view.done();
  });

  test('#17342 — le journal garde tout l’appel : ouvert depuis les sous-titres, il lit tout, même les phrases que la bande ne montre plus', async () => {
    const view = mount({ captions: Array.from({ length: 5 }, (_, n) => said(n)) });
    await view.settle();
    view.press('[data-call-captions-journal]');
    await view.settle();
    expect(view.host.querySelectorAll('[data-call-journal-entry]')).toHaveLength(5);
    view.done();
  });

  test('sa liste prend une part de la fenêtre, sans plafond d’appel : trois cents phrases, une seule liste qui défile', async () => {
    const view = mount({ captions: Array.from({ length: 300 }, (_, n) => said(n)) });
    await view.settle();
    view.press('[data-call-captions-journal]');
    await view.settle();
    const list = view.find('[data-call-journal]');
    expect(list?.style.height).toBe(`${callJournalHeight(window.innerHeight)}px`);
    expect(view.host.querySelectorAll('[data-call-journal-entry]')).toHaveLength(300);
    view.done();
  });

  test('ma vignette garde sa place pendant que le journal est ouvert : il ne libère pas l’écran', async () => {
    const view = mount();
    await view.settle();
    view.press('[data-call-captions-journal]');
    await view.settle();
    expect(view.find('[data-call-header]')).not.toBeNull();
    expect(view.find('[data-call-mode]')).toBeNull();
    view.done();
  });
});

/**
 * #17964 (point 3, tranché le 2026-11-13 ; P6, P9b.3, P13.9) — « Journal » referme le journal :
 * tant qu'il est ouvert DANS la pilule, le bouton « Journal » reste au pied, en disque blanc
 * plein, et le retoucher rend ce que le journal remplaçait — les sous-titres s'ils sont allumés,
 * sinon la pilule de base. (…) n'est pas ouvert pour autant : il reste un disque au repos.
 */
describe('#17964 — « Journal » en disque blanc referme le journal dans la pilule', () => {
  for (const [shape, overrides] of [
    ['en duo', {}],
    ['en groupe', group],
  ] as const) {
    test(`${shape} : journal ouvert, « Journal » reste au pied, pressé, et (…) reste au repos (P9b.3, P13.9)`, async () => {
      const view = mount(overrides);
      await view.settle();
      view.press('[data-call-captions-journal]');
      await view.settle();
      const toggle = inPill(view, '[data-call-journal-panel] [data-call-journal-toggle]');
      expect(toggle?.getAttribute('aria-pressed')).toBe('true');
      /* Loi 1, P6 : actif, il porte le pictogramme du Journal — la page et ses lignes du rail « L'appel » (`list.bullet.rectangle` d'iOS). */
      expect([...(toggle?.querySelectorAll('svg[aria-hidden="true"] path') ?? [])].map((path) => path.getAttribute('d'))).toEqual(['M6 3.5h9l3 3v14H6z', 'M9 9.5h6M9 13h6M9 16.5h3.5']);
      expect(toggle?.closest('[aria-hidden="true"], [inert]')).toBeNull();
      expect(inPill(view, '[data-call-journal-panel] [data-panel-close]')).toBeNull();
      expect(inPill(view, '[data-call-journal-panel] [data-panel-back]')).toBeNull();
      const more = inPill(view, '[data-call-more]');
      expect(more?.getAttribute('aria-expanded')).toBe('false');
      expect(more?.getAttribute('aria-label')).toBe('Afficher les actions');
      expect(more?.style.background).not.toBe('var(--color-on-media)');
      view.done();
    });

    test(`${shape} : retoucher « Journal » rend les sous-titres, et leur « Journal » reprend le focus`, async () => {
      const view = mount(overrides);
      await view.settle();
      view.press('[data-call-captions-journal]');
      await view.settle();
      view.find('[data-call-journal-toggle]')?.focus();
      view.press('[data-call-journal-toggle]');
      await view.settle();
      expect(view.layer()).toBe('idle');
      expect(view.find('[data-call-journal-panel]')).toBeNull();
      expect(inPill(view, '[data-call-captions-panel]')).not.toBeNull();
      expect(document.activeElement?.hasAttribute('data-call-captions-journal')).toBe(true);
      view.done();
    });
  }

  test('#19670 — sous-titres éteints, ni la pilule ni les rangées ne portent « Journal »', async () => {
    const view = mount({ captionsMode: 'off' });
    await view.settle();
    expect(view.find('[data-call-captions-journal]')).toBeNull();
    view.press('[data-call-more]');
    await view.settle();
    expect(view.find('[data-call-control="journal"]')).toBeNull();
    view.done();
  });
});

describe('#24206 — barre masquée sans parole : aucun verre vide', () => {
  test('personne n’a parlé, un toucher sur la scène range la pilule entière, zone d’attente comprise', async () => {
    const view = mount({ captions: [] });
    await view.settle();
    expect(inPill(view, '[data-call-captions-panel]')).not.toBeNull();
    tapStage(view);
    await view.settle();
    expect(view.find('[data-call-control-pill]')?.hasAttribute('data-call-pill-stowed')).toBe(false);
    expect(view.find('[data-call-controls]')?.getAttribute('aria-hidden')).toBe('true');
    await outlast();
    expect(view.find('[data-call-captions-panel]')).toBeNull();
    view.done();
  });

  test('la première phrase dite, la pilule revient autour d’elle sans rendre les commandes', async () => {
    const view = mount({ captions: [] });
    await view.settle();
    tapStage(view);
    await view.settle();
    view.rerender({ captions: [said(1)] });
    await view.settle();
    expect(view.find('[data-call-screen]')?.getAttribute('data-call-chrome')).toBe('hidden');
    expect(view.find('[data-call-control-pill]')?.hasAttribute('data-call-pill-stowed')).toBe(true);
    expect(inPill(view, '[data-call-captions-panel]')).not.toBeNull();
    view.done();
  });
});

describe('un toucher range la pilule : UN SEUL verre se resserre autour des sous-titres (loi 11, G1.3)', () => {
  test('la pilule rangée ne s’efface pas et ne laisse pas un second verre : le même verre garde les sous-titres, lus et annoncés', async () => {
    const view = mount();
    await view.settle();
    const pill = view.find('[data-call-control-pill]');
    tapStage(view);
    await view.settle();
    expect(view.find('[data-call-screen]')?.getAttribute('data-call-chrome')).toBe('hidden');
    expect(view.find('[data-call-control-pill]')).toBe(pill);
    expect(pill?.hasAttribute('data-call-pill-stowed')).toBe(true);
    const panel = inPill(view, '[data-call-captions-panel]');
    expect(panel?.getAttribute('data-call-captions-surface')).toBe('inset');
    expect(leavingOf(panel)).toBeNull();
    expect(view.find('[data-call-captions-band]')).toBeNull();
    expect(view.host.querySelectorAll('[data-call-captions-panel]')).toHaveLength(1);
    expect(panel?.closest('[aria-hidden="true"]')).toBeNull();
    expect(panel?.closest('[data-call-control-pill]')?.className.split(' ')).toContain('w-[min(calc(100%-1.5rem),560px)]');
    expect(panel?.querySelector('[aria-live="polite"]')).not.toBeNull();
    view.done();
  });

  test('sa rangée de base est rangée, inerte et muette ; la pilule revenue la rend, le verre reprend sa forme', async () => {
    const view = mount();
    await view.settle();
    tapStage(view);
    await view.settle();
    const row = view.find('[data-call-more]')?.closest('[data-call-pill-rest]');
    expect(row?.hasAttribute('inert')).toBe(true);
    expect(row?.getAttribute('aria-hidden')).toBe('true');
    expect(view.find('[data-call-controls]')?.hasAttribute('data-call-stow')).toBe(false);
    tapStage(view);
    await view.settle();
    expect(view.find('[data-call-control-pill]')?.hasAttribute('data-call-pill-stowed')).toBe(false);
    expect(view.find('[data-call-more]')?.closest('[data-call-pill-rest]')?.hasAttribute('inert')).toBe(false);
    expect(view.find('[data-call-controls]')?.getAttribute('data-call-stow')).toBe('bottom');
    view.done();
  });

  test('#17406 — la pilule revenue, les sous-titres ne repartent pas : ils sont restés dans le même verre', async () => {
    const view = mount();
    await view.settle();
    tapStage(view);
    await view.settle();
    await outlast();
    expect(leavingOf(inPill(view, '[data-call-captions-panel]'))).toBeNull();
    tapStage(view);
    await view.settle();
    await outlast();
    expect(leavingOf(inPill(view, '[data-call-captions-panel]'))).toBeNull();
    expect(view.host.querySelectorAll('[data-call-captions-panel]')).toHaveLength(1);
    view.done();
  });

  test('sans sous-titres, la pilule rangée repart tout entière vers son bord, d’un seul bloc', async () => {
    const view = mount({ captionsMode: 'off' });
    await view.settle();
    tapStage(view);
    await view.settle();
    const controls = view.find('[data-call-controls]');
    expect(controls?.getAttribute('data-call-stow')).toBe('bottom');
    expect(controls?.getAttribute('aria-hidden')).toBe('true');
    expect(view.find('[data-call-control-pill]')?.hasAttribute('data-call-pill-stowed')).toBe(false);
    view.done();
  });

  test('pilule rangée, le journal ouvert ne laisse que les sous-titres : ses lignes repartent avec la rangée de base', async () => {
    const view = mount();
    await view.settle();
    view.press('[data-call-captions-journal]');
    await view.settle();
    tapStage(view);
    await view.settle();
    expect(inPill(view, '[data-call-captions-panel]')?.getAttribute('data-call-captions-surface')).toBe('inset');
    expect(view.find('[data-call-journal-panel]')?.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(view.find('[data-call-journal-panel]')?.closest('[inert]')).not.toBeNull();
    view.done();
  });
});

/**
 * #18357 (G1, #17964 point 4) — pilule rangée d'un toucher, « Journal » touché dans le verre des
 * sous-titres REND les contrôles, et avec eux le journal : ouvert, il le reste (il se range avec la
 * pilule et revient avec elle) ; fermé, il s'ouvre. Jamais le menu. Mêmes vecteurs qu'iOS (#18237,
 * `togglePanel` : `opening(.journal)` puis `showControls = true`) et Android (#18250).
 */
describe('« Journal » touché pilule rangée rend les contrôles avec le journal (G1, #18357)', () => {
  test('journal ouvert puis rangé : toucher « Journal » rend les contrôles AVEC le journal, jamais le menu', async () => {
    const view = mount();
    await view.settle();
    view.press('[data-call-captions-journal]');
    await view.settle();
    tapStage(view);
    await view.settle();
    expect(view.find('[data-call-screen]')?.getAttribute('data-call-chrome')).toBe('hidden');
    view.press('[data-call-captions-journal]');
    await view.settle();
    expect(view.find('[data-call-screen]')?.getAttribute('data-call-chrome')).toBe('shown');
    expect(view.layer()).toBe('panel');
    expect(inPill(view, '[data-call-journal-panel]')).not.toBeNull();
    expect(inPill(view, '[data-call-journal-panel]')?.closest('[aria-hidden="true"]')).toBeNull();
    expect(view.find('[data-call-more]')?.getAttribute('aria-expanded')).toBe('false');
    view.done();
  });

  test('journal fermé, pilule rangée : toucher « Journal » l’ouvre ET rend les contrôles', async () => {
    const view = mount();
    await view.settle();
    tapStage(view);
    await view.settle();
    view.press('[data-call-captions-journal]');
    await view.settle();
    expect(view.find('[data-call-screen]')?.getAttribute('data-call-chrome')).toBe('shown');
    expect(view.layer()).toBe('panel');
    expect(inPill(view, '[data-call-journal-panel]')).not.toBeNull();
    view.done();
  });

  test('en groupe, le même geste rend les contrôles avec le journal', async () => {
    const view = mount(group);
    await view.settle();
    view.press('[data-call-captions-journal]');
    await view.settle();
    tapStage(view);
    await view.settle();
    view.press('[data-call-captions-journal]');
    await view.settle();
    expect(view.find('[data-call-screen]')?.getAttribute('data-call-chrome')).toBe('shown');
    expect(view.layer()).toBe('panel');
    expect(inPill(view, '[data-call-journal-panel]')).not.toBeNull();
    view.done();
  });
});

describe('au clavier', () => {
  test('Échap ferme le journal, rien d’autre : l’appel n’est pas réduit', async () => {
    const view = mount();
    await view.settle();
    view.press('[data-call-captions-journal]');
    await view.settle();
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    await view.settle();
    expect(view.layer()).toBe('idle');
    expect(inPill(view, '[data-call-captions-panel]')).not.toBeNull();
    view.done();
  });
});

/**
 * #17933 (décision porteur du 2026-11-13, A) — UNE grammaire de bande, en duo comme en
 * groupe (P13, W2) : les phrases à même le verre de la pilule, DEUX phrases, un filet
 * qui les sépare de la rangée, « Journal » en bouton à leur pied. Pas de carte sombre
 * intérieure, pas de « Journal » en simple texte : le groupe monte le MÊME composant que
 * le duo (`CallCaptionsSlot`), jamais une jumelle.
 */
describe('#17933 — en groupe, la bande des sous-titres est celle du duo', () => {
  const spoke = (id: string, speakerId: string, speakerName: string, at: number) => ({ id, speakerId, speakerName, original: `Line ${at}`, translated: `Ligne ${at}`, pair: { from: 'en', to: 'fr' }, isFinal: true, at, mine: false });
  const talk = [spoke('g-1', 'u-awa', 'Awa', 1), spoke('g-2', 'u-karim', 'Karim', 2), spoke('g-3', 'u-lina', 'Lina', 3)];

  for (const [shape, overrides] of [
    ['en duo', { captions: talk }],
    ['en groupe', { ...group, captions: talk }],
  ] as const) {
    test(`${shape} : deux phrases à même le verre, un filet, « Journal » en bouton — aucune carte intérieure`, async () => {
      const view = mount(overrides);
      await view.settle();
      const band = view.find('[data-call-control-pill] [data-call-pill-text="captions"]');
      const panel = band?.querySelector('[data-call-captions-panel]');
      expect(panel?.getAttribute('data-call-captions-surface')).toBe('inset');
      expect([...(panel?.querySelectorAll('[data-call-caption-line]') ?? [])].map((line) => line.getAttribute('data-call-caption-line'))).toEqual(['g-2', 'g-3']);
      expect(band?.lastElementChild?.tagName).toBe('HR');
      const journal = panel?.querySelector('[data-call-captions-journal]');
      expect(journal?.tagName).toBe('BUTTON');
      expect(journal?.textContent).toBe('Journal');
      expect(journal?.querySelector('svg')).toBeNull();
      expect(panel?.querySelector('.rounded-card, .glass-call, .glass-call-prominent')).toBeNull();
      expect(panel?.className).not.toContain('glass-call');
      view.done();
    });
  }
});

/**
 * #17935 (décision porteur du 2026-11-13, A) — une seule borne de 560 px pour toute
 * pilule, duo comme groupe. En groupe, (…) ouvert sur les sous-titres ne resserre plus
 * le verre de 560 px à une autre largeur : les rangées arrivent dans la même borne, et
 * les sous-titres qui repartent (560 px, `call-motion.css`) n'y débordent plus.
 */
describe('#17935 — la pilule qui grandit garde la borne de la pilule qui porte du texte', () => {
  const BOUND = 'w-[min(calc(100%-1.5rem),560px)]';

  test('en groupe, (…) ouvert : les deux rangées dans la borne de 560 px, comme les sous-titres avant elles', async () => {
    const view = mount(group);
    await view.settle();
    const pill = view.find('[data-call-control-pill]');
    expect(pill?.className.split(' ')).toContain(BOUND);
    view.press('[data-call-more]');
    await view.settle();
    expect(pill?.getAttribute('data-call-control-pill')).toBe('grown');
    expect(pill?.className.split(' ')).toContain(BOUND);
    await outlast();
    expect(pill?.className.split(' ')).toContain(BOUND);
    expect(pill?.className).not.toContain('26rem');
    view.done();
  });

  test('en duo, un panneau ouvert dans la pilule (Réagir) prend la même borne', async () => {
    const view = mount({ captionsMode: 'off' });
    await view.settle();
    expect(view.find('[data-call-control-pill]')?.className.split(' ')).toContain('w-fit');
    view.press('[data-call-more]');
    await view.settle();
    view.press('[data-call-control="react"]');
    await view.settle();
    const pill = view.find('[data-call-control-pill]');
    expect(pill?.getAttribute('data-call-control-pill')).toBe('grown');
    expect(pill?.className.split(' ')).toContain(BOUND);
    view.done();
  });
});
