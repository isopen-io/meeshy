import type { KernelKeptReading, KernelSeparateFolder } from '@meeshy/shared/types/kernel-kept';

import { KERNEL_SHELVES, keptShelfOf, type KernelShelf } from './kernel-kept';

const SEPARATES: Readonly<Record<KernelShelf, KernelSeparateFolder>> = { CONVERSATIONS: 'KEPT_MESSAGE', PUBLICATIONS: 'KEPT_POST', COMMUNITIES: 'KEPT_COMMUNITY' };

/** Le dossier que cet étage prend quand il a son propre code (#26896). */
export const separateOf = (shelf: KernelShelf): KernelSeparateFolder => SEPARATES[shelf];
export const shelfOfSeparate = (folder: KernelSeparateFolder): KernelShelf => KERNEL_SHELVES.find((shelf) => SEPARATES[shelf] === folder) ?? 'CONVERSATIONS';

/** Cet élément va-t-il dans ce dossier à part ? Illisible, ou écrit par une version plus récente, il reste au dossier commun. */
export const isOfFolder = (folder: KernelSeparateFolder, reading: KernelKeptReading): boolean => reading.state === 'ok' && separateOf(keptShelfOf(reading)) === folder;
