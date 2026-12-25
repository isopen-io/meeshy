/**
 * L'ENTRÉE D'UNE COMMANDE ffmpeg OU ffprobe qui lit un fichier reçu.
 *
 * Un fichier reçu se lit SEUL, depuis le disque, et dans un conteneur que Meeshy
 * connaît. Les deux outils reconnaissent bien plus de formats que cela, et les essaient
 * tous sur un contenu dont rien ne garantit le type : ce que la signature de tête admet
 * (`ContentSignature.ts`) n'est qu'un préfixe.
 *
 * Ces options sont des options d'ENTRÉE : elles précèdent `-i`. Aucune commande du dépôt
 * n'écrit `-i` elle-même (`src/__tests__/security/media-input-single-door-guard.test.ts`).
 *
 * Ajouter un conteneur à la liste demande une seule chose : qu'il porte lui-même ses
 * images et ses sons.
 */
export const READABLE_CONTAINERS: readonly string[] = [
  'mov', 'mp4', 'm4a', '3gp', '3g2', 'mj2',
  'matroska', 'webm',
  'ogg', 'mp3', 'aac', 'wav', 'aiff', 'caf', 'flac', 'amr',
  'avi', 'flv', 'asf', 'mpeg', 'mpegts',
];

/** À poser avant l'entrée d'une commande composée par `fluent-ffmpeg`. */
export const MEDIA_INPUT_OPTIONS: readonly string[] = ['-protocol_whitelist', 'file', '-format_whitelist', READABLE_CONTAINERS.join(',')];

/** Les arguments qui ouvrent `filePath`, pour ffmpeg comme pour ffprobe. */
export const mediaInput = (filePath: string): readonly string[] => [...MEDIA_INPUT_OPTIONS, '-i', filePath];
