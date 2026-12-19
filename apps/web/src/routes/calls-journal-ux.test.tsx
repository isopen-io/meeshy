import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { CallRecord } from '@/lib/api/calls';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallFilterRail, CallRow, CallsHeader, CallsSearchRow, CALLS_TOP_RESERVE } from './calls-parts';

const NOW = new Date('2026-09-13T12:00:00.000Z');
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  await loadInterfaceCatalog('fr');
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const record = (overrides: Partial<CallRecord> = {}): CallRecord => ({
  callId: 'call-amina',
  conversationId: 'c-amina',
  conversationType: 'direct',
  conversationTitle: null,
  conversationAvatar: null,
  direction: 'incoming',
  isVideo: false,
  startedAt: '2026-09-13T09:00:00.000Z',
  durationSec: 185,
  bytes: null,
  peer: { userId: 'u-amina', username: 'amina', displayName: 'Amina Diallo', avatar: null },
  reactionCounts: {},
  participants: [],
  ...overrides,
});

const listen = () => {
  const cues: HapticCue[] = [];
  installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
  return { cues, stop: () => installHapticsDriver(null) };
};

const mount = (node: React.ReactElement) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  return {
    host,
    find: (selector: string) => host.querySelector<HTMLElement>(selector),
    done: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
};

describe('le rappel d’une ligne, comme iOS (#21935)', () => {
  test('un appel de groupe ne se rappelle pas depuis la ligne : rien ne fait sonner tout le groupe, l’alignement tient', () => {
    const html = renderToStaticMarkup(<CallRow language="fr" record={record({ conversationType: 'group', peer: null, conversationTitle: 'Équipe' })} now={NOW} />);
    expect(html).not.toContain('data-call-back');
    expect(html).toMatch(/<span aria-hidden="true" class="me-3 size-11 shrink-0"><\/span>/);
  });

  test('un appel direct se rappelle toujours', () => {
    expect(renderToStaticMarkup(<CallRow language="fr" record={record()} now={NOW} />)).toContain('data-call-back="audio"');
  });

  test('hors ligne, le rappel est éteint', () => {
    const html = renderToStaticMarkup(<CallRow language="fr" record={record()} now={NOW} online={false} />);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-call-back="audio"/);
  });
});

describe('la corbeille d’une ligne en mode Modifier (#21935)', () => {
  test('elle entre en montant, et deux touchers pendant la sortie n’effacent qu’une fois', async () => {
    const hidden: string[] = [];
    const view = mount(<CallRow language="fr" record={record()} now={NOW} onHide={(id) => void hidden.push(id)} />);
    const row = view.find('[data-call]');
    if (row !== null) Object.defineProperty(row, 'animate', { configurable: true, value: () => ({ finished: Promise.resolve() }) });
    const trash = view.find('[data-call-hide]');
    expect(trash?.className.split(' ')).toContain('call-rise-in');
    act(() => trash?.click());
    act(() => trash?.click());
    expect(view.find('[data-call-hide]')?.hasAttribute('disabled')).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(hidden).toEqual(['call-amina']);
    view.done();
  });

  test('Modifier / OK s’enfonce et vibre légèrement', () => {
    const haptics = listen();
    const toggled: number[] = [];
    const view = mount(<CallsHeader language="fr" edit={{ editing: false, onToggle: () => void toggled.push(1) }} />);
    const edit = view.find('[data-calls-edit]');
    expect(edit?.className.split(' ')).toContain('call-press');
    act(() => edit?.click());
    expect(toggled).toEqual([1]);
    expect(haptics.cues).toEqual(['light']);
    haptics.stop();
    view.done();
  });
});

describe('les capsules du journal (#21935)', () => {
  test('« Vidéo » se nomme par ce qu’elle montre, et son état se lit', () => {
    const view = mount(<CallFilterRail language="fr" selected="all" onSelect={() => undefined} video={{ pressed: true, onToggle: () => undefined }} />);
    const video = view.find('[data-call-type-video]');
    expect(video?.hasAttribute('aria-label')).toBe(false);
    expect(video?.textContent).toBe('Vidéo');
    expect(video?.getAttribute('aria-pressed')).toBe('true');
    view.done();
  });

  test('Tous, Manqués et Vidéo s’enfoncent et vibrent légèrement', () => {
    const haptics = listen();
    const said: string[] = [];
    const view = mount(<CallFilterRail language="fr" selected="all" onSelect={(filter) => void said.push(filter)} video={{ pressed: false, onToggle: () => void said.push('video') }} />);
    for (const selector of ['[data-call-filter="missed"]', '[data-call-type-video]']) {
      expect(view.find(selector)?.className.split(' ')).toContain('call-press');
      act(() => view.find(selector)?.click());
    }
    expect(said).toEqual(['missed', 'video']);
    expect(haptics.cues).toEqual(['light', 'light']);
    haptics.stop();
    view.done();
  });
});

describe('la recherche reste à portée (#21935)', () => {
  test('elle colle sous le couloir des disques et ne compte pas comme un appel de la liste', () => {
    const html = renderToStaticMarkup(<CallsSearchRow language="fr" search={{ value: '', onChange: () => undefined }} />);
    expect(html).toMatch(/<li[^>]*role="presentation"/);
    expect(html).toMatch(/<li[^>]*class="[^"]*\bsticky\b[^"]*\bz-10\b/);
    expect(html).toContain(`top:${CALLS_TOP_RESERVE}px`);
    expect(html).toContain('background-color:var(--color-ios-surface)');
  });
});
