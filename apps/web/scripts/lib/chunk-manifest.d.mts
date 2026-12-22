/**
 * Les types du module voisin — même motif que `csp.d.mts` : node lit le
 * `.mjs` (les gardes), bun le témoigne, seul `tsc` lit ces déclarations.
 */
export type ChunkManifest = {
  readonly files: Readonly<Record<string, string>>;
  readonly designationOf: (file: string) => string;
  readonly filesDesignatedBy: (pattern: RegExp) => string[];
  readonly designateUrl: (url: string) => string;
};
export function chunkManifestPath(dist: string): string;
export function readChunkManifest(dist: string): ChunkManifest;
export function manifestOf(files: Readonly<Record<string, string>>): ChunkManifest;
