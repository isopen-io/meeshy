import type { KernelLockInfo } from './kernel-laws';
import { KERNEL_SHELVES, keptShelfOf, type KernelShelf } from './kernel-kept';
import type { KernelEntry, KernelLibraryState } from './kernel-library';
import { KERNEL_FOLDER_ORDER, type KernelCategory, type KernelFolder } from './kernel-wire';

export type KernelRemaining = { readonly kind: 'destroy'; readonly attempts: number } | { readonly kind: 'pause'; readonly attempts: number; readonly pauseMs: number };

/** Ce qui reste avant la prochaine conséquence ; rien tant qu'aucun code n'a échoué. */
export function remainingOf(info: KernelLockInfo): KernelRemaining | null {
  if (info.failures === 0) return null;
  const attempts = info.attemptsBeforeNextConsequence;
  return info.nextConsequenceIsDestroy ? { kind: 'destroy', attempts } : { kind: 'pause', attempts, pauseMs: info.nextPauseMs };
}

export type KernelTab = 'RECENTS' | KernelShelf | KernelCategory;

export const isShelf = (tab: KernelTab): tab is KernelShelf => KERNEL_SHELVES.some((shelf) => shelf === tab);

/** Où un élément se range à l'écran : son dossier de médias, ou l'étage de ce qu'on a gardé. */
export const placeOfEntry = ({ category, kept }: KernelEntry): KernelCategory | KernelShelf => (category !== 'KEPT' ? category : kept === undefined ? 'CONVERSATIONS' : keptShelfOf(kept));

/** Ce qu'un étage tient, dans l'ordre du coffre. */
export const keptOn = ({ entries }: KernelLibraryState, shelf: KernelShelf): readonly KernelEntry[] => (entries.KEPT ?? []).filter((entry) => placeOfEntry(entry) === shelf);

/** Les puces, dans l'ordre d'iOS (`KernelHomeChip.scrolling`) : Récents, les trois étages si cette passerelle les garde, même vides (#26081), puis les quatre dossiers. */
export const kernelTabs = (keepsMessages: boolean): readonly KernelTab[] => ['RECENTS', ...(keepsMessages ? KERNEL_SHELVES : []), ...KERNEL_FOLDER_ORDER];

/** Images et vidéos se reconnaissent à l'œil ; le reste, à son nom. */
export const isGrid = (tab: KernelTab): boolean => tab === 'RECENTS' || tab === 'IMAGE' || tab === 'VIDEO';

/** La part des dossiers dont la lecture est finie, aboutie ou non : la porte du coffre la suit. */
export const readPart = ({ entries, failed }: KernelLibraryState, folders: readonly KernelFolder[]): number =>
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

/** L'attente avant de pouvoir recommencer. Arrondie vers le haut, comme sur l'iPhone : jamais annoncée trop courte. */
export function waitLength(ms: number, language: string): string {
  const unit = ms > 3_600_000 ? 3_600_000 : 60_000;
  return pauseLength(Math.ceil(ms / unit) * unit, language);
}

/** Effacer se tape en toutes lettres, avec le mot de passe du compte. */
export const mayDestroy = (typed: string, word: string, password: string): boolean => typed === word && password !== '';
