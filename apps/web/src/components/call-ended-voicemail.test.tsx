import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { GLYPHS } from '@/components/glyphs';
import { appQueryClient } from '@/lib/api/query-client';
import type { ActiveCall, CallEndReason } from '@/lib/calls/call-store';
import { voicemailIntentStore } from '@/lib/calls/voicemail-offer';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { href } from '@/routes/route-table';
import { createActMounter } from '@/test-support/act-mount';
import { callRoundBlurs, callRoundDiameter, callRoundOf, callRoundTone } from '@/test-support/call-round';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallEndedControls } from './call-ended-controls';

/**
 * **« LAISSER UN MESSAGE » SUR L'ÉCRAN DE FIN** (#21180) — offert à l'appelant
 * d'un appel 1:1 resté sans réponse, là où le fil peut l'envoyer ; le toucher
 * ouvre le fil de la conversation avec la prise de messagerie demandée.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const browser = () => window as Window & { readonly happyDOM?: { readonly setURL: (url: string) => void } };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(globalThis, 'MediaRecorder', { value: class {}, configurable: true });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({}) } });
  await Promise.all((['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'] as const).map((language) => loadInterfaceCatalog(language)));
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  Reflect.deleteProperty(globalThis, 'MediaRecorder');
  Reflect.deleteProperty(navigator, 'mediaDevices');
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => {
  mounter.unmountAll();
  voicemailIntentStore.setState({ intent: null });
  appQueryClient.removeQueries({ queryKey: ['conversations'] });
});

const CALL_ID = '65a0c0ffee0000000000abcd';

const ended = (reason: CallEndReason, overrides: Partial<ActiveCall> = {}): ActiveCall => ({
  callId: CALL_ID,
  conversationId: 'c-vm',
  media: 'audio',
  direction: 'outgoing',
  isGroup: false,
  title: 'Amina Diallo',
  avatar: null,
  callerName: null,
  phase: { kind: 'ended', reason, detail: null },
  connectedAt: null,
  endedDurationSec: null,
  micMuted: false,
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
  ...overrides,
});

const voicemailButton = () => document.querySelector<HTMLButtonElement>('[data-call-voicemail]');

describe('« Laisser un message » (#21180)', () => {
  test('un appel sans réponse l’offre, nommé dans chaque langue', async () => {
    for (const language of ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'] as const) {
      await mounter.mount(<CallEndedControls call={ended('missed')} language={language} />);
      const label = voicemailButton()?.getAttribute('aria-label') ?? '';
      expect(label).not.toBe('');
      expect(label).not.toContain('call.');
      mounter.unmountAll();
    }
    await mounter.mount(<CallEndedControls call={ended('rejected')} language="fr" />);
    expect(voicemailButton()?.getAttribute('aria-label')).toBe('Laisser un message');
  });

  test('un appel raccroché, décroché, de groupe ou reçu ne l’offre pas', async () => {
    for (const call of [ended('local'), ended('remote', { connectedAt: 1 }), ended('missed', { isGroup: true }), ended('missed', { direction: 'incoming' })]) {
      await mounter.mount(<CallEndedControls call={call} language="fr" />);
      expect(voicemailButton()).toBeNull();
      mounter.unmountAll();
    }
  });

  test('une conversation chiffrée de bout en bout ne l’offre pas : le web ne scelle pas', async () => {
    appQueryClient.setQueryData(['conversations', 'c-vm'], { id: 'c-vm', encryptionMode: 'e2ee' });
    await mounter.mount(<CallEndedControls call={ended('missed')} language="fr" />);
    expect(voicemailButton()).toBeNull();
  });

  test('le toucher demande la prise pour cet appel et ouvre le fil de la conversation', async () => {
    const before = window.location.href;
    browser().happyDOM?.setURL('http://localhost/');
    try {
      await mounter.mount(<CallEndedControls call={ended('missed')} language="fr" />);
      await mounter.click(voicemailButton());
      expect(voicemailIntentStore.getState().intent).toMatchObject({ callId: CALL_ID, conversationId: 'c-vm' });
      expect(`${window.location.pathname}${window.location.search}`).toBe(href('thread', { conversation: 'c-vm' }));
    } finally {
      browser().happyDOM?.setURL(before);
    }
  });
});

describe('« Réessayer » est le bouton de confirmation du kit (#25577)', () => {
  test('un appel perdu se relance par le disque vert plein du kit, à 60 px, sans flou à lui', async () => {
    await mounter.mount(<CallEndedControls call={ended('connectionLost')} language="fr" />);
    const retry = document.querySelector<HTMLButtonElement>('button[aria-label="Réessayer"]');
    expect(callRoundTone(retry)).toBe('confirm');
    expect(callRoundDiameter(retry)).toBe('60px');
    expect(callRoundBlurs(retry)).toBe(false);
    expect(callRoundOf(retry)?.style.getPropertyValue('--kit-btn-fill')).toBe('var(--ios-success)');
    expect(retry?.hasAttribute('style')).toBe(false);
  });
});

describe('une seule rangée, l’action à gauche et « Fermer » à droite (#24221)', () => {
  const row = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[data-call-ended-controls] button')).map((button) => button.getAttribute('aria-label'));

  test('la messagerie offerte : « Laisser un message · Fermer », sans « Réessayer »', async () => {
    await mounter.mount(<CallEndedControls call={ended('missed')} language="fr" />);
    expect(row()).toEqual(['Laisser un message', 'Fermer']);
  });

  test('un échec passager sans messagerie : « Réessayer · Fermer »', async () => {
    await mounter.mount(<CallEndedControls call={ended('failed', { direction: 'incoming' })} language="fr" />);
    expect(row()).toEqual(['Fermer']);
    mounter.unmountAll();
    await mounter.mount(<CallEndedControls call={ended('connectionLost')} language="fr" />);
    expect(row()).toEqual(['Réessayer', 'Fermer']);
    expect(voicemailButton()).toBeNull();
  });

  test('jamais trois actions ensemble, quel que soit le motif', async () => {
    for (const reason of ['missed', 'rejected', 'failed', 'connectionLost', 'local', 'remote', 'busy'] as const) {
      await mounter.mount(<CallEndedControls call={ended(reason)} language="fr" />);
      expect(row().length).toBeLessThanOrEqual(2);
      expect(row().at(-1)).toBe('Fermer');
      mounter.unmountAll();
    }
  });
});

describe('les pilules de fin d’iOS, en disques du kit : même icône, même couleur (#24221, `CallVoicemailPanel.swift`)', () => {
  const named = (label: string) => document.querySelector<HTMLButtonElement>(`[data-call-ended-controls] button[aria-label="${label}"]`);
  const drawn = (button: HTMLButtonElement | null) => button?.querySelector('svg path')?.getAttribute('d') ?? '';

  test('« Fermer » est la croix rouge d’iOS (`xmark`, `MeeshyColors.error`), jamais l’icône « réduire »', async () => {
    await mounter.mount(<CallEndedControls call={ended('connectionLost')} language="fr" />);
    expect(callRoundTone(named('Fermer'))).toBe('danger');
    expect(drawn(named('Fermer'))).toBe(/d="([^"]+)"/.exec(GLYPHS.x.body)?.[1] ?? 'absent');
  });

  test('« Laisser un message » est vert comme « Réessayer » (`MeeshyColors.success`)', async () => {
    await mounter.mount(<CallEndedControls call={ended('missed')} language="fr" />);
    expect(callRoundTone(voicemailButton())).toBe('confirm');
  });

  test('une conversation chiffrée retire la messagerie : l’échec passager retrouve « Réessayer · Fermer » (`unlessSealed`)', async () => {
    appQueryClient.setQueryData(['conversations', 'c-vm'], { id: 'c-vm', encryptionMode: 'e2ee' });
    await mounter.mount(<CallEndedControls call={ended('failed')} language="fr" />);
    expect(Array.from(document.querySelectorAll<HTMLButtonElement>('[data-call-ended-controls] button')).map((button) => button.getAttribute('aria-label'))).toEqual(['Réessayer', 'Fermer']);
  });
});
