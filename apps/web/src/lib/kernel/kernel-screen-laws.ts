import type { KernelLockInfo } from './kernel-laws';
import type { KernelLibraryState } from './kernel-library';
import { KERNEL_FOLDER_ORDER, type KernelCategory } from './kernel-wire';

export type KernelRemaining = { readonly kind: 'destroy'; readonly attempts: number } | { readonly kind: 'pause'; readonly attempts: number; readonly pauseMs: number };

/** Ce qui reste avant la prochaine conséquence ; rien tant qu'aucun code n'a échoué. */
export function remainingOf(info: KernelLockInfo): KernelRemaining | null {
  if (info.failures === 0) return null;
  const attempts = info.attemptsBeforeNextConsequence;
  return info.nextConsequenceIsDestroy ? { kind: 'destroy', attempts } : { kind: 'pause', attempts, pauseMs: info.nextPauseMs };
}

export type KernelTab = 'RECENTS' | KernelCategory;
export const KERNEL_TABS: readonly KernelTab[] = ['RECENTS', ...KERNEL_FOLDER_ORDER];

/** Images et vidéos se reconnaissent à l'œil ; documents et sons, à leur nom. */
export const isGrid = (tab: KernelTab): boolean => tab !== 'DOCUMENT' && tab !== 'AUDIO';

/** La part des dossiers dont la lecture est finie, aboutie ou non : la porte du coffre la suit. */
export const readPart = ({ entries, failed }: KernelLibraryState, folders: readonly KernelCategory[]): number =>
  folders.length === 0 ? 1 : folders.filter((category) => entries[category] !== undefined || failed[category] !== undefined).length / folders.length;

const two = (value: number): string => String(value).padStart(2, '0');

/** `0:12`, `1:02:03`. */
export function clockOf(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60];
  return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds % 60)}` : `${minutes}:${two(seconds % 60)}`;
}

/** Une pause se dit en heures ou en minutes, dans la langue de la personne. */
export function pauseLength(ms: number, language: string): string {
  const inHours = ms >= 3_600_000;
  const value = Math.max(1, Math.round(ms / (inHours ? 3_600_000 : 60_000)));
  return new Intl.NumberFormat(language, { style: 'unit', unit: inHours ? 'hour' : 'minute', unitDisplay: 'long' }).format(value);
}

/** Effacer se tape en toutes lettres, avec le mot de passe du compte. */
export const mayDestroy = (typed: string, word: string, password: string): boolean => typed === word && password !== '';
