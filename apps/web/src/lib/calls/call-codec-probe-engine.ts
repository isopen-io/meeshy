import type { EncodingInfo, VideoCodecFamily, VideoCodecProbe, VideoCodecProbeDeps } from './call-codec-probe';

/**
 * **LA SONDE DE CODEC, HORS DU MOTEUR** (#24776) — le corps de la sonde
 * (`mediaCapabilities.encodingInfo` sur chaque famille, la course contre son
 * délai, la sonde de CETTE page) vit dans son propre chunk
 * (`budgets.json` › `call_codec_probe`), chargé par `prime()`.
 *
 * Rien n'y perd : `call-codec-probe.ts` écrit déjà qu'« un appel ne l'attend
 * JAMAIS, il prend le résultat s'il est là et l'ordre statique sinon ». Un
 * chunk qui n'est pas encore arrivé rend exactement cet état-là — le même que
 * les premières 1,5 s de la sonde elle-même, que tout premier appel traverse
 * déjà. Le moteur, lui, n'emporte plus ces octets pour un appel VOCAL, ni pour
 * qui n'appelle jamais.
 */

export const PROBED_VIDEO_CODECS: readonly { readonly family: VideoCodecFamily; readonly contentType: string }[] = [
  { family: 'h264-high', contentType: 'video/H264;profile-level-id=640c1f;packetization-mode=1' },
  { family: 'h264-main', contentType: 'video/H264;profile-level-id=4d001f;packetization-mode=1' },
  { family: 'h264-baseline', contentType: 'video/H264;profile-level-id=42e01f;packetization-mode=1' },
  { family: 'vp9', contentType: 'video/VP9' },
  { family: 'vp8', contentType: 'video/VP8' },
];

export const CODEC_PROBE_TIMEOUT_MS = 1_500;

const PROBE_FORMAT = { width: 1280, height: 720, bitrate: 2_500_000, framerate: 30 } as const;

const defaultDelay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export function createVideoCodecProbe(deps: VideoCodecProbeDeps): VideoCodecProbe {
  const delay = deps.delay ?? defaultDelay;
  let started = false;
  let result: ReadonlySet<VideoCodecFamily> | null = null;

  const efficient = (info: EncodingInfo, contentType: string): Promise<boolean> =>
    Promise.race([
      info({ type: 'webrtc', video: { contentType, ...PROBE_FORMAT } }).then((answer) => answer.supported && answer.powerEfficient),
      delay(CODEC_PROBE_TIMEOUT_MS).then(() => false),
    ]).catch(() => false);

  return {
    prime: () => {
      if (started) return;
      started = true;
      const info = deps.encodingInfo();
      if (info === null) {
        result = new Set();
        return;
      }
      void Promise.all(PROBED_VIDEO_CODECS.map(async (probed) => ((await efficient(info, probed.contentType)) ? [probed.family] : []))).then((found) => {
        result = new Set(found.flat());
      });
    },
    current: () => result,
  };
}

function browserEncodingInfo(): EncodingInfo | null {
  if (typeof navigator !== 'object' || typeof navigator.mediaCapabilities?.encodingInfo !== 'function') return null;
  const capabilities = navigator.mediaCapabilities;
  return (query) => capabilities.encodingInfo(query);
}

/** La sonde de CETTE page. */
export const pageVideoCodecProbe: VideoCodecProbe = createVideoCodecProbe({ encodingInfo: browserEncodingInfo });
