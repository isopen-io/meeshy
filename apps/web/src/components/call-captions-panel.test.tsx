import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, harness, PEER, type FakeLink } from '@/test-support/call-engine-harness';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { monotonicClock, TRANSLATION_WAIT_MS, type CallCaption } from '@/lib/calls/call-captions';
import { browserCaptionsDeps } from '@/lib/calls/call-captions-runtime';
import { speakerColor } from '@/lib/calls/call-speaker-color';
import { callStore, type ActiveCall } from '@/lib/calls/call-store';
import { useCaptionReveals } from '@/lib/calls/call-captions-unfold-store';
import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import { loadInterfaceCatalog, translate } from '@/lib/i18n-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from '@/lib/inline-interface-language-bootstrap.js';

import { CallCaptionsPanel, type CaptionsTimer } from './call-captions-panel';

const footerOf = (html: string): string => html.slice(html.indexOf('data-call-captions-footer'));

const colorOf = (line: Pick<CallCaption, 'speakerId' | 'speakerName'>): string => speakerColor(line.speakerId, line.speakerName);

/**
 * LE BANDEAU DES SOUS-TITRES (#8393) — un verre d'appel sombre, une couleur
 * STABLE par personne (celle du liseré de sa vignette), la petite étiquette
 * « EN → FR » d'une ligne traduite, et l'original déplié d'un toucher sur la
 * phrase. La région reste `aria-live` polie ; une ligne en révision n'y est
 * pas annoncée ; chaque texte porte `dir="auto"`.
 */

const caption = (overrides: Partial<CallCaption> = {}): CallCaption => ({
  id: 'w-1',
  speakerId: 'u-nadia',
  speakerName: 'Nadia',
  original: 'Hello everyone',
  translated: 'Bonjour à tous',
  pair: { from: 'en', to: 'fr' },
  isFinal: true,
  at: 1_000,
  mine: false,
  ...overrides,
});

const call = (overrides: Partial<ActiveCall> = {}): ActiveCall => ({
  callId: 'call-1',
  conversationId: 'c-1',
  media: 'audio',
  direction: 'outgoing',
  isGroup: false,
  title: 'Nadia',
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
  display: 'full',
  localStream: null,
  remoteStreams: {},
  captions: [caption()],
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

const panel = (overrides: Partial<ActiveCall> = {}, surface: 'glass' | 'inset' = 'glass') => renderToStaticMarkup(<CallCaptionsPanel call={call(overrides)} language="fr" colorOf={colorOf} surface={surface} />);

/**
 * Chaque témoin part d'un magasin des phrases révélées VIDE. Ce magasin vit au
 * niveau du module, donc pour tout le processus `bun test` : un autre fichier
 * qui touche une phrase de `call-1` (`call-screen-pill-text.test.tsx`, loi
 * 17.11) la laissait révélée, et les témoins ci-dessous rougissaient selon
 * l'ordre des fichiers. La fin d'un appel est le geste qui le vide
 * (`revealsAfter`) : on la joue, puis on rend au magasin d'appel son état.
 */
beforeEach(() => {
  const kept = callStore.getState();
  callStore.setState({ call: null });
  callStore.setState(kept, true);
});

describe('le bandeau', () => {
  test('un verre d’appel sombre — sauf posé DANS le cadre de verre d’un groupe (pas de verre sur verre)', () => {
    expect(panel()).toMatch(/<section[^>]*class="glass-call-prominent/);
    expect(panel({}, 'inset')).not.toContain('glass-call');
  });

  test('région vivante polie, texte en dir="auto"', () => {
    const html = panel();
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('dir="auto"');
  });

  test('le nom porte TOUJOURS la couleur de son auteur ; seule une phrase TRADUITE la prend, un original reste à l’encre de l’appel', () => {
    const html = panel({ captions: [caption(), caption({ id: 'w-2', speakerId: 'u-me', mine: true, translated: null, pair: null, original: 'Salut', at: 2_000 })] });
    const nadia = speakerColor('u-nadia', 'Nadia');
    const me = speakerColor('u-me', 'Nadia');
    expect(html).toContain(`<strong style="color:${nadia}">`);
    expect(html).toContain(`<strong style="color:${me}">`);
    expect(html).toContain(`<span dir="auto" style="color:${nadia}">Bonjour à tous</span>`);
    expect(html).toContain('<span dir="auto" style="color:var(--color-on-media)">Salut</span>');
    expect(panel({ captionsMode: 'original' })).toContain('<span dir="auto" style="color:var(--color-on-media)">Hello everyone</span>');
  });

  test('une ligne traduite porte l’étiquette « EN → FR » ; l’original n’en porte pas', () => {
    expect(panel()).toContain('EN → FR');
    expect(panel({ captionsMode: 'original' })).not.toContain('EN → FR');
    expect(panel({ captionsMode: 'original' })).toContain('Hello everyone');
  });

  test('une ligne en révision n’est pas annoncée', () => {
    expect(panel({ captions: [caption({ isFinal: false })] })).toContain('aria-hidden="true"');
  });
});

describe('#16665 — la capture dans le bandeau (R1)', () => {
  const karim = speakerColor('u-karim', 'Karim');

  test('« Karim · a fait une capture d’écran · 12:40 » : le pseudo à sa couleur, le reste à l’encre secondaire, l’heure de l’appel au bout', () => {
    const html = panel({ captions: [caption({ at: 700_000 })], journalNotes: [{ id: 'n1', kind: 'screenshot', userId: 'u-karim', name: 'Karim', at: 760_000 }] });
    expect(html).toContain('Bonjour à tous');
    /* #24130 : l'icône décorative de la sorte ouvre la ligne, avant le pseudo. */
    expect(html).toMatch(new RegExp(`<p class="py-1" dir="ltr" style="color:var\\(--color-on-media-3\\)" data-call-caption-note="screenshot"><span [^>]*aria-hidden="true" data-call-journal-note-icon="screenshot"><svg[\\s\\S]*?</svg></span><strong style="color:${karim}" data-call-journal-note-name=""><bdi>Karim</bdi> · </strong>a fait une capture d’écran · 12:40</p>`));
  });

  test('en arabe, la note suit la direction de l’interface et isole le pseudo latin', async () => {
    await loadInterfaceCatalog('ar');
    const html = renderToStaticMarkup(<CallCaptionsPanel call={call({ captions: [], journalNotes: [{ id: 'n1', kind: 'screenshot', userId: 'u-karim', name: 'Karim', at: 760_000 }] })} language="ar" colorOf={colorOf} />);
    expect(html).toMatch(/<p class="py-1" dir="rtl"[^>]*data-call-caption-note="screenshot"><span[^>]*data-call-journal-note-icon="screenshot"><svg[\s\S]*?<\/svg><\/span><strong[^>]*><bdi>Karim<\/bdi> · <\/strong>/);
  });

  test('la phrase traduite garde sa couleur et son étiquette « EN → FR » à côté de la capture', () => {
    const html = panel({ captions: [caption({ at: 700_000 })], journalNotes: [{ id: 'n1', kind: 'screenshot', userId: 'u-karim', name: 'Karim', at: 760_000 }] });
    expect(html).toContain(`<span dir="auto" style="color:${speakerColor('u-nadia', 'Nadia')}">Bonjour à tous</span>`);
    expect(html).toContain('EN → FR');
  });

  test('le bandeau ne garde que les deux dernières entrées, phrases et captures mêlées', () => {
    const html = panel({
      captions: [caption({ id: 'old', original: 'Old', translated: 'Vieux', at: 1_000 }), caption({ id: 'new', original: 'New', translated: 'Neuf', at: 3_000 })],
      journalNotes: [{ id: 'n1', kind: 'recording', userId: 'u-karim', name: 'Karim', at: 2_000 }],
    });
    expect(html).not.toContain('Vieux');
    expect(html).toContain('a lancé un enregistrement d’écran');
    expect(html).toContain('Neuf');
  });

  test('l’enregistrement consenti : une phrase sans pseudo, à l’encre secondaire', () => {
    const html = panel({ captions: [], journalNotes: [{ id: 'r', kind: 'call-recording-stopped', userId: null, name: null, at: 60_000 }] });
    expect(html).toMatch(/data-call-caption-note="call-recording-stopped"[^>]*><span[^>]*data-call-journal-note-icon="call-recording-stopped"><svg[\s\S]*?<\/svg><\/span>Enregistrement de l’appel arrêté · 1:00<\/p>/);
    expect(html).not.toContain('Les sous-titres s’affichent ici');
  });
});

describe('les gestes', () => {
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

  beforeAll(async () => {
    await loadCallControlsCatalog('fr');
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
    act(() => root.render(<CallCaptionsPanel call={call(overrides)} language="fr" colorOf={colorOf} surface="glass" />));
    const press = (selector: string) => act(() => (host.querySelector(selector) as HTMLElement | null)?.click());
    const done = () => {
      act(() => root.unmount());
      host.remove();
    };
    return { host, press, done };
  };

  test('toucher une phrase traduite déplie son original sous elle, un second toucher le replie', () => {
    const view = mount();
    const line = view.host.querySelector('[data-call-caption-line="w-1"]');
    expect(line?.getAttribute('aria-expanded')).toBe('false');
    expect(view.host.querySelector('[data-call-caption-original]')).toBeNull();
    view.press('[data-call-caption-line="w-1"]');
    const original = view.host.querySelector('[data-call-caption-original]');
    expect(original?.textContent).toBe('Original · Hello everyone');
    expect(original?.getAttribute('dir')).toBe('ltr');
    const text = view.host.querySelector('[data-call-original-text]');
    expect(text?.textContent).toBe('Hello everyone');
    expect(text?.getAttribute('dir')).toBe('auto');
    expect(text?.getAttribute('lang')).toBe('en');
    expect(view.host.querySelector('[data-call-caption-line="w-1"]')?.getAttribute('aria-expanded')).toBe('true');
    view.press('[data-call-caption-line="w-1"]');
    expect(view.host.querySelector('[data-call-caption-line="w-1"]')?.getAttribute('aria-expanded')).toBe('false');
    view.done();
  });

  const settle = (ms: number) => act(async () => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  test('rien n’apparaît ni ne disparaît d’un coup : l’original déplié repart sous la phrase le temps d’un fondu, cachée au lecteur d’écran mais jamais inerte (loi 17.11), puis ne laisse rien', async () => {
    const view = mount();
    view.press('[data-call-caption-line="w-1"]');
    expect(view.host.querySelector('[data-call-caption-original]')?.hasAttribute('data-leaving')).toBe(false);
    view.press('[data-call-caption-line="w-1"]');
    const leaving = view.host.querySelector('[data-call-caption-original]');
    expect(leaving?.hasAttribute('data-leaving')).toBe(true);
    expect(leaving?.hasAttribute('inert')).toBe(false);
    expect(leaving?.getAttribute('aria-hidden')).toBe('true');
    await settle(260);
    expect(view.host.querySelector('[data-call-caption-original]')).toBeNull();
    view.done();
  });

  test('les trois points retombent en fondu à l’échéance, et le lecteur d’écran n’entend plus l’attente', async () => {
    const view = mount({ captions: [caption({ id: 'w-es', original: 'Hola a todos', translated: null, pair: null, origin: { language: 'es', foreign: true, awaitingUntil: performance.now() + 40 } })] });
    expect(view.host.querySelector('[data-call-caption-waiting]')?.hasAttribute('data-leaving')).toBe(false);
    expect(view.host.textContent).toContain('Traduction en cours');
    await settle(80);
    expect(view.host.querySelector('[data-call-caption-waiting]')?.hasAttribute('data-leaving')).toBe(true);
    expect(view.host.textContent).not.toContain('Traduction en cours');
    await settle(260);
    expect(view.host.querySelector('[data-call-caption-waiting]')).toBeNull();
    expect(view.host.querySelector('[data-call-caption-languages]')?.textContent).toBe('ES');
    view.done();
  });

  for (const [label, jump] of [
    ['recule', -3_600_000],
    ['avance', 3_600_000],
  ] as const) {
    test(`l’horloge murale ${label} d’une heure pendant l’attente : les points tiennent jusqu’à l’échéance monotone, puis tombent (#20298)`, async () => {
      const wall = Date.now();
      const until = performance.now() + 60;
      const realNow = Date.now;
      Date.now = () => wall + jump;
      const view = mount({ captions: [caption({ id: 'w-es', original: 'Hola a todos', translated: null, pair: null, origin: { language: 'es', foreign: true, awaitingUntil: until } })] });
      try {
        expect(view.host.querySelector('[data-call-caption-waiting]')?.hasAttribute('data-leaving')).toBe(false);
        expect(view.host.textContent).toContain('Traduction en cours');
        await settle(120);
        expect(view.host.textContent).not.toContain('Traduction en cours');
      } finally {
        Date.now = realNow;
        view.done();
      }
    });
  }

  test('le chunk des sous-titres remet au contrôleur la MÊME horloge que celle que le panneau lit par défaut (#20320)', () => {
    expect(browserCaptionsDeps().elapsed).toBe(monotonicClock);
  });

  test('le panneau lit l’horloge monotone du contrôleur : les points tombent quand SA fausse horloge passe l’échéance, sans toucher à performance.now (#20320)', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
    h.linkState(h.links[0] as FakeLink, 'connected');
    const channel = { readyState: 'open', send: () => undefined, onmessage: null as ((event: { data: string }) => void) | null, onclose: null };
    h.links[0]?.deps.onChannel?.(channel as unknown as RTCDataChannel);
    channel.onmessage?.({ data: JSON.stringify({ type: 'transcript-entry', entry: { id: 'w-es', callId: 'call-1', speakerId: PEER, speakerDisplayName: 'Amina', text: 'Hola a todos', language: 'es', capturedAtMs: 5_000, isFinal: true, confidence: 0.9 } }) });
    const live = (): ActiveCall => h.call() as ActiveCall;
    expect(live().captions[0]?.origin?.awaitingUntil).toBe(h.elapsed() + TRANSLATION_WAIT_MS);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const render = () => act(() => root.render(<CallCaptionsPanel call={live()} language="fr" colorOf={colorOf} surface="glass" timer={h.timer} />));
    render();
    try {
      expect(host.querySelector('[data-call-caption-waiting]')?.hasAttribute('data-leaving')).toBe(false);
      act(() => h.advance(TRANSLATION_WAIT_MS - 1));
      render();
      expect(host.textContent).toContain('Traduction en cours');
      act(() => h.advance(2));
      render();
      expect(host.querySelector('[data-call-caption-waiting]')?.hasAttribute('data-leaving')).toBe(true);
      expect(host.textContent).not.toContain('Traduction en cours');
    } finally {
      act(() => root.unmount());
      host.remove();
      h.engine.hangup();
    }
  });

  test('les points tombent SEULS quand l’horloge du contrôleur franchit l’échéance : aucun rerendu, le réveil suit l’horloge qu’il lit (#20419)', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
    h.linkState(h.links[0] as FakeLink, 'connected');
    const channel = { readyState: 'open', send: () => undefined, onmessage: null as ((event: { data: string }) => void) | null, onclose: null };
    h.links[0]?.deps.onChannel?.(channel as unknown as RTCDataChannel);
    channel.onmessage?.({ data: JSON.stringify({ type: 'transcript-entry', entry: { id: 'w-es', callId: 'call-1', speakerId: PEER, speakerDisplayName: 'Amina', text: 'Hola a todos', language: 'es', capturedAtMs: 5_000, isFinal: true, confidence: 0.9 } }) });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(<CallCaptionsPanel call={h.call() as ActiveCall} language="fr" colorOf={colorOf} surface="glass" timer={h.timer} />));
    try {
      expect(host.querySelector('[data-call-caption-waiting]')?.hasAttribute('data-leaving')).toBe(false);
      act(() => h.advance(TRANSLATION_WAIT_MS - 1));
      expect(host.textContent).toContain('Traduction en cours');
      act(() => h.advance(1));
      expect(host.querySelector('[data-call-caption-waiting]')?.hasAttribute('data-leaving')).toBe(true);
      expect(host.textContent).not.toContain('Traduction en cours');
      expect(host.querySelector('[data-call-caption-languages]')?.textContent).toBe('ES');
    } finally {
      act(() => root.unmount());
      host.remove();
      h.engine.hangup();
    }
  });

  test('deux attentes échelonnées tombent chacune SEULE à SON échéance : le réveil se reprogramme sur la suivante, et rien ne reste armé au démontage (#20419)', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
    h.linkState(h.links[0] as FakeLink, 'connected');
    const channel = { readyState: 'open', send: () => undefined, onmessage: null as ((event: { data: string }) => void) | null, onclose: null };
    h.links[0]?.deps.onChannel?.(channel as unknown as RTCDataChannel);
    const entry = (id: string, text: string, capturedAtMs: number) => channel.onmessage?.({ data: JSON.stringify({ type: 'transcript-entry', entry: { id, callId: 'call-1', speakerId: PEER, speakerDisplayName: 'Amina', text, language: 'es', capturedAtMs, isFinal: true, confidence: 0.9 } }) });
    const armed = new Set<object>();
    const timer: CaptionsTimer = {
      now: h.timer.now,
      schedule: (ms, fn) => {
        const token = {};
        armed.add(token);
        const cancel = h.timer.schedule(ms, () => {
          armed.delete(token);
          fn();
        });
        return () => {
          armed.delete(token);
          cancel();
        };
      },
    };
    entry('w-1', 'Hola a todos', 5_000);
    h.advance(1_000);
    entry('w-2', 'Buenas tardes', 6_000);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const leaving = () => [...host.querySelectorAll('[data-call-caption-waiting]')].map((dots) => dots.hasAttribute('data-leaving'));
    act(() => root.render(<CallCaptionsPanel call={h.call() as ActiveCall} language="fr" colorOf={colorOf} surface="glass" timer={timer} />));
    try {
      expect(leaving()).toEqual([false, false]);
      act(() => h.advance(TRANSLATION_WAIT_MS - 1_000));
      expect(leaving()).toEqual([true, false]);
      expect(armed.size).toBe(1);
      act(() => h.advance(999));
      expect(leaving()).toEqual([true, false]);
      act(() => root.unmount());
      expect(armed.size).toBe(0);
    } finally {
      host.remove();
      h.engine.hangup();
    }
  });

  test('la seconde attente tombe seule à son échéance, sans rerendu (#20419)', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
    h.linkState(h.links[0] as FakeLink, 'connected');
    const channel = { readyState: 'open', send: () => undefined, onmessage: null as ((event: { data: string }) => void) | null, onclose: null };
    h.links[0]?.deps.onChannel?.(channel as unknown as RTCDataChannel);
    const entry = (id: string, text: string, capturedAtMs: number) => channel.onmessage?.({ data: JSON.stringify({ type: 'transcript-entry', entry: { id, callId: 'call-1', speakerId: PEER, speakerDisplayName: 'Amina', text, language: 'es', capturedAtMs, isFinal: true, confidence: 0.9 } }) });
    entry('w-1', 'Hola a todos', 5_000);
    h.advance(1_000);
    entry('w-2', 'Buenas tardes', 6_000);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const leaving = () => [...host.querySelectorAll('[data-call-caption-waiting]')].map((dots) => dots.hasAttribute('data-leaving'));
    act(() => root.render(<CallCaptionsPanel call={h.call() as ActiveCall} language="fr" colorOf={colorOf} surface="glass" timer={h.timer} />));
    try {
      act(() => h.advance(TRANSLATION_WAIT_MS - 1_000));
      expect(leaving()).toEqual([true, false]);
      act(() => h.advance(1_000));
      expect(leaving()).toEqual([true, true]);
      expect(host.textContent).not.toContain('Traduction en cours');
    } finally {
      act(() => root.unmount());
      host.remove();
      h.engine.hangup();
    }
  });

  test('le pied pose le bouton Journal quand l’appel peut l’ouvrir, et il l’ouvre (#17346)', () => {
    const opened: string[] = [];
    const view = mount();
    expect(view.host.querySelector('[data-call-captions-journal]')).toBeNull();
    view.done();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(<CallCaptionsPanel call={call()} language="fr" colorOf={colorOf} onOpenJournal={() => opened.push('journal')} />));
    const button = host.querySelector('[data-call-captions-journal]') as HTMLElement | null;
    expect(button?.textContent).toBe('Journal');
    expect(host.querySelector('[data-call-captions-footer]')?.contains(button)).toBe(true);
    act(() => button?.click());
    expect(opened).toEqual(['journal']);
    act(() => root.unmount());
    host.remove();
  });

  test('en réglage « Original », une phrase qui a une traduction reste touchable : la toucher montre sa traduction, un second toucher rend l’original (L3.9)', () => {
    const view = mount({ callId: 'call-original', captionsMode: 'original' });
    const line = () => view.host.querySelector('[data-call-caption-line="w-1"]');
    expect(line()?.getAttribute('aria-pressed')).toBe('false');
    expect(line()?.textContent).toContain('Hello everyone');
    view.press('[data-call-caption-line="w-1"]');
    expect(line()?.getAttribute('aria-pressed')).toBe('true');
    expect(line()?.textContent).toContain('Bonjour à tous');
    expect(line()?.textContent).toContain('EN → FR');
    expect(view.host.querySelector('[data-call-caption-original]')).toBeNull();
    view.press('[data-call-caption-line="w-1"]');
    expect(line()?.getAttribute('aria-pressed')).toBe('false');
    expect(line()?.textContent).toContain('Hello everyone');
    view.done();
  });

  test('en réglage « Original », la phrase touchée CHANGE de texte sans rien déplier : le lecteur d’écran entend un bouton pressé, jamais « développé »', () => {
    const view = mount({ callId: 'call-original-a11y', captionsMode: 'original' });
    const line = () => view.host.querySelector('[data-call-caption-line="w-1"]');
    expect(line()?.hasAttribute('aria-expanded')).toBe(false);
    view.press('[data-call-caption-line="w-1"]');
    expect(line()?.hasAttribute('aria-expanded')).toBe(false);
    view.press('[data-call-caption-line="w-1"]');
    view.done();
    const translated = mount({ callId: 'call-translated-a11y' });
    expect(translated.host.querySelector('[data-call-caption-line="w-1"]')?.hasAttribute('aria-pressed')).toBe(false);
    translated.done();
  });

  test('rien n’apparaît d’un coup : la traduction révélée en réglage « Original » arrive en fondu (son texte est un NOUVEAU nœud, `call-caption-in` rejoue)', () => {
    const view = mount({ callId: 'call-original-fade', captionsMode: 'original' });
    const text = () => view.host.querySelector('[data-call-caption-line="w-1"] > span[dir="auto"]');
    const before = text();
    view.press('[data-call-caption-line="w-1"]');
    expect(text()?.textContent).toBe('Bonjour à tous');
    expect(text()).not.toBe(before);
    const revealed = text();
    view.press('[data-call-caption-line="w-1"]');
    expect(text()?.textContent).toBe('Hello everyone');
    expect(text()).not.toBe(revealed);
    view.done();
  });

  test('en réglage « Original », ma parole et une phrase sans traduction ne promettent rien à révéler', () => {
    const view = mount({ callId: 'call-original-bare', captionsMode: 'original', captions: [caption({ id: 'bare', translated: null, pair: null }), caption({ id: 'me', mine: true })] });
    expect(view.host.querySelector('[data-call-caption-line="bare"]')?.hasAttribute('aria-expanded')).toBe(false);
    expect(view.host.querySelector('[data-call-caption-line="me"]')?.hasAttribute('aria-expanded')).toBe(false);
    view.done();
  });

  test('l’original déplié survit au rangement : le panneau se démonte, revient, et la phrase est restée dépliée (L3.9)', () => {
    const first = mount({ callId: 'call-stowed' });
    first.press('[data-call-caption-line="w-1"]');
    expect(first.host.querySelector('[data-call-caption-original]')).not.toBeNull();
    first.done();
    const back = mount({ callId: 'call-stowed' });
    expect(back.host.querySelector('[data-call-caption-line="w-1"]')?.getAttribute('aria-expanded')).toBe('true');
    expect(back.host.querySelector('[data-call-caption-original]')?.textContent).toBe('Original · Hello everyone');
    back.done();
    const other = mount({ callId: 'call-next' });
    expect(other.host.querySelector('[data-call-caption-line="w-1"]')?.getAttribute('aria-expanded')).toBe('false');
    other.done();
  });

  test('la fin de l’appel libère les phrases révélées : le magasin ne garde rien de l’appel parti', () => {
    const first = mount({ callId: 'call-ending' });
    first.press('[data-call-caption-line="w-1"]');
    first.done();
    const kept = callStore.getState();
    act(() => callStore.setState({ call: null }));
    const back = mount({ callId: 'call-ending' });
    expect(back.host.querySelector('[data-call-caption-line="w-1"]')?.getAttribute('aria-expanded')).toBe('false');
    back.done();
    act(() => callStore.setState(kept, true));
  });

  test('le toucher garde son identité d’un rendu à l’autre : une phrase qui arrive ne redessine pas les lignes déjà là (CaptionLine est mémoïsée)', () => {
    const seen: ((id: string) => void)[] = [];
    function Probe({ tick }: { readonly tick: number }) {
      seen.push(useCaptionReveals('call-probe', 'band').toggle);
      return <i>{tick}</i>;
    }
    const host = document.createElement('div');
    const root = createRoot(host);
    act(() => root.render(<Probe tick={0} />));
    act(() => root.render(<Probe tick={1} />));
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(seen[0]);
    act(() => root.unmount());
  });

  test('le bandeau ne montre que le direct : le Journal vit dans son panneau (#8579)', () => {
    const view = mount();
    expect(view.host.querySelector('[data-call-captions-journal-toggle]')).toBeNull();
    expect(view.host.querySelector('[data-call-journal-entry]')).toBeNull();
    view.done();
  });
});

/**
 * LA PHRASE DIT SA LANGUE, SON ATTENTE ET « MOI » (planche P3-P5, miroir d'iOS
 * `CallCaptionLine`) : l'original d'une langue hors du Prisme part tout de suite,
 * étiqueté « EN », avec trois points tant qu'une traduction est attendue ; ma ligne
 * se dit « Moi » ; la région annonce « Sous-titres de l'appel ».
 */
describe('la phrase dit sa langue d’origine et son attente de traduction', () => {
  const spanish = (until: number | null, overrides: Partial<CallCaption> = {}) =>
    caption({ id: 'w-es', original: 'Hola a todos', translated: null, pair: null, origin: { language: 'es', foreign: true, awaitingUntil: until }, ...overrides });
  const soon = () => performance.now() + 60_000;

  test('l’original d’une langue étrangère porte sa langue seule, sans flèche', () => {
    const html = panel({ captions: [spanish(null)] });
    expect(html).toMatch(/data-call-caption-languages="">ES</);
    expect(html).not.toContain('→');
    expect(html).not.toContain('data-call-caption-waiting');
  });

  test('une traduction attendue ajoute trois points, cachés, et le dit au lecteur d’écran', () => {
    const html = panel({ captions: [spanish(soon())] });
    const dots = html.match(/data-call-caption-waiting=""><span class="inline-flex[^"]*" aria-hidden="true">((?:<span[^>]*><\/span>)+)<\/span>/)?.[1] ?? '';
    expect(dots.match(/<span[^>]*typingDot[^>]*><\/span>/g)).toHaveLength(3);
    expect(html).toContain('<span class="sr-only">, Traduction en cours</span>');
  });

  test('l’échéance passée, les points tombent et l’étiquette de la langue reste', () => {
    const html = panel({ captions: [spanish(performance.now() - 1)] });
    expect(html).not.toContain('data-call-caption-waiting');
    expect(html).toMatch(/data-call-caption-languages="">ES</);
  });

  test('une phrase non finale n’attend rien et reste pâle ; une langue du lecteur n’est pas étiquetée', () => {
    expect(panel({ captions: [spanish(null, { isFinal: false })] })).toContain('opacity:0.7');
    const html = panel({ captions: [spanish(null, { original: 'Bonjour', origin: { language: 'fr', foreign: false, awaitingUntil: null } })] });
    expect(html).not.toContain('data-call-caption-languages');
  });

  test('la traduction arrivée remplace l’original sur place : « EN → FR », plus de points', () => {
    const html = panel({ captions: [caption({ origin: { language: 'en', foreign: true, awaitingUntil: null } })] });
    expect(html).toContain('EN → FR');
    expect(html).not.toContain('data-call-caption-waiting');
  });

  test('ma ligne se dit « Moi » (« Me » en anglais), sans étiquette de langue ; le fil garde « Vous »', async () => {
    const mine = caption({ id: 'w-me', speakerId: 'u-me', mine: true, translated: null, pair: null, original: 'Salut', origin: null });
    expect(panel({ captions: [mine] })).toContain('Moi · </strong>');
    expect(panel({ captions: [mine] })).not.toContain('Vous');
    expect(panel({ captions: [mine] })).not.toContain('data-call-caption-languages');
    await loadInterfaceCatalog('en');
    expect(renderToStaticMarkup(<CallCaptionsPanel call={call({ captions: [mine] })} language="en" colorOf={colorOf} />)).toContain('Me · </strong>');
    expect(translate('fr', 'message.author.self')).toBe('Vous');
  });

  test('la région annonce « Sous-titres de l’appel », pas la légende du bouton', () => {
    const html = panel();
    expect(html).toContain('aria-label="Sous-titres de l’appel"');
    expect(html).not.toContain('aria-label="Sous-titres"');
  });

  test('le pied dit la traduction attendue, puis les langues comptées quand il y en a plusieurs', () => {
    expect(footerOf(panel({ captions: [spanish(soon())] }))).toContain('ES · traduction en cours');
    const mixed = [caption({ id: 'a', at: 1 }), caption({ id: 'b', at: 2, translated: 'Hola', pair: { from: 'es', to: 'fr' }, original: 'Hola a todos' })];
    expect(footerOf(panel({ captions: mixed }))).toContain('Traduit · 3 langues');
  });

  test('toute la bande retient son toucher : elle ne range pas les commandes d’une scène vidéo', () => {
    expect(panel()).toMatch(/<section[^>]*data-call-chrome-keep=""/);
  });

  test('les nouveaux textes existent dans les sept langues', async () => {
    await Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map((language) => loadInterfaceCatalog(language)));
    const keys = ['callCaptions.self', 'callCaptions.regionLabel', 'callCaptions.translating', 'callCaptions.footer.translating', 'callCaptions.footer.translatedLanguages.other', 'callCaptions.footer.translatedLanguages.one'] as const;
    for (const key of keys) {
      const texts = SUPPORTED_INTERFACE_LANGUAGES.map((language) => translate(language, key, { language: 'ES', count: '3' }));
      expect(texts.every((text) => text !== '' && !text.includes('{'))).toBe(true);
      expect(new Set(texts).size).toBeGreaterThan(5);
    }
  });
});

describe('la voix non transcrite (#9142)', () => {
  test('la note ne nomme pas le navigateur : la coque Android n’en a pas, et la note y est permanente', async () => {
    await Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map((language) => loadInterfaceCatalog(language)));
    const notes = SUPPORTED_INTERFACE_LANGUAGES.map((language) =>
      renderToStaticMarkup(<CallCaptionsPanel call={call({ transcription: 'unsupported' })} language={language} colorOf={colorOf} />).match(/data-call-captions-note="unsupported">([^<]*)</)?.[1] ?? '',
    );
    expect(notes.every((note) => note !== '')).toBe(true);
    expect(notes.filter((note) => /navigateur|browser|navegador|المتصفح/i.test(note))).toEqual([]);
  });
});

/**
 * #17343 · #17473 — LE PIED, COMME SUR iOS (`CallCaptionsFooter`) : il dit la paire
 * de la dernière phrase TRADUITE et le geste qui montre l'original, dans les sept
 * langues ; sans phrase traduite, il ne dit rien de plus — aucune étiquette de mode
 * qu'iOS ne pose pas. La note de la voix non transcrite (#9142) y reste.
 */
describe('le pied des sous-titres, aligné sur iOS (#17473)', () => {
  test('une phrase traduite : « EN → FR · toucher = original », sur une ligne', () => {
    const footer = footerOf(panel());
    expect(footer).toContain('EN → FR · toucher = original');
    expect(footer).toMatch(/<span class="truncate"[^>]*data-call-captions-pair="EN → FR">/);
  });

  test('sans phrase traduite, le pied ne pose aucune étiquette de mode', () => {
    for (const html of [panel({ captionsMode: 'original' }), panel({ captions: [caption({ translated: null, pair: null })] }), panel({ captions: [] })]) {
      const footer = footerOf(html);
      expect(footer).not.toContain('data-call-captions-pair');
      expect(footer).not.toContain('Traduits dans votre langue');
      expect(footer).not.toContain('Dans la langue d’origine');
    }
  });

  test('la note de la voix non transcrite reste au pied', () => {
    expect(footerOf(panel({ transcription: 'unsupported', captionsMode: 'original' }))).toContain('data-call-captions-note="unsupported"');
  });

  test('le geste est dit dans les sept langues, avec la paire en tête comme sur iOS', async () => {
    await Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map((language) => loadInterfaceCatalog(language)));
    const footers = SUPPORTED_INTERFACE_LANGUAGES.map((language) => renderToStaticMarkup(<CallCaptionsPanel call={call()} language={language} colorOf={colorOf} />).match(/data-call-captions-pair="EN → FR"[^>]*>([^<]*)</)?.[1] ?? '');
    expect(footers).toHaveLength(7);
    expect(footers.every((footer) => footer.startsWith('EN → FR · ') && footer.length > 'EN → FR · '.length)).toBe(true);
  });
});
