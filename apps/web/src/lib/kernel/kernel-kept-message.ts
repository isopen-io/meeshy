import type { KernelKeptMessageBody, KernelKeptPiece } from '@meeshy/shared/types/kernel-kept';

import { served, type Served } from '@/lib/api/prism';

import { decodeBase64 } from './bytes';
import { shownType, type KernelEntry } from './kernel-library';

/** Un message gardé que ce client sait lire ; `null` : trop récent, illisible, ou un lien. */
export const messageOf = ({ kept }: KernelEntry): KernelKeptMessageBody | null => (kept?.state === 'ok' && kept.kind === 'message' ? kept.body : null);

export type KeptGroup = {
  /** `null` : ce qui ne se lit pas. */
  readonly id: string | null;
  readonly title: string | null;
  readonly entries: readonly KernelEntry[];
};

/** Rangés par conversation d'origine, la plus récemment gardée d'abord ; ce qui ne se lit pas, à la fin (`KernelKeptGroup` d'iOS). */
export function groupKept(entries: readonly KernelEntry[]): readonly KeptGroup[] {
  const groups = new Map<string | null, KeptGroup>();
  for (const entry of entries) {
    const ref = messageOf(entry)?.ref;
    const id = ref?.conversationId ?? null;
    const group = groups.get(id);
    groups.set(id, { id, title: group?.title ?? ref?.conversationTitle ?? null, entries: [...(group?.entries ?? []), entry] });
  }
  return [...groups.values()].toSorted((a, b) => Number(a.id === null) - Number(b.id === null));
}

type Written = { readonly text: string; readonly language?: string | undefined; readonly translations?: readonly { readonly language: string; readonly text: string }[] | undefined };

/** Dans la langue que l'écran montre, sinon tel qu'il a été écrit. */
export const servedKept = ({ text, language, translations = [] }: Written, languages: readonly string[]): Served =>
  served({ preferredLanguages: languages, originalLanguage: language, original: text, translations: Object.fromEntries(translations.map((one) => [one.language, one.text])) });

export const textOf = ({ text }: KernelKeptMessageBody): Written | null => (text === undefined || text.content.trim() === '' ? null : { ...text, text: text.content });

/** La langue vers laquelle le message, ou une de ses pièces, se traduit ainsi ; `null` : tout reste tel quel. */
export function translatedInto(message: KernelKeptMessageBody, languages: readonly string[]): string | null {
  const written = [textOf(message), ...message.pieces.flatMap(({ transcript, caption }) => [transcript, caption])];
  const translated = written.flatMap((one) => (one == null ? [] : [servedKept(one, languages)])).find((one) => one.translated);
  return translated?.language ?? null;
}

/** Une piste traduite se joue par son vocal, jamais à côté. */
export const originalPieces = ({ pieces }: KernelKeptMessageBody): readonly KernelKeptPiece[] => pieces.filter(({ role }) => role !== 'translatedAudio');

/** Ce qui s'entend dit ce qui se lit : la piste traduite dans cette langue, sinon le vocal lui-même. */
export const trackOf = ({ pieces }: KernelKeptMessageBody, piece: KernelKeptPiece, said: Served | null): KernelKeptPiece =>
  (said?.translated === true ? pieces.find(({ role, of, language }) => role === 'translatedAudio' && of === pieces.indexOf(piece) && language === said.language) : undefined) ?? piece;

export const blobOfPiece = (content: Blob, { offset, size, mimeType }: KernelKeptPiece): Blob => content.slice(offset, offset + size, shownType(mimeType));

/** Le visage de l'auteur, tel que la copie le tient ; `null` : elle n'en a pas. */
export function portraitOf({ author }: KernelKeptMessageBody): Blob | null {
  const bytes = author.avatar === undefined ? null : decodeBase64(author.avatar);
  return bytes === null ? null : new Blob([bytes], { type: shownType('image/jpeg') });
}
