import { StrictMode, act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, jest, test } from 'bun:test';

import type { ConversationsDeps } from '@/lib/api/conversations';
import { attachmentDefaults } from '@/lib/api/fixtures-base';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import type { Attachment } from '@/lib/api/types';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import {
  createMediaProcessingFailuresStore,
  type MediaProcessingFailuresApi,
} from '@/lib/api/media-processing-failures';
import {
  applyTranscriptionFailed,
  isMediaProcessingFailed,
} from '@/lib/api/realtime-media-processing-failed';

import { ON_DEMAND_STALL_MS, useAudioOnDemand, type AudioOnDemand } from './use-audio-on-demand';

/**
 * #10629 — UNE DEMANDE QUE LE SERVEUR MET EN FILE NE FIGE PAS LE BOUTON.
 * La passerelle répond `processing` et le résultat arrive par le temps réel ;
 * s'il n'arrive jamais (traducteur arrêté, socket coupée), « Transcription… »
 * restait affiché pour toujours, bouton désactivé. iOS lève l'attente après
 * un plafond (`requestServerTranscription`, 20 s) : le web fait de même, et
 * la demande se refait.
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

const wait = (ms: number) => act(async () => new Promise<void>((resolve) => setTimeout(resolve, ms)));

const onSilentClock = async (run: () => Promise<void>) => {
  jest.useFakeTimers();
  try {
    await run();
  } finally {
    jest.useRealTimers();
  }
};

const bare = (): Attachment =>
  ({
    ...attachmentDefaults,
    id: 'a-queued',
    messageId: 'm-queued',
    fileName: 'note.wav',
    originalName: 'note.wav',
    mimeType: 'audio/wav',
    fileSize: 4096,
    fileUrl: 'https://cdn.meeshy.me/note.wav',
    uploadedBy: 'u-kwame',
    createdAt: '2026-10-15T09:00:00.000Z',
    duration: 8_000,
  }) as Attachment;

const queuingGateway = () => {
  const calls: HttpRequest[] = [];
  const transport = {
    request: async (request: HttpRequest): Promise<ApiResult<unknown>> => {
      calls.push(request);
      return { ok: true, data: { status: 'processing', transcription: null } };
    },
  } as unknown as HttpTransport;
  const deps: ConversationsDeps = { source: 'gateway', transport };
  return { calls, deps };
};

const mount = (deps: ConversationsDeps) => {
  const state: { current: AudioOnDemand | null } = { current: null };
  function Probe() {
    state.current = useAudioOnDemand({ attachment: bare(), fallbackLanguage: 'fr', deps, stallAfterMs: 40 });
    return null;
  }
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<Probe />));
  const read = (): AudioOnDemand => {
    if (state.current === null) throw new Error('sonde non montée');
    return state.current;
  };
  return {
    read,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
};

describe('un vocal que le serveur ne lit pas n’offre aucune demande (#21529)', () => {
  const probe = (transcribable: boolean): AudioOnDemand => {
    const state: { current: AudioOnDemand | null } = { current: null };
    function Probe() {
      state.current = useAudioOnDemand({ attachment: bare(), fallbackLanguage: 'fr', deps: queuingGateway().deps, transcribable });
      return null;
    }
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => root.render(<Probe />));
    const read = state.current;
    act(() => root.unmount());
    if (read === null) throw new Error('sonde non montée');
    return read;
  };

  test('lisible : « Transcrire » est offert', () => {
    const offered = probe(true);
    expect(offered.canTranscribe).toBe(true);
  });

  test('illisible : pas de « Transcrire », une demande vouée au refus', () => {
    const refused = probe(false);
    expect(refused.canTranscribe).toBe(false);
  });
});

describe('une demande mise en file ne fige pas le lecteur (#10629)', () => {
  test('« Transcription… » se lève après le plafond, et « Transcrire » redemande', async () => {
    const { calls, deps } = queuingGateway();
    const probe = mount(deps);
    await act(async () => probe.read().transcribe());
    expect(probe.read().transcribing).toBe(true);

    await wait(80);
    expect(probe.read().transcribing).toBe(false);

    await act(async () => probe.read().transcribe());
    expect(calls.filter((call) => call.path.endsWith('/transcribe'))).toHaveLength(2);
    expect(probe.read().transcribing).toBe(true);
    probe.unmount();
  });

  test('une transcription en attente ne se redemande pas avant le plafond', async () => {
    const { calls, deps } = queuingGateway();
    const probe = mount(deps);
    await act(async () => probe.read().transcribe());
    await act(async () => probe.read().transcribe());
    expect(calls.filter((call) => call.path.endsWith('/transcribe'))).toHaveLength(1);
    probe.unmount();
  });
});

/**
 * #10759 — WHISPER MET ~25 s SUR STAGING : un plafond de 20 s rendait
 * « Transcrire » pendant que la tâche tournait encore, et la transcription
 * arrivait dix secondes plus tard. L'attente ne se lève que sur un vrai
 * silence (90 s) ; l'arrivée du résultat par le temps réel
 * (`audio:transcription-ready`, greffé sur la pièce) la lève aussitôt.
 */
describe('une transcription lente n’est pas prise pour un silence (#10759)', () => {
  const transcribed = (attachment: Attachment): Attachment => ({
    ...attachment,
    transcription: { type: 'audio', transcribedText: 'Bonjour à tous', language: 'fr', confidence: 0.9, source: 'whisper' },
  }) as Attachment;

  const mountLive = (deps: ConversationsDeps) => {
    const state: { current: AudioOnDemand | null } = { current: null };
    function Probe({ attachment }: { readonly attachment: Attachment }) {
      state.current = useAudioOnDemand({ attachment, fallbackLanguage: 'fr', deps });
      return null;
    }
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => root.render(<Probe attachment={bare()} />));
    const read = (): AudioOnDemand => {
      if (state.current === null) throw new Error('sonde non montée');
      return state.current;
    };
    return {
      read,
      receive: (attachment: Attachment) => act(() => root.render(<Probe attachment={attachment} />)),
      unmount: () => {
        act(() => root.unmount());
        container.remove();
      },
    };
  };

  const onFakeClock = async (run: () => Promise<void>) => {
    jest.useFakeTimers();
    try {
      await run();
    } finally {
      jest.useRealTimers();
    }
  };

  test('le plafond de sûreté est de 90 s', () => {
    expect(ON_DEMAND_STALL_MS).toBe(90_000);
  });

  test('une transcription arrivée à 30 s s’affiche sans que « Transcrire » soit revenu entre-temps', () =>
    onFakeClock(async () => {
      const { deps } = queuingGateway();
      const probe = mountLive(deps);
      await act(async () => probe.read().transcribe());

      for (const _second of Array.from({ length: 30 })) {
        act(() => jest.advanceTimersByTime(1_000));
        expect(probe.read().transcribing).toBe(true);
      }

      probe.receive(transcribed(bare()));
      expect(probe.read().served.transcription).toMatchObject({ transcribedText: 'Bonjour à tous' });
      expect(probe.read().transcribing).toBe(false);
      expect(probe.read().canTranscribe).toBe(false);
      probe.unmount();
    }));

  test('au-delà de 90 s sans rien, « Transcrire » revient et redemande', () =>
    onFakeClock(async () => {
      const { calls, deps } = queuingGateway();
      const probe = mountLive(deps);
      await act(async () => probe.read().transcribe());

      act(() => jest.advanceTimersByTime(89_000));
      expect(probe.read().transcribing).toBe(true);
      act(() => jest.advanceTimersByTime(1_000));
      expect(probe.read().transcribing).toBe(false);

      await act(async () => probe.read().transcribe());
      expect(calls.filter((call) => call.path.endsWith('/transcribe'))).toHaveLength(2);
      probe.unmount();
    }));
});

/**
 * #18537 — LA PASSERELLE DIT LA PANNE EN UNE SECONDE, LE LECTEUR L'ATTENDAIT 90.
 *
 * `audio:transcription-failed` / `audio:translation-failed` sont diffusés sur la
 * room de la conversation, et lus par iOS comme par Android depuis toujours. Le
 * web n'avait aucun puits : la puce restait figée sur « Transcription… » pendant
 * tout le plafond de SILENCE, puis rendait la main **sans servir le `notice`
 * dessiné pour cette phrase exacte**.
 *
 * Le harnais INJECTE son magasin : le singleton de module ferait fuir le verdict
 * d'un témoin dans le suivant, et un témoin qui hérite d'un état ne peut plus
 * dire ce qu'il garde.
 */
describe('une panne dite par le temps réel lève l’attente et se dit (#18537)', () => {
  const mountOn = (deps: ConversationsDeps, failures: MediaProcessingFailuresApi) => {
    const state: { current: AudioOnDemand | null } = { current: null };
    function Probe() {
      state.current = useAudioOnDemand({
        attachment: bare(),
        fallbackLanguage: 'fr',
       
        deps,
        stallAfterMs: 10_000,
        failures,
      });
      return null;
    }
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => root.render(<Probe />));
    const read = (): AudioOnDemand => {
      if (state.current === null) throw new Error('sonde non montée');
      return state.current;
    };
    return {
      read,
      unmount: () => {
        act(() => root.unmount());
        container.remove();
      },
    };
  };

  const failedEvent = (attachmentId: string) => ({
    conversationId: '68c1f0a9b2d4e5f601020304',
    messageId: 'm-queued',
    attachmentId,
    error: 'whisper unavailable',
  });

  test('« Transcription… » tombe à l’arrivée de la panne, bien avant le plafond, et la phrase est servie', async () => {
    const { deps } = queuingGateway();
    const failures = createMediaProcessingFailuresStore();
    const probe = mountOn(deps, failures);
    await act(async () => probe.read().transcribe());
    expect(probe.read().transcribing).toBe(true);
    expect(probe.read().notice).toBeNull();

    const payload = failedEvent('a-queued');
    expect(isMediaProcessingFailed(payload)).toBe(true);
    await act(async () => applyTranscriptionFailed(failures, payload));

    expect(probe.read().transcribing).toBe(false);
    expect(probe.read().notice).toBe('media.audio.transcribe_failed');
    probe.unmount();
  });

  test('la panne d’une AUTRE pièce ne touche pas celle-ci', async () => {
    const { deps } = queuingGateway();
    const failures = createMediaProcessingFailuresStore();
    const probe = mountOn(deps, failures);
    await act(async () => probe.read().transcribe());

    await act(async () => applyTranscriptionFailed(failures, failedEvent('a-autre')));

    expect(probe.read().transcribing).toBe(true);
    expect(probe.read().notice).toBeNull();
    probe.unmount();
  });

  test('redemander efface le verdict : la seconde demande affiche de nouveau son attente', async () => {
    const { calls, deps } = queuingGateway();
    const failures = createMediaProcessingFailuresStore();
    const probe = mountOn(deps, failures);
    await act(async () => probe.read().transcribe());
    await act(async () => applyTranscriptionFailed(failures, failedEvent('a-queued')));
    expect(probe.read().transcribing).toBe(false);

    await act(async () => probe.read().transcribe());

    expect(probe.read().transcribing).toBe(true);
    expect(probe.read().notice).toBeNull();
    expect(calls.filter((call) => call.path.endsWith('/transcribe'))).toHaveLength(2);
    probe.unmount();
  });

  /**
   * Les deux faits sont DISJOINTS, et c'est la moitié du lot qu'on casserait le
   * plus facilement : retirer le plafond parce que le temps réel existe figerait
   * le bouton pour toujours exactement quand le signal ne peut pas arriver.
   */
  test('le plafond de silence survit à l’arrivée du puits — rien ne vient, l’attente se lève quand même', () =>
    onSilentClock(async () => {
      const { deps } = queuingGateway();
      const failures = createMediaProcessingFailuresStore();
      const probe = mountOn(deps, failures);
      await act(async () => probe.read().transcribe());

      act(() => jest.advanceTimersByTime(9_000));
      expect(probe.read().transcribing).toBe(true);
      act(() => jest.advanceTimersByTime(1_000));

      expect(probe.read().transcribing).toBe(false);
      expect(probe.read().notice).toBeNull();
      probe.unmount();
    }));
});

/**
 * #21749 — « RETRANSCRIRE » QUAND LA TRANSCRIPTION EST AFFICHÉE (miroir iOS
 * `retranscribeButton` → `requestTranscription(force: true)`). La demande force
 * la passerelle à refaire Whisper ; l'attente dure jusqu'à ce qu'une transcription
 * NEUVE remplace celle qu'on a demandé de refaire, ou jusqu'au plafond.
 */
describe('retranscrire un vocal déjà transcrit (#21749)', () => {
  const withText = (text: string): Attachment =>
    ({ ...bare(), transcription: { type: 'audio', transcribedText: text, language: 'fr', confidence: 0.9, source: 'whisper' } }) as Attachment;

  const mountTranscribed = (deps: ConversationsDeps, transcribable = true) => {
    const state: { current: AudioOnDemand | null } = { current: null };
    function Probe({ attachment }: { readonly attachment: Attachment }) {
      state.current = useAudioOnDemand({ attachment, fallbackLanguage: 'fr', deps, stallAfterMs: 40, transcribable });
      return null;
    }
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => root.render(<Probe attachment={withText('Bonjour à tous')} />));
    const read = (): AudioOnDemand => {
      if (state.current === null) throw new Error('sonde non montée');
      return state.current;
    };
    return {
      read,
      receive: (attachment: Attachment) => act(() => root.render(<Probe attachment={attachment} />)),
      unmount: () => {
        act(() => root.unmount());
        container.remove();
      },
    };
  };

  test('un vocal transcrit offre « Retranscrire », jamais « Transcrire »', () => {
    const probe = mountTranscribed(queuingGateway().deps);
    expect(probe.read().canTranscribe).toBe(false);
    expect(probe.read().canRetranscribe).toBe(true);
    probe.unmount();
  });

  test('un vocal que le serveur ne lit pas n’offre pas « Retranscrire »', () => {
    const probe = mountTranscribed(queuingGateway().deps, false);
    expect(probe.read().canRetranscribe).toBe(false);
    probe.unmount();
  });

  test('un vocal sans transcription n’offre pas « Retranscrire »', () => {
    const probe = mount(queuingGateway().deps);
    expect(probe.read().canRetranscribe).toBe(false);
    probe.unmount();
  });

  test('retranscrire FORCE la passerelle et attend la transcription neuve', async () => {
    const { calls, deps } = queuingGateway();
    const probe = mountTranscribed(deps);
    await act(async () => probe.read().transcribe());
    const sent = calls.filter((call) => call.path.endsWith('/transcribe'));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toEqual({ force: true });
    expect(probe.read().transcribing).toBe(true);

    probe.receive(withText('Bonjour à toutes et à tous'));
    expect(probe.read().transcribing).toBe(false);
    expect(probe.read().served.transcription).toMatchObject({ transcribedText: 'Bonjour à toutes et à tous' });
    probe.unmount();
  });

  test('une première transcription ne force pas la passerelle', async () => {
    const { calls, deps } = queuingGateway();
    const probe = mount(deps);
    await act(async () => probe.read().transcribe());
    expect(calls.find((call) => call.path.endsWith('/transcribe'))?.body).toEqual({});
    probe.unmount();
  });

  test('l’attente d’une retranscription se lève au plafond', async () => {
    const { deps } = queuingGateway();
    const probe = mountTranscribed(deps);
    await act(async () => probe.read().transcribe());
    expect(probe.read().transcribing).toBe(true);
    await wait(80);
    expect(probe.read().transcribing).toBe(false);
    expect(probe.read().canRetranscribe).toBe(true);
    probe.unmount();
  });
});

/**
 * #22338 — `transcribe()` distribue une fermeture `.then` qui pose
 * `setTranscribeAskedOver` / `setNotice` / `setSupplied` après l'appel au
 * transport. Sans drapeau, une réponse tardive programme un rendu sur un
 * écran parti (`delete globalThis.window`).
 */
describe('useAudioOnDemand — réponse tardive après démontage (#22338)', () => {
  function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((res) => {
      resolve = res;
    });
    return { promise, resolve };
  }

  function gatedTransport(gate: { readonly promise: Promise<ApiResult<unknown>> }) {
    const transport = {
      request: (_request: HttpRequest): Promise<ApiResult<unknown>> => gate.promise,
    } as unknown as HttpTransport;
    return { source: 'gateway', transport } as ConversationsDeps;
  }

  function mountGated(deps: ConversationsDeps, strict: boolean) {
    const state: { current: AudioOnDemand | null } = { current: null };
    function Probe() {
      state.current = useAudioOnDemand({
        attachment: bare(),
        fallbackLanguage: 'fr',
        deps,
        stallAfterMs: 10_000,
        failures: createMediaProcessingFailuresStore(),
      });
      return null;
    }
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(strict ? <StrictMode>{<Probe />}</StrictMode> : <Probe />);
    });
    const read = (): AudioOnDemand => {
      if (state.current === null) throw new Error('sonde non montée');
      return state.current;
    };
    return {
      read,
      unmount: () => {
        act(() => root.unmount());
        container.remove();
      },
    };
  }

  test('sous StrictMode, une transcription servie devient la pièce enrichie', async () => {
    const gate = deferred<ApiResult<unknown>>();
    const probe = mountGated(gatedTransport(gate), true);
    await act(async () => {
      probe.read().transcribe();
      await Promise.resolve();
    });
    expect(probe.read().transcribing).toBe(true);
    gate.resolve({ ok: true, data: { transcription: { transcribedText: 'Bonjour à tous', language: 'fr', source: 'whisper' } } });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(probe.read().served.transcription).toMatchObject({ transcribedText: 'Bonjour à tous' });
    expect(probe.read().transcribing).toBe(false);
    probe.unmount();
  });

  test('un refus résolu après le démontage ne programme AUCUN rendu, même sans window', async () => {
    const gate = deferred<ApiResult<unknown>>();
    const probe = mountGated(gatedTransport(gate), false);
    await act(async () => {
      probe.read().transcribe();
      await Promise.resolve();
    });
    expect(probe.read().transcribing).toBe(true);
    probe.unmount();
    const realWindow = globalThis.window;
    delete (globalThis as { window?: unknown }).window;
    try {
      gate.resolve({ ok: false, status: 500, error: 'panne' });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    } finally {
      (globalThis as { window?: unknown }).window = realWindow;
    }
    expect(probe.read().notice).toBeNull();
    expect(probe.read().transcribing).toBe(true);
  });
});
