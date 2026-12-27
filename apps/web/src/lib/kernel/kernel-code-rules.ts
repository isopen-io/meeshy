import type { KernelCodeKind } from './kernel-wire';

/** Un code à chiffres en a six, partout : le pavé part tout seul au sixième. */
export const PIN_LENGTH = 6;
const ALPHANUMERIC_LENGTH = 8;

const SEQUENCES = ['0123456789012345', '9876543210987654', 'azertyuiop', 'qwertyuiop', 'qwertzuiop', 'abcdefghijklmnopqrstuvwxyz', 'poiuytreza', 'poiuytrewq'] as const;

const isOneCharacter = (code: string): boolean => code !== '' && [...code].every((character) => character === code[0]);
const isRun = (code: string): boolean => SEQUENCES.some((run) => run.includes(code) || (code.length >= PIN_LENGTH && run.includes(code.slice(0, PIN_LENGTH))));

const isDay = (year: number, month: number, day: number): boolean => {
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 1900 && year <= new Date().getUTCFullYear() && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

/** JJMMAA, MMJJAA et AAMMJJ, en siècle 19 ou 20, ou les mêmes à huit chiffres : la première chose qu'un proche essaie. */
export function looksLikeADate(code: string): boolean {
  if (!/^(\d{6}|\d{8})$/.test(code)) return false;
  const width = code.length - 4;
  const at = (from: number, length: number): number => Number(code.slice(from, from + length));
  const years = (value: number): readonly number[] => (width === 4 ? [value] : [1900 + value, 2000 + value]);
  return (
    years(at(4, width)).some((year) => isDay(year, at(2, 2), at(0, 2)) || isDay(year, at(0, 2), at(2, 2))) ||
    years(at(0, width)).some((year) => isDay(year, at(width, 2), at(width + 2, 2)))
  );
}

export type KernelCodeRejection = 'too-short' | 'repeated' | 'sequence' | 'date';

/** Ce qui se devine trop vite. `null` : le code convient. */
export function codeRejection(code: string): KernelCodeRejection | null {
  if ([...code].length < PIN_LENGTH) return 'too-short';
  if (isOneCharacter(code)) return 'repeated';
  if (SEQUENCES.slice(0, 2).some((run) => run.includes(code))) return 'sequence';
  return looksLikeADate(code) ? 'date' : null;
}

export type KernelCodeRule = 'length' | 'mix' | 'sequence' | 'personal';
export type KernelCodeCheck = { readonly rule: KernelCodeRule; readonly met: boolean };

/** Les règles du code principal, cochées pendant la frappe ; `names` vient du profil et ne sort pas de l'appareil. */
export function codeChecklist(code: string, kind: KernelCodeKind, names: readonly string[]): readonly KernelCodeCheck[] {
  const lower = code.toLowerCase();
  const isEmpty = code === '';
  const known = names.flatMap((name) => name.toLowerCase().split(/\s+/)).filter((name) => name.length >= 3);
  const checks: readonly KernelCodeCheck[] = [
    { rule: 'length', met: kind === 'digits' ? /^\d{6}$/.test(code) : [...code].length >= ALPHANUMERIC_LENGTH },
    { rule: 'mix', met: /\p{L}/u.test(code) && /\d/.test(code) },
    { rule: 'sequence', met: !isEmpty && !isOneCharacter(lower) && !isRun(lower) },
    { rule: 'personal', met: !isEmpty && !looksLikeADate(code) && !known.some((name) => lower.includes(name)) },
  ];
  return kind === 'digits' ? checks.filter(({ rule }) => rule !== 'mix') : checks;
}

export const codePasses = (code: string, kind: KernelCodeKind, names: readonly string[]): boolean => codeChecklist(code, kind, names).every(({ met }) => met);

/** 0 à 4 : six chiffres ne dépassent jamais « moyen ». */
export function codeStrength(code: string, kind: KernelCodeKind, names: readonly string[]): number {
  if (code === '') return 0;
  const passes = codePasses(code, kind, names);
  if (kind === 'digits') return passes ? 2 : 1;
  if (!passes) return [...code].length >= ALPHANUMERIC_LENGTH ? 2 : 1;
  return [...code].length >= 12 ? 4 : 3;
}
