import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { ActiveCall } from '@/lib/calls/call-store';
import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import { loadPillMotion } from '@/lib/calls/use-pill-motion';
import { preloadedView } from '@/lib/calls/preloaded-view';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { readyForFirstRender, STATE_ICONS_BUDGET_MS } from './call-overlay';
import { CallScreen, isLivePhase } from './call-screen';
import { OptionalChunk } from './optional-chunk';

/**
 * L'ÉCRAN D'APPEL TIENT QUAND UNE DE SES VUES NE VIENT PAS (#24632) — un réseau perdu pendant l'appel rejette l'`import()`
 * d'une vue chargée à part ; l'erreur ne doit retirer que cette vue, jamais l'écran ni ses contrôles. Et les icônes d'état,
 * préchargées au montage, sont là dès le premier rendu « live » d'un appel qui sonnait.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  await loadPillMotion();
  await loadCallControlsCatalog('fr');
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const base: ActiveCall = {
  callId: 'call-tolerant',
  conversationId: 'c-1',
  media: 'audio',
  direction: 'outgoing',
  isGroup: false,
  title: 'Famille',
  avatar: null,
  callerName: null,
  phase: { kind: 'outgoing' },
  connectedAt: 0,
  endedDurationSec: null,
  micMuted: true,
  cameraOn: false,
  facing: 'user',
  screenSharing: false,
  members: {},
  display: 'full',
  localStream: null,
  remoteStreams: {},
  captions: [],
  captionsMode: 'off',
  captionPeers: [],
  preview: null,
  previewed: false,
  transcription: 'idle',
  initiatorId: null,
  invitedBy: null,
  quality: null,
} as unknown as ActiveCall;

const SRC = join(import.meta.dirname, '..');

describe("l'écran d'appel et ses chunks", () => {
  test('seule une phase qui peint la rangée des icônes la fait attendre : la sonnerie d’un appel entrant ne paie pas un aller-retour de plus', () => {
    const phases = ['outgoing', 'incoming', 'connecting', 'connected', 'reconnecting', 'ended'] as const;
    expect(phases.filter(isLivePhase)).toEqual(['outgoing', 'connecting', 'connected', 'reconnecting']);
  });

  test('l’overlay attend les icônes d’état avant son premier rendu : un appel sortant se peint « micro coupé » dès ce rendu', async () => {
    await readyForFirstRender(base);
    const outgoing = renderToStaticMarkup(<CallScreen call={base} />);
    expect(outgoing).toContain('data-call-pill="mic-muted"');
  });

  test('chunk des icônes jamais résolu : la préparation du premier rendu d’un appel sortant rend la main au plafond', async () => {
    const started = performance.now();
    await readyForFirstRender({ ...base, phase: { kind: 'outgoing' } } as ActiveCall, { budgetMs: 30, loadIcons: () => new Promise<void>(() => undefined) });
    const waited = performance.now() - started;
    expect(waited).toBeGreaterThanOrEqual(25);
    expect(waited).toBeLessThan(STATE_ICONS_BUDGET_MS);
    expect(STATE_ICONS_BUDGET_MS).toBeLessThanOrEqual(150);
  });

  test('chunk déjà là : aucune attente de plafond, la préparation se résout aussitôt', async () => {
    const started = performance.now();
    await readyForFirstRender(base, { budgetMs: 5_000, loadIcons: () => Promise.resolve() });
    expect(performance.now() - started).toBeLessThan(500);
  });

  test('la sonnerie ne paie aucun délai et ne demande pas les icônes', async () => {
    const asked: string[] = [];
    const started = performance.now();
    await readyForFirstRender({ ...base, phase: { kind: 'incoming' } } as ActiveCall, { budgetMs: 5_000, loadIcons: () => (asked.push('icons'), new Promise<void>(() => undefined)) });
    expect(performance.now() - started).toBeLessThan(500);
    expect(asked).toEqual([]);
  });

  test('composer, appeler quand même et rejoindre demandent le chunk des icônes dès l’intention, avant le moteur et l’écran', () => {
    const actions = readFileSync(join(SRC, 'lib', 'calls', 'call-actions.ts'), 'utf8');
    const dial = /const dial = [^]*?\n};/.exec(actions)?.[0] ?? '';
    expect(dial.indexOf("import('@/components/call-state-icon-row')")).toBeGreaterThan(-1);
    expect(dial.indexOf("import('@/components/call-state-icon-row')")).toBeLessThan(dial.indexOf('run(fn)'));
    const dialed = ['start', 'startAnyway', 'join'].filter((action) => new RegExp(`\\n  ${action}: [^\\n]*(?:\\n    [^\\n]*)*?dial\\(\\(engine\\) => engine\\.(?:start|join)\\(`).test(actions));
    expect(dialed).toEqual(['start', 'startAnyway', 'join']);
  });

  test('la coquille ne paie pas ce préchargement : la couche d’appel n’importe pas le chunk des icônes', () => {
    expect(readFileSync(join(SRC, 'components', 'call-layer.tsx'), 'utf8')).not.toContain('call-state-icon-row');
  });

  test('une vue chargée à part dont l’import est rejeté ne retire que cette vue : le reste de l’écran reste', async () => {
    const broken = preloadedView<{ readonly tag: string }>(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')));
    void broken.load().catch(() => undefined);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    const Missing = broken.View;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() =>
      root.render(
        <div data-screen="">
          <button type="button" data-controls="">
            Raccrocher
          </button>
          <OptionalChunk>
            <Missing tag="icons" />
          </OptionalChunk>
        </div>,
      ),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(host.querySelector('[data-screen]')).not.toBeNull();
    expect(host.querySelector('[data-controls]')).not.toBeNull();
    act(() => root.unmount());
    host.remove();
  });

  test('aucune frontière nue : l’écran, la couche et l’overlay d’appel n’ont plus de Suspense qui laisse remonter un import rejeté', () => {
    const bare = ['call-screen.tsx', 'call-overlay.tsx', 'call-layer.tsx'].filter((file) => /<Suspense\b/.test(readFileSync(join(SRC, 'components', file), 'utf8')));
    expect(bare).toEqual([]);
  });
});
