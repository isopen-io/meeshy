import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import type { PillSignal } from '@/lib/calls/call-edge-pill';
import type { ActiveCall, CallQuality } from '@/lib/calls/call-store';
import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';

import { CallEdgePillFace } from './call-edge-pill';
import { CallQualityChip } from './call-quality';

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
