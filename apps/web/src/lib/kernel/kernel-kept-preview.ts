import { kernelCategoryOf } from './kernel-incoming';
import { composeKept, type KeptPieceDraft } from './kernel-kept-compose';
import { servedKept } from './kernel-kept-message';
import type { KernelKeptSource } from './kernel-kept-source';
import type { KernelCategory } from './kernel-wire';

export type KernelKeptShape = 'text' | 'photo' | 'video' | 'voice' | 'file' | 'several';

/** Ce que la feuille dit d'un message avant d'en avoir lu un seul fichier (`KernelKeptParcel` d'iOS). */
export type KernelKeptPreview = {
  readonly author: string;
  readonly sentAt: string;
  readonly messageType: string;
  /** Dans la langue que l'écran montre ; `null` : un message sans texte se dit par son genre. */
  readonly excerpt: string | null;
  readonly shape: KernelKeptShape;
  readonly pieces: number;
  /** Les dossiers où ses pièces iraient, gardées seules. */
  readonly categories: readonly KernelCategory[];
};

const EXCERPT = 200;

const shapeOf = (pieces: readonly KeptPieceDraft[]): KernelKeptShape => {
  const [first] = pieces;
  if (first === undefined) return 'text';
  if (pieces.length > 1) return 'several';
  const family = first.mimeType.split('/')[0];
  if (family === 'image') return 'photo';
  if (family === 'video') return 'video';
  return family === 'audio' ? 'voice' : 'file';
};

export function previewOf(source: KernelKeptSource): KernelKeptPreview {
  const { author, sentAt, messageType, text, pieces } = composeKept(source).body;
  return {
    author: author.displayName,
    sentAt,
    messageType,
    excerpt: text === undefined ? null : servedKept({ ...text, text: text.content }, source.languages).text.slice(0, EXCERPT),
    shape: shapeOf(pieces),
    pieces: pieces.length,
    categories: [...new Set(pieces.map(({ mimeType }) => kernelCategoryOf(mimeType)))],
  };
}
