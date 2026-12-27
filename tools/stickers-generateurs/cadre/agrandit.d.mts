export const FLOOR: number;
export const TARGET: number;
export function growthOf(box: readonly [number, number, number, number], target?: number): { readonly k: number; readonly dx: number; readonly dy: number };
export function sideOf(box: readonly [number, number, number, number]): number;
export function smallFilms(): readonly { readonly id: string; readonly box: readonly [number, number, number, number] }[];
