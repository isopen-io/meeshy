/**
 * #24125 — LE FICHIER D'UN AUDIO DE PUBLICATION OU DE COMMENTAIRE SE TROUVE
 * SOUS LE VOLUME DES DÉPÔTS. TUS range `PostMedia.fileUrl` sous une clé
 * RELATIVE (`2026/12/<user>/x.m4a`, `persistedRenditionFields`) : laissée
 * telle quelle, `loadAudioAsBinary` ne trouvait rien, l'envoi ZMQ levait, et
 * AUCUN audio de commentaire n'atteignait jamais le traducteur.
 */
import { describe, it, expect } from '@jest/globals';

import { postAudioDiskPath } from '../postAudioDiskPath';

const ROOT = '/app/uploads';

describe('postAudioDiskPath (#24125)', () => {
  it('joint une clé RELATIVE de TUS au volume des dépôts', () => {
    expect(postAudioDiskPath('2026/12/u1/x_abc.m4a', ROOT)).toBe('/app/uploads/2026/12/u1/x_abc.m4a');
  });

  it('lit la clé derrière la route de service des fichiers', () => {
    expect(postAudioDiskPath('/api/v1/attachments/file/2026/12/u1/x.m4a', ROOT)).toBe('/app/uploads/2026/12/u1/x.m4a');
  });

  it("lit le chemin d'une URL absolue", () => {
    expect(postAudioDiskPath('https://gate.meeshy.me/api/v1/attachments/file/2026/12/u1/x.m4a', ROOT)).toBe('/app/uploads/2026/12/u1/x.m4a');
  });

  it('garde la forme héritée /uploads/… sous le volume', () => {
    expect(postAudioDiskPath('/uploads/audio/local.m4a', ROOT)).toBe('/app/uploads/audio/local.m4a');
  });

  it('garde un chemin absolu tel quel', () => {
    expect(postAudioDiskPath('/absolute/path/file.m4a', ROOT)).toBe('/absolute/path/file.m4a');
  });

  it("refuse une clé qui sort du volume (rien n'est lu hors des dépôts)", () => {
    expect(postAudioDiskPath('../../etc/passwd', ROOT)).toBe('');
    expect(postAudioDiskPath('/api/v1/attachments/file/../../etc/passwd', ROOT)).toBe('');
  });

  it('rend une chaîne vide pour une URL vide', () => {
    expect(postAudioDiskPath('', ROOT)).toBe('');
  });
});
