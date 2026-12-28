import type { KernelText } from '@/lib/i18n-kernel';

import { kernelCategoryOf } from './kernel-incoming';
import type { KernelManifest } from './kernel-manifest';

/**
 * La loi de nom du Kernel (#26578), celle d'iOS (`KernelIncomingName`, `KernelManifest.shownName`) : un nom qu'une app a
 * fabriqué ne se montre pas et ne se scelle plus. Cas communs : `packages/shared/fixtures/kernel-names.vectors.json`.
 */
type Named = Pick<KernelManifest, 'name' | 'mimeType' | 'addedAtMs'>;

const WORDS = { IMAGE: 'kernel.add.name.photo', VIDEO: 'kernel.add.name.video', AUDIO: 'kernel.add.name.audio', DOCUMENT: 'kernel.add.name.document' } as const;

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
/** Les portes d'import d'iOS (`ImportedCopyName`) : le nom choisi suit. */
const COPY = new RegExp(`^(?:(?:file|composer_file|composer_sound|comment|paste|drop)_${UUID}_)+(?=.)`, 'is');
const ENDS_WITH_UUID = new RegExp(`${UUID}$`, 'i');
const IDENTIFIER = new RegExp(`^(?:${UUID}|[0-9a-f]{24,})$`, 'i');

/** L'extension que la plateforme préfère : ce que l'iPhone écrit pour le même type. */
const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/avif': 'avif',
  'image/tiff': 'tiff',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/webm': 'webm',
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'text/plain': 'txt',
  'text/csv': 'csv',
};

const split = (name: string): { readonly stem: string; readonly extension: string } => {
  const [, stem = name, extension = ''] = /^(.+)\.([^.\s/]+)$/s.exec(name) ?? [];
  return { stem, extension };
};
const joined = (stem: string, extension: string): string => (extension === '' ? stem : `${stem}.${extension}`);

/** Le nom qu'une personne a choisi ; `null` : une app l'a fabriqué. Un document garde le mot qui précède son identifiant. */
export function chosenKernelName(name: string, mimeType: string): string | null {
  const chosen = name.replace(COPY, '');
  const { stem } = split(chosen);
  if (stem === '' || IDENTIFIER.test(stem)) return null;
  return kernelCategoryOf(mimeType) === 'DOCUMENT' || !ENDS_WITH_UUID.test(stem) ? chosen : null;
}

const stampOf = (atMs: number, timeZone: string | undefined): string => {
  const format = new Intl.DateTimeFormat('en-u-ca-gregory-nu-latn', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZone });
  const part = Object.fromEntries(format.formatToParts(atMs).map(({ type, value }) => [type, value]));
  return `${part.year}-${part.month}-${part.day} ${part.hour}.${part.minute}.${part.second}`;
};

/** Le nom montré, et celui sous lequel une copie part : celui de la personne, sinon le genre et l'instant. */
export function shownKernelName({ name, mimeType, addedAtMs }: Named, text: Pick<KernelText, 'say'>, timeZone?: string): string {
  const chosen = chosenKernelName(name, mimeType);
  if (chosen !== null) return chosen;
  const essence = (mimeType.split(';')[0] ?? '').trim().toLowerCase();
  return joined(`${text.say(WORDS[kernelCategoryOf(mimeType)])} ${stampOf(addedAtMs, timeZone)}`, split(name).extension || (EXTENSIONS[essence] ?? ''));
}

/** Le même nom, numéroté avant son extension s'il est déjà pris (#26139). Une extension porte une lettre : les secondes d'un nom horodaté n'en sont pas une. */
export function freeKernelName(name: string, taken: readonly string[]): string {
  const parts = split(name);
  const { stem, extension } = /\p{L}/u.test(parts.extension) ? parts : { stem: name, extension: '' };
  const numbered = (rank: number): string => (rank === 1 ? name : joined(`${stem} (${rank})`, extension));
  const rank = [name, ...taken].findIndex((_, at) => !taken.includes(numbered(at + 1)));
  return numbered(rank + 1);
}
