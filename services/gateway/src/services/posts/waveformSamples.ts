/**
 * Échantillons de forme d'onde d'un son.
 *
 * `Sound.waveform` est déclaré et lu depuis toujours, mais n'avait **aucun
 * écrivain** : le champ valait `[]` pour toute la bibliothèque. Le client
 * envoyait pourtant déjà ses échantillons — le serveur les jetait.
 *
 * Module partagé parce que les **deux** chemins de création d'un `Sound` en ont
 * besoin : la capture d'un son original (`captureTracks` → `SoundCaptureService`)
 * et l'upload manuel (`routes/posts/audio.ts`). Un plafond dupliqué dans deux
 * fichiers finirait par diverger.
 */

/** Plafond aligné sur `StoryAudioObjectSchema.waveformSamples` (`routes/posts/types.ts`). */
export const MAX_WAVEFORM_SAMPLES = 2048;

/**
 * Échantillons exploitables, ou `undefined`. Filtre les entrées non numériques
 * et non finies : `Float[]` en Prisma/MongoDB n'accepte pas `NaN`, et le
 * tableau vient entièrement du client.
 */
export function cleanWaveformSamples(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const clean = value
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    .slice(0, MAX_WAVEFORM_SAMPLES);
  return clean.length > 0 ? clean : undefined;
}

/**
 * Lit le champ multipart `waveform` de l'upload manuel.
 *
 * Décoder l'audio côté serveur imposerait ffmpeg dans le conteneur gateway pour
 * une donnée purement décorative, que le client possède déjà pour l'afficher.
 * Un champ malformé est **ignoré**, jamais une cause de rejet : on ne fait pas
 * échouer l'envoi d'un fichier sur un ornement.
 */
export function parseWaveformField(raw: unknown): number[] {
  if (typeof raw !== 'string' || raw.length === 0) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return cleanWaveformSamples(parsed) ?? [];
  } catch {
    return [];
  }
}

/**
 * Nombre d'échantillons rendus par la capture SERVEUR (#6602) — assez pour un
 * sélecteur de zone lisible, très en-deçà de `MAX_WAVEFORM_SAMPLES`.
 */
export const COMPUTED_WAVEFORM_SAMPLES = 100;

/** Crêtes retenues d'un flux, quelle que soit sa durée : quatre secondes à 8 kHz sans rien replier. */
const KEPT_PEAKS = 32_768;

const int16 = (low: number, high: number): number => ((low | (high << 8)) << 16) >> 16;

export type Pcm16Waveform = {
  readonly add: (chunk: Buffer) => void;
  readonly samples: (targetSamples?: number) => number[];
};

/**
 * Réduit un flux PCM 16 bits signé, MONO, en `targetSamples` amplitudes de
 * crête normalisées dans `[0, 1]` — une valeur par tranche égale du flux.
 *
 * Le flux se lit AU FIL de l'eau et ne se garde pas : seules ses crêtes
 * restent, par fenêtres dont la largeur double quand elles sont toutes prises.
 * La mémoire ne dépend donc pas de la durée du son (#26415), et chaque tranche
 * est juste à une fenêtre près. Le décodage (ffmpeg, cf. `SoundCaptureService`)
 * reste dehors : aucun binaire externe n'est nécessaire pour tester. Un flux
 * vide ou plus court qu'un seul échantillon 16 bits rend `[]`.
 */
export function pcm16Waveform(): Pcm16Waveform {
  const peaks = new Uint16Array(KEPT_PEAKS);
  let window = 1;
  let count = 0;
  let pendingByte: number | null = null;

  const widen = (): void => {
    for (let i = 0; i < KEPT_PEAKS / 2; i++) peaks[i] = Math.max(peaks[2 * i], peaks[2 * i + 1]);
    peaks.fill(0, KEPT_PEAKS / 2);
    window *= 2;
  };

  const take = (sample: number): void => {
    if (count === window * KEPT_PEAKS) widen();
    const at = Math.floor(count / window);
    const amplitude = Math.abs(sample);
    if (amplitude > peaks[at]) peaks[at] = amplitude;
    count += 1;
  };

  return {
    add: (chunk) => {
      if (chunk.length === 0) return;
      const start = pendingByte === null ? 0 : 1;
      if (pendingByte !== null) take(int16(pendingByte, chunk[0]));
      const end = chunk.length - ((chunk.length - start) % 2);
      for (let i = start; i < end; i += 2) take(int16(chunk[i], chunk[i + 1]));
      pendingByte = end < chunk.length ? chunk[end] : null;
    },
    samples: (targetSamples = COMPUTED_WAVEFORM_SAMPLES) => {
      if (count === 0 || targetSamples <= 0) return [];
      const bucketSize = Math.max(1, Math.floor(count / targetSamples));
      const result: number[] = [];
      for (let start = 0; start < count && result.length < targetSamples; start += bucketSize) {
        const end = Math.min(start + bucketSize, count);
        let peak = 0;
        for (let i = Math.floor(start / window); i * window < end; i++) peak = Math.max(peak, peaks[i]);
        result.push(Math.min(1, peak / 32768));
      }
      return result;
    },
  };
}
