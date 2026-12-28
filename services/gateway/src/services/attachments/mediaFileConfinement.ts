import { promises as fs } from 'fs';
import path from 'path';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { resolveInsideUploadRoot } from './derivedAttachmentFiles';

const logger = enhancedLogger.child({ module: 'mediaFileConfinement' });

const KEY_LENGTH_MAX = 1024;
const ENCODED: Readonly<Record<string, string>> = { '%25': '%', '%2e': '.', '%2f': '/', '%5c': '\\', '%00': '\0' };

/** Forme de comparaison d'une clé ; le nom lu sur le disque reste celui de la clé. */
function unfolded(key: string): string {
  const next = key.replace(/%(?:25|2e|2f|5c|00)/gi, (code) => ENCODED[code.toLowerCase()] ?? code);
  return next === key ? key.replace(/\\/g, '/') : unfolded(next);
}

/** Un point est ordinaire dans un nom de média, jamais en tête d'un segment. */
function isMediaKeyShape(key: string): boolean {
  if (key.length === 0 || key.length > KEY_LENGTH_MAX) return false;
  const plain = unfolded(key);
  if (plain.includes('\0') || path.win32.isAbsolute(plain)) return false;
  return plain.split('/').every((segment) => !segment.startsWith('.'));
}

/** Un fichier absent n'a pas de chemin réel : il reste à sa place annoncée. */
async function staysInsideOnDisk(uploadRoot: string, filePath: string): Promise<boolean> {
  try {
    const [realRoot, realFile] = await Promise.all([fs.realpath(uploadRoot), fs.realpath(filePath)]);
    return resolveInsideUploadRoot(realRoot, realFile) !== null;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT';
  }
}

/** Le chemin absolu d'un média dans son dossier, ou `null` avec une ligne au journal qui ne porte pas la clé. */
export async function confinedMediaPath(uploadRoot: string, key: string): Promise<string | null> {
  const filePath = isMediaKeyShape(key) ? resolveInsideUploadRoot(uploadRoot, key) : null;
  if (filePath !== null && (await staysInsideOnDisk(uploadRoot, filePath))) return filePath;
  logger.warn('media key refused: it does not name a file of the media folder');
  return null;
}
