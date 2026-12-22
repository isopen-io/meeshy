/**
 * Les types du module voisin — même motif que `chunk-manifest.d.mts` : node lit le `.mjs`, bun le témoigne, seul
 * `tsc` lit ces déclarations.
 */
export type BuildTarget = 'web' | 'capacitor';
export function buildTarget(env: Readonly<Record<string, string | undefined>>): BuildTarget;
export function budgetCap(
  entry: { readonly value?: unknown; readonly capacitor?: { readonly value?: unknown } } | undefined,
  target: BuildTarget,
): number | undefined;
export function budgetCapPath(
  path: string,
  entry: { readonly value?: unknown; readonly capacitor?: { readonly value?: unknown } } | undefined,
  target: BuildTarget,
): string;
