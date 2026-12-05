import { useEffect, useMemo, useRef, useState } from 'react';

import { mediaImageCrossOrigin } from '@/lib/net/api-runtime-cache';
import { talkieWaveRms } from '@/lib/talkie/talkie-header-law';

import { loudnessPlan, type LoudnessPlan } from './loudness';

/**
 * **LE NIVEAU D'UN VOCAL, APPLIQUÉ À SON ÉLÉMENT** (#12285, web).
 *
 * - Atténuer : le volume de l'élément (≤ 1), sans graphe ni CORS.
 * - Amplifier : le graphe Web Audio (source → gain → limiteur → sortie). Le
 *   limiteur (seuil −1 dBFS, ratio 20) retient les crêtes que le gain
 *   ferait écrêter. L'élément n'est routé qu'UNE fois (le navigateur refuse une
 *   seconde source sur le même élément) ; un plan qui change ne fait que
 *   changer le gain. Le contexte, suspendu tant que la page n'a pas eu de
 *   geste, est repris à chaque `play`.
 * - Sans graphe (navigateur ancien, témoins) : rien, le son d'avant.
 *
 * L'amplification exige que l'élément demande le mode CORS
 * (`loudnessAttributes`) : la route de flux de la passerelle rend
 * `Access-Control-Allow-Origin: *` (`mediaImageCrossOrigin`, la même
 * affirmation que pour les images). Ailleurs, le plan n'amplifie pas.
 */
export type LoudnessRoute = {
  readonly setGain: (gain: number) => void;
  readonly resume: () => void;
  readonly release: () => void;
};

export type LoudnessGraph = {
  readonly route: (element: HTMLMediaElement, gain: number) => LoudnessRoute | null;
  readonly existing?: (element: HTMLMediaElement) => { readonly setGain: (gain: number) => void } | null;
};

/**
 * **UNE ROUTE PAR ÉLÉMENT, PARTAGÉE PAR LE GAIN ET LE SPECTRE** (#21693). Le
 * navigateur refuse une seconde source sur le même élément : le routeur la crée
 * une fois (source → gain → limiteur → sortie) et la rend à qui la demande. Le
 * spectre du talkie y branche un analyseur en dérivation ; libérer le gain le
 * rend à 1 sans débrancher la source, sinon l'élément se tairait.
 */
export type MediaLevelTap = { readonly rms: () => number; readonly release: () => void };

export type MediaRouteNodes = {
  readonly setGain: (gain: number) => void;
  readonly resume: () => void;
  readonly tap: () => MediaLevelTap | null;
};

export type MediaRouter = {
  readonly route: (element: HTMLMediaElement) => MediaRouteNodes | null;
  readonly existing: (element: HTMLMediaElement) => MediaRouteNodes | null;
};

export function createMediaRouter(build: (element: HTMLMediaElement) => MediaRouteNodes | null): MediaRouter {
  const routes = new WeakMap<HTMLMediaElement, MediaRouteNodes>();
  const existing = (element: HTMLMediaElement): MediaRouteNodes | null => routes.get(element) ?? null;
  const route = (element: HTMLMediaElement): MediaRouteNodes | null => {
    const known = routes.get(element);
    if (known !== undefined) return known;
    const built = build(element);
    if (built === null) return null;
    routes.set(element, built);
    element.addEventListener('play', () => built.resume());
    return built;
  };
  return { route, existing };
}

export function routedLoudnessGraph(router: MediaRouter): LoudnessGraph {
  return {
    route: (element, gain) => {
      const nodes = router.route(element);
      if (nodes === null) return null;
      nodes.setGain(gain);
      return { setGain: nodes.setGain, resume: () => undefined, release: () => nodes.setGain(1) };
    },
    existing: (element) => router.existing(element),
  };
}

export type MediaLevelTaps = { readonly tap: (element: HTMLMediaElement) => MediaLevelTap | null };

export function createMediaLevelTaps({ router, proven, ready }: {
  readonly router: MediaRouter;
  readonly proven: (element: HTMLMediaElement) => boolean;
  readonly ready: () => boolean;
}): MediaLevelTaps {
  return {
    tap: (element) => {
      if (!proven(element) || !ready()) return null;
      const nodes = router.route(element);
      if (nodes === null) return null;
      if (element.volume < 1) {
        nodes.setGain(element.volume);
        element.volume = 1;
      }
      return nodes.tap();
    },
  };
}

type Routed = { readonly route: LoudnessRoute; readonly onPlay: () => void };

export type LoudnessApplier = {
  readonly apply: (element: HTMLMediaElement, plan: LoudnessPlan) => void;
  readonly release: (element: HTMLMediaElement) => void;
};

const gainOf = (plan: LoudnessPlan): number => (plan.kind === 'boost' ? plan.gain : plan.kind === 'attenuate' ? plan.volume : 1);

export function createLoudnessApplier(graph: LoudnessGraph): LoudnessApplier {
  const routed = new WeakMap<HTMLMediaElement, Routed>();
  const apply = (element: HTMLMediaElement, plan: LoudnessPlan): void => {
    const existing = routed.get(element);
    if (existing !== undefined) {
      existing.route.setGain(gainOf(plan));
      return;
    }
    if (plan.kind !== 'boost') {
      const shared = graph.existing?.(element) ?? null;
      if (shared !== null) shared.setGain(gainOf(plan));
      else element.volume = gainOf(plan);
      return;
    }
    const route = graph.route(element, plan.gain);
    if (route === null) return;
    const onPlay = (): void => route.resume();
    element.addEventListener('play', onPlay);
    routed.set(element, { route, onPlay });
  };
  const release = (element: HTMLMediaElement): void => {
    const existing = routed.get(element);
    if (existing === undefined) return;
    element.removeEventListener('play', existing.onPlay);
    existing.route.release();
    routed.delete(element);
  };
  return { apply, release };
}

type AudioContextCtor = new () => AudioContext;

const audioContextCtor = (): AudioContextCtor | null => {
  if (typeof window !== 'object') return null;
  const scope = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
};

const shared: { context?: AudioContext } = {};

function sharedContext(): AudioContext | null {
  if (shared.context !== undefined) return shared.context;
  const Ctor = audioContextCtor();
  if (Ctor === null) return null;
  shared.context = new Ctor();
  return shared.context;
}

const LIMITER = { threshold: -1, knee: 0, ratio: 20, attack: 0.003, release: 0.1 } as const;

const ANALYSER_SIZE = 1024;

const browserRouter = createMediaRouter((element) => {
  const context = sharedContext();
  if (context === null) return null;
  try {
    const source = context.createMediaElementSource(element);
    const amplifier = context.createGain();
    amplifier.gain.value = 1;
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = LIMITER.threshold;
    limiter.knee.value = LIMITER.knee;
    limiter.ratio.value = LIMITER.ratio;
    limiter.attack.value = LIMITER.attack;
    limiter.release.value = LIMITER.release;
    source.connect(amplifier).connect(limiter).connect(context.destination);
    return {
      setGain: (next) => {
        amplifier.gain.value = next;
      },
      resume: () => {
        if (context.state === 'suspended') void context.resume().catch(() => undefined);
      },
      tap: () => {
        const analyser = context.createAnalyser();
        analyser.fftSize = ANALYSER_SIZE;
        source.connect(analyser);
        const frame = new Float32Array(analyser.fftSize);
        return {
          rms: () => {
            analyser.getFloatTimeDomainData(frame);
            return talkieWaveRms(frame);
          },
          release: () => {
            try {
              source.disconnect(analyser);
            } catch {
              return;
            }
          },
        };
      },
    };
  } catch {
    return null;
  }
});

export const browserLoudnessGraph: LoudnessGraph = routedLoudnessGraph(browserRouter);

const corsReadable = new WeakSet<HTMLMediaElement>();

/** L'élément est parti en CORS, sur une origine prouvée, et a lu ses métadonnées : un analyseur peut l'écouter sans le taire. */
export const mediaCorsReadable = (element: HTMLMediaElement): boolean => corsReadable.has(element);

/** Une source de la page (blob créé par elle, data:, ou même origine) ne passe pas par CORS : un analyseur l'écoute sans la taire. */
export const mediaSameOrigin = ({ src, pageHref }: { readonly src: string; readonly pageHref: string | null }): boolean => {
  if (src === '' || pageHref === null) return false;
  if (src.startsWith('data:')) return true;
  try {
    return new URL(src, pageHref).origin === new URL(pageHref).origin;
  } catch {
    return false;
  }
};

export const mediaLevelProof =
  (pageHref: () => string | null) =>
  (element: HTMLMediaElement): boolean =>
    mediaCorsReadable(element) || mediaSameOrigin({ src: element.currentSrc === '' ? element.src : element.currentSrc, pageHref: pageHref() });

const contextRunning = (): boolean => {
  const context = sharedContext();
  if (context === null) return false;
  if (context.state === 'running') return true;
  void context.resume().catch(() => undefined);
  return false;
};

export const resumeMediaLevelContext = (): Promise<void> => {
  const context = sharedContext();
  if (context === null || context.state === 'running') return Promise.resolve();
  return context.resume().catch(() => undefined);
};

export const browserMediaLevelTaps: MediaLevelTaps = createMediaLevelTaps({
  router: browserRouter,
  proven: mediaLevelProof(() => (typeof location === 'object' ? location.href : null)),
  ready: contextRunning,
});

const browserApplier = createLoudnessApplier(browserLoudnessGraph);

/**
 * **LA PREUVE CORS** (#12285, tour 5) — un élément audio branché sur un graphe
 * Web Audio alors que sa réponse n'est pas lisible en CORS sort du SILENCE. La
 * preuve se prend donc AVANT de demander le mode CORS à l'élément : une sonde
 * `HEAD` en mode `cors`, une fois par origine. Elle lève quand l'en-tête manque
 * (`refused`) ; elle répond quand il est là (`readable`). Un chargement en CORS
 * qui échoue ensuite retire la preuve pour l'origine.
 */
export type CorsVerdict = 'unknown' | 'readable' | 'refused';

export type CorsLedger = {
  readonly verdict: (src: string) => CorsVerdict;
  readonly probe: (src: string) => Promise<CorsVerdict>;
  readonly refuse: (src: string) => void;
};

const originOf = (src: string): string => {
  try {
    return new URL(src, typeof location === 'object' ? location.href : 'https://meeshy.invalid').origin;
  } catch {
    return src;
  }
};

export function createCorsLedger(check: (src: string) => Promise<boolean>): CorsLedger {
  const verdicts = new Map<string, CorsVerdict>();
  const pending = new Map<string, Promise<CorsVerdict>>();
  const verdict = (src: string): CorsVerdict => verdicts.get(originOf(src)) ?? 'unknown';
  const probe = (src: string): Promise<CorsVerdict> => {
    const origin = originOf(src);
    const known = verdicts.get(origin);
    if (known !== undefined) return Promise.resolve(known);
    const inFlight = pending.get(origin);
    if (inFlight !== undefined) return inFlight;
    const run = check(src)
      .catch(() => false)
      .then((readable) => {
        if (!verdicts.has(origin)) verdicts.set(origin, readable ? 'readable' : 'refused');
        pending.delete(origin);
        return verdicts.get(origin) ?? 'refused';
      });
    pending.set(origin, run);
    return run;
  };
  return { verdict, probe, refuse: (src) => verdicts.set(originOf(src), 'refused') };
}

const browserCorsLedger = createCorsLedger(async (src) => {
  if (typeof fetch !== 'function') return false;
  const response = await fetch(src, { method: 'HEAD', mode: 'cors', credentials: 'omit', cache: 'no-store' });
  return response.ok;
});

export type LoudnessLevel = {
  /** À répandre sur l'`<audio>` : le mode CORS, seulement quand la preuve est faite. */
  readonly attributes: { readonly crossOrigin?: 'anonymous' };
  /** À ajouter à la `key` de l'`<audio>` : change quand un chargement en CORS a échoué, pour remonter l'élément en lecture directe. */
  readonly remountKey: string;
};

type LoadState = { readonly corsAtLoad: boolean | null; readonly readable: boolean; readonly failed: boolean };

const FRESH: LoadState = { corsAtLoad: null, readable: false, failed: false };

/**
 * Le niveau d'un vocal monté, appliqué à son élément. SÛR PAR DÉFAUT : le
 * graphe Web Audio n'est branché qu'après DEUX preuves — la sonde CORS de
 * l'origine, puis les métadonnées lues par un élément PARTI en
 * `crossOrigin="anonymous"`. Un élément parti sans le mode CORS le garde, sans
 * gain ; un élément parti en CORS qui échoue est remonté en lecture directe.
 * L'atténuation, elle, ne passe que par le volume et n'attend rien.
 */
export function useLoudnessLevel(params: {
  readonly element: HTMLMediaElement | null;
  readonly lufs: number | null | undefined;
  readonly playsOriginal: boolean;
  /** L'adresse RÉSOLUE que joue l'élément. */
  readonly src: string;
  readonly applier?: LoudnessApplier;
  readonly ledger?: CorsLedger;
  /** Le spectre du talkie veut écouter l'élément : il demande la même preuve que l'amplification. */
  readonly wantsAnalyser?: boolean;
}): LoudnessLevel {
  const { element, lufs, playsOriginal, src } = params;
  const applier = params.applier ?? browserApplier;
  const ledger = params.ledger ?? browserCorsLedger;
  const [, setProbed] = useState(0);
  const [load, setLoad] = useState<LoadState>(FRESH);
  const [remounts, setRemounts] = useState(0);
  const loadRef = useRef<LoadState>(FRESH);

  const streamRoute = mediaImageCrossOrigin(src) === 'anonymous';
  const verdict = ledger.verdict(src);
  const plan = useMemo(() => loudnessPlan({ lufs, playsOriginal, boostable: streamRoute }), [lufs, playsOriginal, streamRoute]);
  const wantsGraph = plan.kind === 'boost' || (params.wantsAnalyser === true && streamRoute);
  const wantsCors = wantsGraph && verdict === 'readable';
  const crossOrigin = load.corsAtLoad ?? wantsCors;

  useEffect(() => {
    if (!wantsGraph || verdict !== 'unknown') return undefined;
    const alive = { current: true };
    void ledger.probe(src).then(() => {
      if (alive.current) setProbed((count) => count + 1);
    });
    return () => {
      alive.current = false;
    };
  }, [ledger, wantsGraph, src, verdict]);

  useEffect(() => {
    if (element === null) return undefined;
    const update = (next: LoadState): void => {
      loadRef.current = next;
      setLoad(next);
    };
    update(FRESH);
    const onLoadStart = (): void => {
      if (loadRef.current.corsAtLoad === null) update({ ...loadRef.current, corsAtLoad: element.crossOrigin === 'anonymous' });
    };
    const onMetadata = (): void => {
      if (loadRef.current.corsAtLoad !== true) return;
      corsReadable.add(element);
      update({ ...loadRef.current, readable: true });
    };
    const onError = (): void => {
      corsReadable.delete(element);
      if (loadRef.current.corsAtLoad !== true || loadRef.current.readable) return;
      ledger.refuse(src);
      update({ ...loadRef.current, failed: true });
      setRemounts((count) => count + 1);
    };
    element.addEventListener('loadstart', onLoadStart);
    element.addEventListener('loadedmetadata', onMetadata);
    element.addEventListener('error', onError);
    return () => {
      corsReadable.delete(element);
      element.removeEventListener('loadstart', onLoadStart);
      element.removeEventListener('loadedmetadata', onMetadata);
      element.removeEventListener('error', onError);
    };
  }, [element, ledger, src]);

  const applied: LoudnessPlan = plan.kind === 'boost' && !load.readable ? { kind: 'none' } : plan;

  useEffect(() => {
    if (element !== null) applier.apply(element, applied);
  }, [applier, element, applied.kind, gainOf(applied)]);

  useEffect(() => {
    if (element === null) return undefined;
    return () => applier.release(element);
  }, [applier, element]);

  return { attributes: crossOrigin && !load.failed ? { crossOrigin: 'anonymous' } : {}, remountKey: remounts === 0 ? '' : `:direct${remounts}` };
}
