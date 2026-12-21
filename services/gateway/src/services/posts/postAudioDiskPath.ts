import path from 'node:path';

/**
 * LE FICHIER D'UN AUDIO DE PUBLICATION OU DE COMMENTAIRE, SUR LE DISQUE (#24125).
 *
 * `PostMedia.fileUrl` porte la clé RELATIVE que TUS range
 * (`persistedRenditionFields` : `fileUrl = filePath = storedPath`), et le
 * traducteur ne lit qu'un chemin absolu (`loadAudioAsBinary`). Les messages
 * joignent déjà le volume (`MessageProcessor`) ; ce chemin-ci laissait la clé
 * telle quelle, si bien qu'aucun audio de commentaire n'atteignait Whisper.
 *
 * Formes lues : la clé nue, la route de service des fichiers
 * (`/api/v1/attachments/file/<clé>`), une URL absolue (son chemin), la forme
 * héritée `/uploads/<clé>`, et un chemin déjà absolu, gardé tel quel. Une clé
 * qui sortirait du volume rend `''` : rien ne se lit hors des dépôts.
 */
const FILE_ROUTE = '/api/v1/attachments/file/';
const LEGACY_UPLOADS = '/uploads/';

const pathnameOf = (fileUrl: string): string => (/^https?:\/\//i.test(fileUrl) ? new URL(fileUrl).pathname : fileUrl);

const underRoot = (key: string, uploadRoot: string): string => {
  const root = path.resolve(uploadRoot);
  const resolved = path.resolve(root, key);
  return resolved === root || resolved.startsWith(`${root}${path.sep}`) ? resolved : '';
};

export function postAudioDiskPath(fileUrl: string, uploadRoot: string): string {
  const trimmed = fileUrl.trim();
  if (trimmed === '') return '';
  const pathname = pathnameOf(trimmed);
  if (pathname.startsWith(FILE_ROUTE)) return underRoot(pathname.slice(FILE_ROUTE.length), uploadRoot);
  if (pathname.startsWith(LEGACY_UPLOADS)) return underRoot(pathname.slice(LEGACY_UPLOADS.length), uploadRoot);
  if (path.isAbsolute(pathname)) return pathname;
  return underRoot(pathname, uploadRoot);
}
