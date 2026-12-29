import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import type { PillSignal } from '@/lib/calls/call-edge-pill';
import type { ActiveCall, CallQuality } from '@/lib/calls/call-store';
import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';

import { CallEdgePillFace } from './call-edge-pill';
import { CallQualityChip } from './call-quality';
import { CallSignalGlyph } from './call-signal-glyph';

/**
 * **UN SEUL GLYPHE RÉSEAU** (#24348 ; `CallSignalGlyph.swift` d'iOS sert l'en-tête ET la pilule de bord) — la capsule
 * de l'en-tête et la pilule dessinent les mêmes barres, de la même couleur, pour un même niveau : deux dessins
 * divergeraient en silence au premier retouche de l'un.
 */

beforeAll(async () => {
  await loadInterfaceCatalog('fr');
  await loadCallControlsCatalog('fr');
});

const quality = (level: CallQuality['level']): CallQuality => ({ level, packetLoss: 0, rtt: 0, jitter: 0, audioKbps: 0, videoKbps: 0, survival: 'sending' });

const svgOf = (html: string): string => html.match(/<svg[^>]*data-call-signal=[\s\S]*?<\/svg>/)?.[0] ?? '';

const header = (level: CallQuality['level']): string =>
  svgOf(renderToStaticMarkup(<CallQualityChip capsule={{ title: null, participantCount: null, duration: false, network: true }} clock={null} reconnecting={false} quality={quality(level)} language="fr" prominent={false} />));

const call: ActiveCall = {
  callId: 'call-1',
  conversationId: 'c-1',
  media: 'audio',
  direction: 'outgoing',
  isGroup: false,
  title: 'Amina Diallo',
  avatar: null,
  callerName: null,
  phase: { kind: 'connected' },
  connectedAt: 0,
  endedDurationSec: null,
  micMuted: false,
  cameraOn: false,
  facing: 'user',
  screenSharing: false,
  members: {},
  display: 'bubble',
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
};

const pill = (signal: PillSignal): string => svgOf(renderToStaticMarkup(<CallEdgePillFace id="face" call={call} signal={signal} language="fr" opacity={1} />));

describe('le glyphe réseau', () => {
  test('l’en-tête et la pilule de bord dessinent les mêmes barres pour un même niveau', () => {
    (['excellent', 'good', 'fair', 'poor'] as const).forEach((level) => {
      expect(header(level)).not.toBe('');
      expect(pill(level).replace(/ width="\d+(\.\d+)?" height="\d+(\.\d+)?"/, '')).toBe(header(level).replace(/ width="\d+(\.\d+)?" height="\d+(\.\d+)?"/, ''));
    });
  });

  test('la pilule dit aussi la coupure et la négociation : aucune barre allumée pour un lien perdu', () => {
    expect((pill('lost').match(/data-bar="on"/g) ?? []).length).toBe(0);
    expect((pill('connecting').match(/data-bar="on"/g) ?? []).length).toBe(2);
  });
});

describe('le glyphe réseau peint par style, jamais par attribut (#8935)', () => {
  const EXPECTED: Readonly<Record<PillSignal, { readonly bars: number; readonly token: string }>> = {
    excellent: { bars: 4, token: 'var(--ios-success)' },
    good: { bars: 3, token: 'var(--ios-success)' },
    fair: { bars: 2, token: 'var(--ios-warning)' },
    poor: { bars: 1, token: 'var(--ios-error)' },
    lost: { bars: 0, token: 'var(--ios-error)' },
    connecting: { bars: 2, token: 'var(--ios-indigo-400)' },
  };

  const rects = (signal: PillSignal): readonly string[] => renderToStaticMarkup(<CallSignalGlyph signal={signal} />).match(/<rect[^>]*>/g) ?? [];

  test('chaque verdict allume ses barres à la teinte attendue, par style.fill', () => {
    for (const [signal, expected] of Object.entries(EXPECTED) as readonly (readonly [PillSignal, { readonly bars: number; readonly token: string }])[]) {
      const bars = rects(signal);
      expect(bars).toHaveLength(4);
      const lit = bars.filter((rect) => rect.includes('data-bar="on"'));
      const off = bars.filter((rect) => rect.includes('data-bar="off"'));
      expect(lit).toHaveLength(expected.bars);
      expect(off).toHaveLength(4 - expected.bars);
      for (const rect of lit) expect(rect).toContain(`style="fill:${expected.token}"`);
      for (const rect of off) expect(rect).toContain('style="fill:var(--color-media-hairline)"');
    }
  });

  test('aucune barre ne porte var() dans l’attribut fill', () => {
    for (const signal of Object.keys(EXPECTED) as PillSignal[]) {
      for (const rect of rects(signal)) expect(rect).not.toMatch(/\sfill="/);
    }
  });
});
