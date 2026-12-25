import type { KernelEntry } from './kernel-library';

const ACTIVE = /html|svg|xml|script/i;

/**
 * Un élément du Kernel, prêt à être joint : le nom, le type et la date de son manifeste. Un contenu ACTIF part comme un
 * fichier quelconque, pour que personne ne l'exécute en l'ouvrant.
 */
export const exportedFile = ({ manifest }: KernelEntry, content: Blob): File =>
  new File([content], manifest.name, { type: manifest.mimeType === '' || ACTIVE.test(manifest.mimeType) ? 'application/octet-stream' : manifest.mimeType, lastModified: manifest.addedAtMs });
