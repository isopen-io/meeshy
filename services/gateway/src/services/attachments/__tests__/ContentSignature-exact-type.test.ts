/**
 * #26356 — le type EXACT que disent les octets. `verifyDeclaredMimeType` juge une
 * FAMILLE : un GIF déclaré `image/png` y passe. Un fond de conversation refuse le GIF,
 * et doit donc savoir lequel des formats admis il tient.
 */
import { describe, it, expect } from '@jest/globals';
import { matchesImageSignature, matchesVideoSignature, mediaMimeTypeOf } from '../ContentSignature';

const ftyp = (brand: string): Buffer => Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x20]),
  Buffer.from(`ftyp${brand}`, 'latin1'),
  Buffer.from([0x00, 0x00, 0x02, 0x00]),
  Buffer.from(`${brand}iso2avc1mp41`, 'latin1'),
]);
const ebml = (docType: string): Buffer => Buffer.concat([
  Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82]),
  Buffer.from([0x80 | docType.length]),
  Buffer.from(docType, 'latin1'),
]);
const legacyMov = (atom: string): Buffer => Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x08]), Buffer.from(atom, 'latin1'), Buffer.from([0x00, 0x00, 0x10, 0x00]), Buffer.from('mdat', 'latin1')]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]), Buffer.from('IHDR', 'ascii')]);
const WEBP = Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'latin1');

const KNOWN: ReadonlyArray<[string, Buffer, string]> = [
  ['un JPEG', JPEG, 'image/jpeg'],
  ['un PNG', PNG, 'image/png'],
  ['un WebP', WEBP, 'image/webp'],
  ['un GIF 87a', Buffer.from('GIF87a....', 'latin1'), 'image/gif'],
  ['un GIF 89a', Buffer.from('GIF89a....', 'latin1'), 'image/gif'],
  ['une photo HEIC d’iPhone', ftyp('heic'), 'image/heic'],
  ['une photo HEIC dix bits', ftyp('heix'), 'image/heic'],
  ['une image HEIF générique', ftyp('mif1'), 'image/heif'],
  ['une image AVIF', ftyp('avif'), 'image/avif'],
  ['une séquence HEIC, qui s’anime', ftyp('hevc'), 'image/heic-sequence'],
  ['une séquence HEIF, qui s’anime', ftyp('msf1'), 'image/heif-sequence'],
  ['un MP4', ftyp('isom'), 'video/mp4'],
  ['un MP4 d’iTunes', ftyp('M4V '), 'video/mp4'],
  ['un MOV d’iPhone', ftyp('qt  '), 'video/quicktime'],
  ['un ancien QuickTime', legacyMov('wide'), 'video/quicktime'],
  ['un 3GP', ftyp('3gp4'), 'video/3gpp'],
  ['un audio M4A', ftyp('M4A '), 'audio/mp4'],
  ['un WebM', ebml('webm'), 'video/webm'],
  ['un Matroska', ebml('matroska'), 'video/x-matroska'],
  ['un Ogg', Buffer.from('OggS\x00\x02\x00\x00\x00\x00\x00\x00\x00\x00', 'binary'), 'video/ogg'],
];

const UNKNOWN: ReadonlyArray<[string, Buffer]> = [
  ['un PDF', Buffer.from('%PDF-1.7\n', 'binary')],
  ['un SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>', 'utf8')],
  ['du texte', Buffer.from('juste du texte', 'utf8')],
  ['un fichier vide', Buffer.alloc(0)],
];

describe('mediaMimeTypeOf — le format, pas seulement la famille (#26356)', () => {
  it.each(KNOWN)('%s se nomme par ses octets', (_label, bytes, mimeType) => {
    expect(mediaMimeTypeOf(bytes)).toBe(mimeType);
  });

  it.each(UNKNOWN)('%s n’est ni une image ni une vidéo', (_label, bytes) => {
    expect(mediaMimeTypeOf(bytes)).toBeNull();
  });

  it('les deux lois de famille lisent les mêmes signatures', () => {
    const images = KNOWN.filter(([, , type]) => type.startsWith('image/'));
    const containers = KNOWN.filter(([, , type]) => !type.startsWith('image/'));
    expect(images.every(([, bytes]) => matchesImageSignature(bytes))).toBe(true);
    expect(containers.some(([, bytes]) => matchesImageSignature(bytes))).toBe(false);
    expect(containers.every(([, bytes]) => matchesVideoSignature(bytes))).toBe(true);
    expect(UNKNOWN.some(([, bytes]) => matchesImageSignature(bytes) || matchesVideoSignature(bytes))).toBe(false);
  });
});
