/**
 * **LE CODEC ENCODÉ EN MATÉRIEL** (#19777) — `mediaCapabilities.encodingInfo`
 * (type `webrtc`) dit, pour chaque codec que l'appel peut négocier, si
 * l'appareil l'encode efficacement (`powerEfficient` : un encodeur matériel,
 * en pratique). `orderVideoCodecs` (`peer-link.ts`) s'en sert pour ranger les
 * codecs, H264 restant en tête dès qu'il est offert : les pairs natifs iOS et
 * Android l'encodent en matériel.
 *
 * Une sonde par page, bornée dans le temps : un appel ne l'attend JAMAIS, il
 * prend le résultat s'il est là et l'ordre statique sinon. AV1 n'est pas
 * sondé — l'appel l'exclut (iOS `P2PWebRTCClient+CodecPreferences.swift` :
 * support matériel inégal entre iOS, Chrome et Safari).
 */

export type VideoCodecFamily = 'h264-high' | 'h264-main' | 'h264-baseline' | 'vp8' | 'vp9';

export type EncodingInfoQuery = {
  readonly type: 'webrtc';
  readonly video: { readonly contentType: string; readonly width: number; readonly height: number; readonly bitrate: number; readonly framerate: number };
};

export type EncodingInfo = (query: EncodingInfoQuery) => Promise<{ readonly supported: boolean; readonly powerEfficient: boolean }>;

export type VideoCodecProbe = {
  /** Lance la sonde, une fois par page ; ne bloque rien. */
  readonly prime: () => void;
  /** Les familles encodées efficacement ; `null` tant que la sonde n'a pas conclu. */
  readonly current: () => ReadonlySet<VideoCodecFamily> | null;
};

export type VideoCodecProbeDeps = {
  readonly encodingInfo: () => EncodingInfo | null;
  readonly delay?: (ms: number) => Promise<void>;
};

/**
 * **LA SONDE DE CETTE PAGE, CHARGÉE À LA DEMANDE** (#24776) — `prime()` va
 * chercher le corps de la sonde (`call-codec-probe-engine.ts`, chunk
 * `call_codec_probe`) puis l'amorce ; `current()` rend `null` tant qu'il n'est
 * pas là, c'est-à-dire exactement ce que la sonde rend pendant ses 1,5 s
 * d'exécution — « un appel ne l'attend JAMAIS, il prend le résultat s'il est là
 * et l'ordre statique sinon ». Le moteur d'appel n'emporte donc plus ces
 * octets, et un chunk qui n'arrive pas laisse l'ordre statique, comme un
 * navigateur sans `mediaCapabilities`.
 */
export function lazyVideoCodecProbe(load: () => Promise<{ readonly pageVideoCodecProbe: VideoCodecProbe }>): VideoCodecProbe {
  let ready: VideoCodecProbe | null = null;
  let loading: Promise<void> | null = null;
  return {
    prime: () => {
      if (ready !== null) return void ready.prime();
      loading ??= load().then(
        (module) => void (ready = module.pageVideoCodecProbe).prime(),
        () => void (loading = null),
      );
    },
    current: () => ready?.current() ?? null,
  };
}

/** La sonde de CETTE page. */
export const videoCodecProbe: VideoCodecProbe = lazyVideoCodecProbe(() => import('./call-codec-probe-engine'));
