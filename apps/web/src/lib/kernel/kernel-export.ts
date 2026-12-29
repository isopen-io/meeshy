import type { KernelText } from '@/lib/i18n-kernel';

import type { KernelEntry } from './kernel-library';
import { shownKernelName } from './kernel-names';

/** Ce qu'un navigateur exécute en l'ouvrant : HTML, XML et scripts, par leur type EXACT. Un document de bureau (`openxmlformats`) n'en est pas. */
const ACTIVE: ReadonlySet<string> = new Set([
  'text/html',
  'text/xml',
  'application/xml',
  'text/xsl',
  'text/javascript',
  'application/javascript',
  'application/x-javascript',
  'text/x-javascript',
  'text/ecmascript',
  'application/ecmascript',
  'application/x-ecmascript',
  'text/x-ecmascript',
  'text/jscript',
  'text/livescript',
]);

const isActive = (mimeType: string): boolean => {
  const essence = (mimeType.split(';')[0] ?? '').trim().toLowerCase();
  return essence === '' || essence.endsWith('+xml') || ACTIVE.has(essence);
};

/**
 * Un élément du Kernel, prêt à être joint : le nom montré, le type et la date de son manifeste. Un contenu ACTIF part comme un
 * fichier quelconque, pour que personne ne l'exécute en l'ouvrant.
 */
export const exportedFile = ({ manifest }: KernelEntry, content: Blob, text: KernelText): File =>
  new File([content], shownKernelName(manifest, text), { type: isActive(manifest.mimeType) ? 'application/octet-stream' : manifest.mimeType, lastModified: manifest.addedAtMs });
