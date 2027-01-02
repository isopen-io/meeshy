/**
 * #16718 — le témoin ffmpeg ne doit plus dépendre du runner.
 *
 * Un `ffmpeg` de CI ou d'un poste n'est pas un autre : c'est le MÊME binaire
 * dont le build diffère. La version seule ne dit pas si `zscale` (donc le
 * mappage HDR), `tonemap`, `libx264`/`libx265`/`aac` ou `ffprobe` sont là :
 * la décision vient de `ffmpeg -filters` et `ffmpeg -encoders`, jamais du
 * numéro de version.
 *
 * Hors CI, une capacité manquante saute la suite EN LE DISANT ; sous CI,
 * elle ROUGIT en nommant l'étape qui installe ffmpeg — jamais un saut
 * silencieux, jamais une désactivation, et aucune échappatoire par variable
 * d'environnement. Même arbitrage que `redis-server-suite`.
 */

import { describe, it, expect } from '@jest/globals';
import { spawnSync } from 'child_process';

export type FfmpegCapabilities = {
  readonly ffmpegVersion: string | null;
  readonly ffprobeVersion: string | null;
  readonly filters: ReadonlySet<string>;
  readonly encoders: ReadonlySet<string>;
};

export type FfmpegCapabilityRequirement = {
  readonly filters: readonly string[];
  readonly encoders: readonly string[];
  readonly ffprobe?: boolean;
};

export type FfmpegCapabilitiesVerdict =
  | { readonly kind: 'run' }
  | { readonly kind: 'skip'; readonly reason: string }
  | { readonly kind: 'fail'; readonly reason: string };

/** Base des rendus réels : étiquetage BT.709, les trois encodeurs, `ffprobe`. */
export const FFMPEG_BASE_REQUIREMENT: FfmpegCapabilityRequirement = {
  filters: ['setparams', 'scale', 'format'],
  encoders: ['libx264', 'libx265', 'aac'],
  ffprobe: true,
};

/** L'HDR ajoute le mappage tonal (`zscale` + `tonemap`) à la base. */
export const FFMPEG_HDR_REQUIREMENT: FfmpegCapabilityRequirement = {
  filters: [...FFMPEG_BASE_REQUIREMENT.filters, 'zscale', 'tonemap'],
  encoders: [...FFMPEG_BASE_REQUIREMENT.encoders],
  ffprobe: true,
};

/**
 * `CI` est posée par GitHub Actions sur CHAQUE job. Les valeurs qu'un outil
 * pose pour dire « non » (`false`, `0`, chaîne vide) ne comptent pas comme
 * une promesse : la vérité est une valeur non vide, autre que `false`/`0`.
 */
export const ciDemandsFfmpeg = (env: Readonly<Record<string, string | undefined>>): boolean => {
  const raw = (env.CI ?? '').trim().toLowerCase();
  return raw !== '' && raw !== 'false' && raw !== '0';
};

/** Le nom est le second jeton ; le premier ne porte que des drapeaux (`.`, majuscules). */
function parseListing(output: string): Set<string> {
  const names = new Set<string>();
  for (const line of output.split('\n')) {
    const [flags, name] = line.trim().split(/\s+/);
    if (!flags || !name) continue;
    if (!/^[.A-Z]+$/.test(flags) || !/^[a-z][a-z0-9_]*$/.test(name)) continue;
    names.add(name);
  }
  return names;
}

export const parseFfmpegFilters = (output: string): Set<string> => parseListing(output);
export const parseFfmpegEncoders = (output: string): Set<string> => parseListing(output);

export const missingFfmpegCapabilities = (
  capabilities: FfmpegCapabilities,
  requirement: FfmpegCapabilityRequirement,
): string[] => {
  const missing: string[] = [];
  for (const filter of requirement.filters) {
    if (!capabilities.filters.has(filter)) missing.push(filter);
  }
  for (const encoder of requirement.encoders) {
    if (!capabilities.encoders.has(encoder)) missing.push(encoder);
  }
  if (requirement.ffprobe === true && capabilities.ffprobeVersion === null) missing.push('ffprobe');
  return missing;
};

export const ffmpegCapabilitiesVerdict = (input: {
  readonly missing: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
}): FfmpegCapabilitiesVerdict => {
  if (input.missing.length === 0) return { kind: 'run' };
  const list = input.missing.join(', ');
  if (ciDemandsFfmpeg(input.env)) {
    return {
      kind: 'fail',
      reason: `ffmpeg sans « ${list} » alors que la CI le DEMANDE : l'étape « Install ffmpeg, jpegtran, avifenc, heif-convert and redis-server (gateway) » de .github/workflows/ci.yml doit installer un build avec ces capacités. Une suite SAUTÉE est verte — ce rouge est volontaire (#16718).`,
    };
  }
  return {
    kind: 'skip',
    reason: `ffmpeg sans « ${list} » hors CI — suite sautée (capacité manquante du build local, pas un échec de production).`,
  };
};

function runFfmpegListing(command: string, args: readonly string[]): string | null {
  const result = spawnSync(command, [...args], { encoding: 'utf8', timeout: 15_000 });
  if (result.error || result.status !== 0 || typeof result.stdout !== 'string' || result.stdout.trim() === '') return null;
  return result.stdout;
}

const firstLine = (output: string | null): string | null => output?.split('\n')[0]?.trim() || null;

let cached: FfmpegCapabilities | null = null;

/** Sonde unique, une fois par processus : `-version`, `-filters`, `-encoders`, `ffprobe -version`. */
export function probeFfmpegCapabilities(): FfmpegCapabilities {
  if (cached) return cached;
  const ffmpegVersionOut = runFfmpegListing('ffmpeg', ['-hide_banner', '-version']);
  const filtersOut = runFfmpegListing('ffmpeg', ['-hide_banner', '-filters']);
  const encodersOut = runFfmpegListing('ffmpeg', ['-hide_banner', '-encoders']);
  cached = {
    ffmpegVersion: firstLine(ffmpegVersionOut),
    ffprobeVersion: firstLine(runFfmpegListing('ffprobe', ['-hide_banner', '-version'])),
    filters: filtersOut === null ? new Set() : parseFfmpegFilters(filtersOut),
    encoders: encodersOut === null ? new Set() : parseFfmpegEncoders(encodersOut),
  };
  return cached;
}

/**
 * À appeler À LA PLACE de `describe` par toute suite qui exige des capacités
 * ffmpeg réelles. Site UNIQUE de la décision : les suites ne portent plus
 * ni sonde, ni `describe.skip`, ni message.
 */
export const describeWithFfmpegCapabilities = (
  label: string,
  requirement: FfmpegCapabilityRequirement,
  body: () => void,
): void => {
  const verdict = ffmpegCapabilitiesVerdict({
    missing: missingFfmpegCapabilities(probeFfmpegCapabilities(), requirement),
    env: process.env,
  });

  if (verdict.kind === 'run') {
    describe(label, body);
    return;
  }

  if (verdict.kind === 'skip') {
    console.warn(`[${label}] ${verdict.reason}`);
    describe.skip(label, body);
    return;
  }

  describe(label, () => {
    it('exige un ffmpeg avec les capacités demandées, que la CI doit installer (#16718)', () => {
      expect(verdict.reason).toBe('');
    });
  });
};
