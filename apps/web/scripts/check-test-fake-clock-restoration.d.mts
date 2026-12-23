/**
 * Les types du module voisin — voir `scripts/lib/institutional-routes.d.mts`
 * pour la raison d'être de ce motif.
 */
import type * as TypeScript from 'typescript';

export type FakeClockViolation = Readonly<{
  readonly line: number;
  readonly form: 'non-rendu' | 'hors-témoin';
  readonly where: 'test' | 'module' | 'beforeAll';
}>;

export declare const fakeClockViolations: (
  ts: typeof TypeScript,
  source: string,
  fileName?: string,
) => readonly FakeClockViolation[];

export declare const preloadRegistered: (bunfig: string) => boolean;

export declare const measure: (
  ts: typeof TypeScript,
  root?: string,
) => readonly (FakeClockViolation & Readonly<{ readonly file: string }>)[];

export declare const main: (ts: typeof TypeScript, root?: string) => 0 | 1;
