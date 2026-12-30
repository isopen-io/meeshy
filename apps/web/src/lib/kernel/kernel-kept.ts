import { isKernelCategory, type KernelCategory, type KernelFolder, type KernelKeptReading, type KernelSeparateFolder } from '@meeshy/shared/types/kernel-kept';

/** Ce qu'un lien gardé désigne (#26059) : jamais une copie. `type` : celui de la publication, écrit tel quel. */
export type KernelLinkTarget = { readonly kind: 'post'; readonly id: string; readonly type: string } | { readonly kind: 'community'; readonly id: string };

/** Un genre que la passerelle tait est un post ; sans identifiant, il n'y a pas d'adresse à garder. */
export const postLinkOf = ({ id, type }: { readonly id: string; readonly type: string }): KernelLinkTarget | null =>
  id === '' ? null : { kind: 'post', id, type: type === '' ? 'POST' : type.toUpperCase() };

/** Le dossier des éléments gardés est UN pour la passerelle ; à l'écran, il se range en trois. */
export type KernelShelf = 'CONVERSATIONS' | 'PUBLICATIONS' | 'COMMUNITIES';
export const KERNEL_SHELVES: readonly KernelShelf[] = ['CONVERSATIONS', 'PUBLICATIONS', 'COMMUNITIES'];

const SEPARATES: Readonly<Record<KernelShelf, KernelSeparateFolder>> = { CONVERSATIONS: 'KEPT_MESSAGE', PUBLICATIONS: 'KEPT_POST', COMMUNITIES: 'KEPT_COMMUNITY' };

export function linkOf(reading: KernelKeptReading): KernelLinkTarget | null {
  if (reading.state !== 'ok') return null;
  if (reading.kind === 'post') return { kind: 'post', id: reading.body.ref.postId, type: reading.body.ref.type };
  return reading.kind === 'community' ? { kind: 'community', id: reading.body.ref.communityId } : null;
}

const shelfOfTarget = ({ kind }: KernelLinkTarget): KernelShelf => (kind === 'post' ? 'PUBLICATIONS' : 'COMMUNITIES');

/** Un message, et tout ce qui ne se lit pas ici, se range avec les conversations. */
export const keptShelfOf = (reading: KernelKeptReading): KernelShelf => {
  const link = linkOf(reading);
  return link === null ? 'CONVERSATIONS' : shelfOfTarget(link);
};

/** Le dossier que cet étage prend quand il a son propre code (#26896). */
export const separateOf = (shelf: KernelShelf): KernelSeparateFolder => SEPARATES[shelf];
export const shelfOfSeparate = (folder: KernelSeparateFolder): KernelShelf => KERNEL_SHELVES.find((shelf) => SEPARATES[shelf] === folder) ?? 'CONVERSATIONS';

/** Cet élément va-t-il dans ce dossier à part ? Illisible, ou écrit par une version plus récente, il reste au dossier commun. */
export const isOfFolder = (folder: KernelSeparateFolder, reading: KernelKeptReading): boolean => reading.state === 'ok' && separateOf(keptShelfOf(reading)) === folder;

/** Où ce qu'on garde se range à l'écran : son dossier de médias, ou l'étage de ce que son lien désigne. */
export const placeOf = ({ category, link }: { readonly category: KernelFolder; readonly link?: KernelLinkTarget }): KernelCategory | KernelShelf =>
  isKernelCategory(category) ? category : link === undefined ? 'CONVERSATIONS' : shelfOfTarget(link);

export const isSameLink = (a: KernelLinkTarget, b: KernelLinkTarget | null): boolean => b !== null && a.kind === b.kind && a.id === b.id;
