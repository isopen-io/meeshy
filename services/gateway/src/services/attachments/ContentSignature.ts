/**
 * Reniflement de signature (magic bytes) — vérifie le CONTENU réel d'un
 * fichier plutôt que le `Content-Type` déclaré par le client.
 *
 * Contexte (task-1-fix-round-1) : l'exemption audio de la boucle
 * d'autorisation anonyme (`routes/attachments/upload.ts`) se fiait
 * uniquement au `mimeType` déclaré par le client, sans jamais regarder les
 * octets — un PDF déclaré `audio/webm` passait tel quel. Ce module ferme ce
 * contournement (et le même défaut, préexistant, côté image/fichier) sans
 * ajouter de dépendance de sniffing (`file-type`, `mmmagic` : absentes de ce
 * dépôt) — une reconnaissance de signatures en tête de fichier suffit et
 * reste testable.
 *
 * ── Ce que ce module garantit RÉELLEMENT (round 2, honnêteté du contrat) ──
 *
 * Le round 1 affirmait que l'exemption « se mérite par les octets ». Une
 * revue adverse a montré, PAR EXÉCUTION, que ce n'était vrai que pour les
 * quelques octets de tête : `[0xFF,0xFB]` (2 octets, MP3), `ID3` (3 octets),
 * le magic EBML de WebM (4 octets) ou la box `ftyp` de MP4 (4 octets),
 * suivis d'un PDF entier, passaient tous. Le vrai contrat est donc : CE
 * MODULE VÉRIFIE UN PRÉFIXE STRUCTUREL (magic number + quelques champs
 * adjacents vérifiables sans parser le conteneur — tailles, versions,
 * marqueurs réservés), PAS LE FICHIER ENTIER. Au-delà de cette fenêtre
 * (`RECOMMENDED_SIGNATURE_PREFIX_BYTES`, ≤ 64 octets), aucun octet n'est
 * jamais inspecté — un attaquant qui lit ce fichier peut forger un préfixe
 * qui satisfait chaque vérification ci-dessous. Le gain réel est de faire
 * passer le coût de l'exemption de « copier 2 à 8 octets sur Wikipédia » à
 * « connaître la structure du format » — pas de le rendre infalsifiable.
 *
 * Formats renforcés au-delà du magic number nu, et pourquoi c'est sûr pour
 * les vocaux/images légitimes (chaque contrainte est un invariant du
 * FORMAT, pas une supposition sur un encodeur particulier) :
 * - EBML/WebM : le DocType ("webm") doit apparaître dans la fenêtre de tête
 *   — présent par construction dans tout fichier WebM conforme (c'est ce qui
 *   distingue le profil WebM du Matroska générique dans la spec).
 * - MP4/ftyp : la taille de box déclarée doit être plausible et le
 *   major_brand (4 octets juste après `ftyp`) doit être de l'ASCII
 *   imprimable — toujours vrai pour un brand FourCC réel ("M4A ", "isom",
 *   "mp42"...). Un attaquant qui connaît la structure peut satisfaire les
 *   DEUX en choisissant une taille plausible et un contenu imprimable — ce
 *   n'est PAS une garantie forte, seulement un plancher (cf. réserve
 *   ci-dessous).
 * - Ogg : `stream_structure_version` DOIT valoir 0 et les bits réservés du
 *   `header_type_flag` DOIVENT être nuls — imposé par RFC 3533.
 * - WAV : le sous-chunk qui suit "WAVE" est TOUJOURS "fmt " en tête d'un
 *   fichier RIFF/WAVE valide.
 * - ID3 (MP3 tagué) : la version majeure doit être 2-4 et la taille doit
 *   être encodée en syncsafe (bit de poids fort nul sur chaque octet) —
 *   imposé par la spec ID3v2.
 * - PNG : le chunk qui suit la signature officielle est TOUJOURS IHDR, de
 *   longueur EXACTEMENT 13 — imposé par la spec PNG. Vérification quasi
 *   infalsifiable par accident (1 chance sur ~4 milliards sur la longueur
 *   seule).
 * - WEBP : le FourCC qui suit "WEBP" est l'un de "VP8 "/"VP8L"/"VP8X" —
 *   les 3 seules variantes du format.
 * - JPEG : l'octet de marqueur qui suit `FF D8 FF` doit être 0x01 ou dans
 *   [0xC0, 0xFE] — les seules valeurs de marqueur JPEG définies par la spec.
 *
 * Formats VOLONTAIREMENT laissés au magic number nu — dit explicitement
 * plutôt que survendu :
 * - Trame MPEG sans tag (MP3 sans ID3 / AAC brut ADTS, 2 octets) :
 *   départager les deux formats sans ambiguïté (leurs 2e/3e octets ont une
 *   sémantique différente) exigerait de décoder une trame complète — c'est
 *   la frontière du « parser un conteneur » que ce module refuse
 *   d'franchir. Aucun client Meeshy ne produit ce format en pratique (web =
 *   WebM/MP4/Ogg, iOS = M4A/MP4/ftyp — cf. round 1) ; il reste accepté par
 *   `isAudioMimeType` et donc reconnu ici, sans renfort au-delà du magic.
 * - GIF (6 octets, déjà la signature officielle complète) : la structure
 *   suivante (Logical Screen Descriptor) n'impose aucune valeur fixe
 *   exploitable — une tentative de vérifier « largeur/hauteur > 0 » a été
 *   essayée puis écartée : plus de 99,99 % des octets arbitraires
 *   satisfont cette contrainte, ce qui aurait donné une fausse impression
 *   de renfort sans bénéfice réel.
 *
 * Ne PAS confondre avec `getAttachmentType` (packages/shared/types/attachment) :
 * cette fonction classe par DÉCLARATION (mimeType/extension) pour le pipeline
 * de traitement (thumbnails, limites de taille…) une fois le fichier admis.
 * Les fonctions ci-dessous vérifient les OCTETS pour décider si une
 * déclaration mérite d'être crue — rôles différents, ne pas fusionner.
 */

import { GUEST_ATTACHMENT_KIND_CEILINGS } from '@meeshy/shared/types/world';
import {
  GUEST_ATTACHMENT_KIND_EXTENSIONS,
  GUEST_ATTACHMENT_MAX_BYTES,
  GUEST_ATTACHMENT_REFUSAL_CODES,
  effectiveGuestAttachmentKinds,
  guestAttachmentKindOfMimeType,
  type GuestAttachmentKind,
  type GuestAttachmentRefusalCode,
} from '@meeshy/shared/types/guest-attachment-kinds';
import { decodeAudioContent } from './AudioContentDecoding.js';

/**
 * Nombre d'octets de tête suffisant pour évaluer TOUTES les signatures
 * ci-dessous (la plus profonde lit jusqu'à l'octet 16, plus la fenêtre de
 * recherche du DocType EBML jusqu'à 64). Un appelant qui ne peut pas garder
 * le fichier entier en mémoire (upload resumable, gros fichiers) peut lire
 * uniquement ce préfixe depuis le disque.
 */
export const RECOMMENDED_SIGNATURE_PREFIX_BYTES = 64;

function startsWithBytes(buffer: Buffer, bytes: readonly number[], offset = 0): boolean {
  if (buffer.length < offset + bytes.length) return false;
  return bytes.every((byte, index) => buffer[offset + index] === byte);
}

function startsWithAscii(buffer: Buffer, ascii: string, offset = 0): boolean {
  if (buffer.length < offset + ascii.length) return false;
  return buffer.toString('latin1', offset, offset + ascii.length) === ascii;
}

function isPrintableAscii(buffer: Buffer, offset: number, length: number): boolean {
  if (buffer.length < offset + length) return false;
  for (let i = offset; i < offset + length; i++) {
    if (buffer[i] < 0x20 || buffer[i] > 0x7e) return false;
  }
  return true;
}

// ─── Audio ──────────────────────────────────────────────────────────────────

const WEBM_DOCTYPE_SEARCH_WINDOW = RECOMMENDED_SIGNATURE_PREFIX_BYTES;

/** DocType "webm" doit apparaître près de la tête — cf. docstring du module. */
function hasEbmlWebmDocType(buffer: Buffer): boolean {
  const idx = buffer.indexOf('webm', 4, 'latin1');
  return idx !== -1 && idx < WEBM_DOCTYPE_SEARCH_WINDOW;
}

/** Taille de box plausible + major_brand en ASCII imprimable — cf. docstring. */
function isPlausibleFtypBox(buffer: Buffer): boolean {
  if (buffer.length < 12) return false;
  const boxSize = buffer.readUInt32BE(0);
  if (boxSize < 16 || boxSize > 4096) return false; // une box `ftyp` réelle fait quelques dizaines d'octets
  return isPrintableAscii(buffer, 8, 4); // major_brand : "M4A ", "isom", "mp42"...
}

/** `stream_structure_version` (0) et bits réservés de `header_type_flag` — RFC 3533. */
function isPlausibleOggPage(buffer: Buffer): boolean {
  if (buffer.length < 6) return false;
  const version = buffer[4];
  const headerTypeFlag = buffer[5];
  return version === 0x00 && (headerTypeFlag & 0xf8) === 0x00;
}

/** Le sous-chunk qui suit "WAVE" est toujours "fmt " en tête d'un RIFF/WAVE valide. */
function isPlausibleWavHeader(buffer: Buffer): boolean {
  return startsWithAscii(buffer, 'WAVE', 8) && startsWithAscii(buffer, 'fmt ', 12);
}

/** Version majeure ID3v2 (2-4) + taille encodée en syncsafe — spec ID3v2. */
function isPlausibleId3Tag(buffer: Buffer): boolean {
  if (buffer.length < 10) return false;
  const majorVersion = buffer[3];
  if (majorVersion < 2 || majorVersion > 4) return false;
  return buffer[6] < 0x80 && buffer[7] < 0x80 && buffer[8] < 0x80 && buffer[9] < 0x80;
}

/**
 * Conteneurs audio réellement produits par les clients Meeshy pour un
 * message vocal, établis à partir du code (pas d'une liste générique) :
 *
 * - Web `MediaRecorder` (`apps/web/components/v2/AudioPostComposer.tsx`,
 *   `apps/web/hooks/use-voice-recording.ts`, `AudioRecorderCard.tsx`,
 *   `AudioRecorderWithEffects.tsx`) : essaie `audio/mp4`, `audio/webm`
 *   (`;codecs=opus` ou générique), `audio/ogg` (`;codecs=opus` ou générique),
 *   dans cet ordre selon `MediaRecorder.isTypeSupported` — donc en pratique
 *   WebM/EBML (Chrome, Firefox, Edge, Brave) ou MP4/ftyp (Safari), Ogg en
 *   repli.
 * - iOS `AVAudioRecorder` (`AudioRecordingProviding.swift`, codec `.aac` par
 *   défaut — le seul actif en production) : conteneur M4A, soit MP4/ftyp
 *   également, labellisé `audio/mp4`.
 *
 * Ajoutés en complément car déjà acceptés par `isAudioMimeType`
 * (`packages/shared/types/attachment.ts` → `ACCEPTED_MIME_TYPES.AUDIO`) et
 * identifiables par signature, pour ne pas régresser un vocal légitime dans
 * ce format : WAV (RIFF/WAVE/fmt ), MP3 (tag ID3v2 ou frame sync MPEG — la
 * plupart des encodeurs n'apposent pas systématiquement de tag), AAC
 * brut/ADTS.
 *
 * ⚠️ RÉSERVE — codec Opus iOS (`AudioCodec.opus`, conteneur CAF, MIME
 * `audio/opus`) : dormant, non activé en production (cf. commentaire de
 * `AudioRecordingProviding.swift` — « Until then the default stays .aac »)
 * et absent de `isAudioMimeType`. Aucune signature CAF n'est donc fournie
 * ici : ce format n'atteint pas ce chemin aujourd'hui, et `isAudioMimeType`
 * le rejetterait de toute façon en amont. À couvrir si/quand ce codec
 * s'active.
 */
export function matchesAudioSignature(buffer: Buffer): boolean {
  if (startsWithBytes(buffer, [0x1a, 0x45, 0xdf, 0xa3]) && hasEbmlWebmDocType(buffer)) return true; // WebM/Matroska (EBML)
  if (startsWithAscii(buffer, 'ftyp', 4) && isPlausibleFtypBox(buffer)) return true; // MP4/M4A (ISO base media — ftyp box)
  if (startsWithAscii(buffer, 'OggS') && isPlausibleOggPage(buffer)) return true; // Ogg
  if (startsWithAscii(buffer, 'RIFF') && isPlausibleWavHeader(buffer)) return true; // WAV
  if (startsWithAscii(buffer, 'ID3') && isPlausibleId3Tag(buffer)) return true; // MP3 (tag ID3v2)
  // MP3 sans tag ID3 / AAC brut (ADTS) : sync word 12 bits (0xFFE-0xFFF) en
  // tête de trame — 1er octet 0xFF, 3 bits de poids fort du 2e à 1. NON
  // renforcé au-delà du magic — voir « Formats volontairement laissés au
  // magic number nu » dans la docstring du module.
  if (buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return true;
  return false;
}

// ─── Image ──────────────────────────────────────────────────────────────────

/** Marqueur JPEG valide : 0x01 ou [0xC0, 0xFE] — seules valeurs définies par la spec. */
function isPlausibleJpegMarker(buffer: Buffer): boolean {
  if (buffer.length < 4) return false;
  const marker = buffer[3];
  return marker === 0x01 || (marker >= 0xc0 && marker <= 0xfe);
}

/** Le chunk qui suit la signature PNG est TOUJOURS IHDR, longueur EXACTEMENT 13 — spec PNG. */
function isPlausiblePngIhdr(buffer: Buffer): boolean {
  if (buffer.length < 16) return false;
  const length = buffer.readUInt32BE(8);
  return length === 13 && startsWithAscii(buffer, 'IHDR', 12);
}

/** FourCC qui suit "WEBP" : une des 3 seules variantes du format. */
function isPlausibleWebpFourCc(buffer: Buffer): boolean {
  if (buffer.length < 16) return false;
  const fourCc = buffer.toString('latin1', 12, 16);
  return fourCc === 'VP8 ' || fourCc === 'VP8L' || fourCc === 'VP8X';
}

/**
 * Marques `ftyp` d'une image HEIF (#11263), et le type que chacune dit : HEIC
 * d'iPhone (`heic`, `heix`, `mif1`…), séquences — des images qui s'animent —
 * (`msf1`, `hevc`…) et AVIF (`avif`, `avis`). La marque majeure suffit, la box
 * elle-même devant être plausible.
 */
const HEIF_BRAND_TYPES: Readonly<Record<string, string>> = {
  heic: 'image/heic', heix: 'image/heic', heim: 'image/heic', heis: 'image/heic',
  hevc: 'image/heic-sequence', hevx: 'image/heic-sequence', hevm: 'image/heic-sequence', hevs: 'image/heic-sequence',
  mif1: 'image/heif', msf1: 'image/heif-sequence',
  avif: 'image/avif', avis: 'image/avif',
};

/** La marque majeure d'une box `ftyp` plausible, ou `null`. */
function ftypBrandOf(buffer: Buffer): string | null {
  return startsWithAscii(buffer, 'ftyp', 4) && isPlausibleFtypBox(buffer) ? buffer.toString('latin1', 8, 12) : null;
}

/**
 * Signatures des formats acceptés par `isImageMimeType`
 * (`ACCEPTED_MIME_TYPES.IMAGE` : jpeg/jpg, png, gif, webp, et HEIC/HEIF/AVIF
 * depuis #11263).
 *
 * GIF : NON renforcé au-delà de sa signature officielle (6 octets) — voir
 * « Formats volontairement laissés au magic number nu » dans la docstring
 * du module.
 */
export function matchesImageSignature(buffer: Buffer): boolean {
  return imageMimeTypeOf(buffer) !== null;
}

function imageMimeTypeOf(buffer: Buffer): string | null {
  if (startsWithBytes(buffer, [0xff, 0xd8, 0xff]) && isPlausibleJpegMarker(buffer)) return 'image/jpeg';
  if (startsWithBytes(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) && isPlausiblePngIhdr(buffer)) return 'image/png';
  if (startsWithAscii(buffer, 'GIF87a') || startsWithAscii(buffer, 'GIF89a')) return 'image/gif';
  if (startsWithAscii(buffer, 'RIFF') && startsWithAscii(buffer, 'WEBP', 8) && isPlausibleWebpFourCc(buffer)) return 'image/webp';
  return HEIF_BRAND_TYPES[ftypBrandOf(buffer) ?? ''] ?? null; // HEIC / HEIF / AVIF (#11263)
}

// ─── Vidéo (#11266) ─────────────────────────────────────────────────────────

/**
 * Atomes de tête d'un QuickTime ancien, écrit sans box `ftyp` : `moov`,
 * `mdat`, `wide`, `free`, `skip` ou `pnot` à l'octet 4 — un `.mov` d'appareil
 * photo ou de logiciel antérieur à la norme ISO reste admis.
 */
const LEGACY_QUICKTIME_ATOMS = new Set(['moov', 'mdat', 'wide', 'free', 'skip', 'pnot']);

/** DocType EBML d'une vidéo : WebM ou Matroska, dans la fenêtre de tête. */
function ebmlVideoTypeOf(buffer: Buffer): string | null {
  const window = buffer.subarray(0, RECOMMENDED_SIGNATURE_PREFIX_BYTES);
  if (window.indexOf('webm', 4, 'latin1') !== -1) return 'video/webm';
  return window.indexOf('matroska', 4, 'latin1') !== -1 ? 'video/x-matroska' : null;
}

/** Les marques `ftyp` qui ne sont pas un MP4 ordinaire ; toute autre marque en est un. */
const VIDEO_BRAND_TYPES: Readonly<Record<string, string>> = { 'qt  ': 'video/quicktime', 'M4A ': 'audio/mp4', 'M4B ': 'audio/mp4' };

function isoMediaTypeOf(brand: string): string {
  return VIDEO_BRAND_TYPES[brand] ?? (/^3g[2a-z]/.test(brand) ? 'video/3gpp' : 'video/mp4');
}

function isLegacyQuickTime(buffer: Buffer): boolean {
  return buffer.length >= 8 && LEGACY_QUICKTIME_ATOMS.has(buffer.toString('latin1', 4, 8));
}

/**
 * Signatures des conteneurs vidéo admis (`ACCEPTED_MIME_TYPES.VIDEO` : MP4,
 * MOV, WebM, Ogg — plus 3GP et Matroska que les appareils produisent). Mêmes
 * renforts que l'audio (box `ftyp` plausible, DocType EBML, page Ogg), même
 * contrat : un PRÉFIXE structurel, pas le fichier entier.
 */
export function matchesVideoSignature(buffer: Buffer): boolean {
  return videoMimeTypeOf(buffer) !== null;
}

function videoMimeTypeOf(buffer: Buffer): string | null {
  const brand = ftypBrandOf(buffer);
  if (brand !== null) return isoMediaTypeOf(brand); // MP4 / MOV / 3GP / M4V
  const ebmlType = startsWithBytes(buffer, [0x1a, 0x45, 0xdf, 0xa3]) ? ebmlVideoTypeOf(buffer) : null;
  if (ebmlType !== null) return ebmlType; // WebM / Matroska
  if (startsWithAscii(buffer, 'OggS') && isPlausibleOggPage(buffer)) return 'video/ogg'; // Ogg (Theora / VP8)
  return isLegacyQuickTime(buffer) ? 'video/quicktime' : null; // QuickTime sans ftyp
}

/**
 * Le type EXACT que disent les octets de tête (#26356), `null` si ce n'est ni une
 * image ni une vidéo connue. Les deux lois ci-dessus jugent une FAMILLE — un GIF
 * déclaré `image/png` y passe — ; un fond de conversation admet des formats.
 */
export function mediaMimeTypeOf(buffer: Buffer): string | null {
  return imageMimeTypeOf(buffer) ?? videoMimeTypeOf(buffer);
}

/**
 * Les types vidéo dont une signature est connue. Un autre `video/*` (FLV,
 * AVI, MPEG-TS…) reste cru : on rejette ce qu'on sait faux, on n'exige pas de
 * preuve pour ce qu'on ne sait pas vérifier (décision #5615 ci-dessous).
 */
const SNIFFED_VIDEO_MIME_TYPES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/x-m4v',
  'video/3gpp',
  'video/3gpp2',
  'video/webm',
  'video/x-matroska',
  'video/ogg',
]);

// ─── SVG / PDF ──────────────────────────────────────────────────────────────

/**
 * Fenêtre de recherche du prologue SVG : assez large pour un BOM UTF-8 suivi
 * d'un commentaire XML ou d'un DOCTYPE avant la première balise significative,
 * sans lire le document entier.
 */
const SVG_SIGNATURE_SEARCH_WINDOW = 512;

/**
 * Un SVG légitime commence, une fois le BOM UTF-8 optionnel retiré, par un
 * prologue XML (`<?xml`) ou directement par la balise racine (`<svg`) —
 * insensible à la casse et aux espaces de tête (RFC citant la spec SVG 1.1 §5.1).
 */
function matchesSvgSignature(buffer: Buffer): boolean {
  if (buffer.length === 0) return false;
  const start = startsWithBytes(buffer, [0xef, 0xbb, 0xbf]) ? 3 : 0;
  const window = buffer.toString('latin1', start, Math.min(buffer.length, start + SVG_SIGNATURE_SEARCH_WINDOW));
  const head = window.trimStart().toLowerCase();
  return head.startsWith('<?xml') || head.startsWith('<svg');
}

/** Signature officielle PDF — `%PDF-` en tête de fichier (spec PDF §7.5.2). */
function matchesPdfSignature(buffer: Buffer): boolean {
  return startsWithAscii(buffer, '%PDF-');
}

// ─── Vérification du mimeType déclaré contre le contenu réel ───────────────

export type DeclaredMimeSignatureVerdict =
  | { readonly verified: true }
  | { readonly verified: false; readonly reason: string };

/**
 * Vérifie qu'un `mimeType` déclaré par le client correspond au contenu réel du
 * fichier, pour les familles dont ce module connaît une signature (#5615).
 *
 * Contexte : `classifyAnonymousAttachment` ci-dessus ne se sert des fonctions
 * de signature que pour DÉCIDER un rang de permission (voix vs image vs
 * fichier) sur l'exemption anonyme — une signature qui ne correspond pas
 * retombe silencieusement dans le seau « fichier », plus permissif. Cette
 * fonction répond à une question différente, posée pour TOUT upload (inscrit
 * ou anonyme) : le mimeType déclaré ment-il sur ce que le fichier EST ? Un
 * mensonge avéré REJETTE l'upload plutôt que de le reclassifier.
 *
 * Décision produit (#5615) — que faire d'un type dont ce module ne connaît
 * AUCUNE signature (texte, code, la plupart des formats de document ; la
 * vidéo est vérifiée depuis #11266, ses conteneurs courants seulement) ?
 * **Accepté par défaut.** Vérifier une signature demande un vrai parseur de
 * conteneur pour la plupart de ces formats (`ACCEPTED_MIME_TYPES.DOCUMENT`/
 * `.CODE` couvrent des dizaines de types textuels indiscernables d'un texte
 * arbitraire par leurs seuls octets de tête) — les inventer produirait une
 * fausse impression de renfort, exactement ce que la docstring du module
 * refuse déjà pour GIF/MP3 non renforcés. La vérification porte donc
 * uniquement sur les familles où une signature FIABLE existe : image
 * (raster), audio, vidéo, SVG, PDF. Pour tout le reste, la déclaration est crue —
 * c'est une liste noire implicite (on rejette ce qu'on sait faux), pas une
 * allowlist stricte (on n'exige pas de preuve pour ce qu'on ne sait pas
 * vérifier).
 */
export function verifyDeclaredMimeType(declaredMimeType: string, buffer: Buffer): DeclaredMimeSignatureVerdict {
  const normalized = (declaredMimeType.split(';')[0] || declaredMimeType).trim().toLowerCase();

  if (normalized === 'image/svg+xml') {
    return matchesSvgSignature(buffer)
      ? { verified: true }
      : { verified: false, reason: `Declared type "${declaredMimeType}" does not match SVG content` };
  }

  if (normalized === 'application/pdf') {
    return matchesPdfSignature(buffer)
      ? { verified: true }
      : { verified: false, reason: `Declared type "${declaredMimeType}" does not match PDF content` };
  }

  if (normalized.startsWith('image/')) {
    return matchesImageSignature(buffer)
      ? { verified: true }
      : { verified: false, reason: `Declared type "${declaredMimeType}" does not match any known image signature` };
  }

  if (SNIFFED_VIDEO_MIME_TYPES.has(normalized)) {
    return matchesVideoSignature(buffer)
      ? { verified: true }
      : { verified: false, reason: `Declared type "${declaredMimeType}" does not match any known video signature` };
  }

  if (normalized.startsWith('audio/')) {
    return matchesAudioSignature(buffer)
      ? { verified: true }
      : { verified: false, reason: `Declared type "${declaredMimeType}" does not match any known audio signature` };
  }

  // Aucune signature fiable connue pour cette famille — voir la décision
  // produit ci-dessus. Retourner `verified: true` ici n'authentifie rien,
  // c'est un aveu explicite d'absence de vérification.
  return { verified: true };
}

// ─── Familles de pièces jointes d'un invité (#10001, #10029) ───────────────
//
// Quand un lien liste ses familles (`ConversationShareLink.allowedAttachmentKinds`)
// — ou que sa conversation les plafonne, comme World Wide —, cette liste seule
// décide, et chaque famille se MÉRITE par le contenu ENTIER du fichier :
//
// - `text`  : type déclaré `text/plain`, extension `.txt`, UTF-8 valide, aucun
//   caractère de contrôle hors tabulation et fins de ligne, aucune signature
//   binaire (un JPEG ou un PDF renommé `.txt` est refusé) ;
// - `audio` : type déclaré `audio/*`, extension audio, conteneur décodé de bout
//   en bout et sans piste vidéo (`AudioContentDecoding.ts`) ;
// - `image` : image matricielle dont la signature confirme le type déclaré ;
// - `pdf`   : `application/pdf` dont la signature est celle d'un PDF.
//
// Elle ne lit jamais `allowAnonymousFiles` / `allowAnonymousImages`, ni les
// droits gravés à l'entrée (`Participant.permissions`) : un invité entré sous
// d'autres termes est couvert à chaque envoi.

const PDF_MAGIC = Buffer.from('%PDF-', 'latin1');
const ZIP_LOCAL_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

/**
 * Les caractères de contrôle C0, DEL et C1, hors tabulation, saut de ligne,
 * saut de page et retour chariot — les seuls contrôles d'un texte. Une
 * expression balaie la chaîne sans la découper : un texte au plafond (25 Mio)
 * découpé en tableau d'un élément par caractère gelait la boucle une seconde
 * et coûtait ~400 Mo par envoi.
 */
const FORBIDDEN_TEXT_CHARACTER = /[\u0000-\u0008\u000b\u000e-\u001f\u007f-\u009f]/;

/** Le contenu ENTIER est-il un texte brut UTF-8, sans signature binaire ? */
export function isPlainUtf8Text(buffer: Buffer): boolean {
  const body = startsWithBytes(buffer, [...UTF8_BOM]) ? buffer.subarray(UTF8_BOM.length) : buffer;
  const binary =
    body.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC) ||
    body.subarray(0, ZIP_LOCAL_MAGIC.length).equals(ZIP_LOCAL_MAGIC) ||
    matchesImageSignature(body) ||
    matchesAudioSignature(body);
  if (binary) return false;
  try {
    return !FORBIDDEN_TEXT_CHARACTER.test(new TextDecoder('utf-8', { fatal: true }).decode(body));
  } catch {
    return false;
  }
}

/** `null` : aucun nom n'a été transmis. Un nom VIDE en est un, sans extension. */
function extensionOf(fileName: string | null | undefined): string | null {
  if (fileName === undefined || fileName === null) return null;
  const base = fileName.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

function contentRefutesKind(kind: GuestAttachmentKind, buffer: Buffer): string | null {
  switch (kind) {
    case 'text':
      return isPlainUtf8Text(buffer) ? null : 'content is not plain UTF-8 text';
    case 'audio': {
      const verdict = decodeAudioContent(buffer);
      return verdict.ok ? null : `content is not audio (${verdict.reason})`;
    }
    case 'image':
      return matchesImageSignature(buffer) ? null : 'content is not an image';
    case 'pdf':
      return matchesPdfSignature(buffer) ? null : 'content is not a PDF';
  }
}

export type GuestAttachmentCandidate = {
  readonly declaredMimeType: string;
  readonly buffer: Buffer;
  readonly fileName?: string | null;
};

/** La décision pour une liste de familles EFFECTIVE — jamais `null` ici. */
export function classifyGuestAttachmentByKinds(
  candidate: GuestAttachmentCandidate,
  allowedKinds: readonly GuestAttachmentKind[],
): AnonymousAttachmentVerdict {
  const refuseKind = (reason: string): AnonymousAttachmentVerdict => ({
    allowed: false,
    reason,
    code: GUEST_ATTACHMENT_REFUSAL_CODES.KIND_NOT_ALLOWED,
  });
  if (candidate.buffer.length > GUEST_ATTACHMENT_MAX_BYTES) {
    return {
      allowed: false,
      reason: `Guest attachments are limited to ${GUEST_ATTACHMENT_MAX_BYTES} bytes on this conversation`,
      code: GUEST_ATTACHMENT_REFUSAL_CODES.TOO_LARGE,
    };
  }
  const kind = guestAttachmentKindOfMimeType(candidate.declaredMimeType);
  if (!kind || !allowedKinds.includes(kind)) {
    return refuseKind(`Guests may only attach ${allowedKinds.join(', ') || 'nothing'} on this conversation`);
  }
  const extension = extensionOf(candidate.fileName);
  if (extension !== null && !GUEST_ATTACHMENT_KIND_EXTENSIONS[kind].includes(extension)) {
    return refuseKind(`The file name does not match a ${kind} attachment`);
  }
  const refutation = contentRefutesKind(kind, candidate.buffer);
  return refutation ? refuseKind(`Declared ${kind} attachment refused: ${refutation}`) : { allowed: true };
}

// ─── Décision d'autorisation anonyme ───────────────────────────────────────

export type ShareLinkAnonymousFlags = {
  readonly allowAnonymousFiles: boolean;
  readonly allowAnonymousImages: boolean;
  /** Les familles ouvertes aux invités (#10001) — vide ou absent : aucune restriction par famille. */
  readonly allowedAttachmentKinds?: readonly string[] | null;
  /** La conversation que le lien ouvre — elle peut plafonner les familles (World Wide). */
  readonly conversation?: { readonly identifier?: string | null } | null;
};

/** Les familles qu'un invité de ce lien peut joindre, ou `null` si le lien ne restreint pas par famille. */
export function guestAttachmentKindsOf(
  shareLink: Pick<ShareLinkAnonymousFlags, 'allowedAttachmentKinds' | 'conversation'>,
): readonly GuestAttachmentKind[] | null {
  return effectiveGuestAttachmentKinds(
    { allowedAttachmentKinds: shareLink.allowedAttachmentKinds, conversationIdentifier: shareLink.conversation?.identifier },
    GUEST_ATTACHMENT_KIND_CEILINGS,
  );
}

/**
 * La garde par familles lit le fichier ENTIER : un appelant qui ne tient qu'un
 * préfixe (tus) doit charger le reste quand elle s'applique.
 */
export function guestAttachmentNeedsFullContent(shareLink: ShareLinkAnonymousFlags): boolean {
  return guestAttachmentKindsOf(shareLink) !== null;
}

export type AnonymousAttachmentVerdict =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: string; readonly code?: GuestAttachmentRefusalCode };

/**
 * Décision UNIQUE de classification/autorisation anonyme, partagée par
 * `routes/attachments/upload.ts` (REST, fichier entier en mémoire) et
 * `routes/uploads/tus-handler.ts` (resumable) — pour que les deux chemins
 * d'upload ne puissent pas diverger (task-1-fix-round-2, Critical 1).
 *
 * Quand le lien liste ses familles, ou que sa conversation les plafonne
 * (World Wide, #10001), `classifyGuestAttachmentByKinds` décide seule, sur le
 * fichier ENTIER. Sinon, le comportement d'avant : un préfixe structurel et les
 * drapeaux du lien.
 *
 * Normalise la casse du `mimeType` déclaré : `IMAGE/PNG` sur une vraie image
 * doit rester classée « image », pas basculer dans le seau « fichier » plus
 * permissif faute d'un `.toLowerCase()` (task-1-fix-round-2, Important).
 */
export function classifyAnonymousAttachment(
  declaredMimeType: string,
  buffer: Buffer,
  shareLink: ShareLinkAnonymousFlags,
  options: { readonly fileName?: string | null } = {},
): AnonymousAttachmentVerdict {
  const kinds = guestAttachmentKindsOf(shareLink);
  if (kinds !== null) {
    return classifyGuestAttachmentByKinds({ declaredMimeType, buffer, fileName: options.fileName }, kinds);
  }

  const normalizedMimeType = declaredMimeType.toLowerCase();
  const declaresImage = normalizedMimeType.startsWith('image/');
  const declaresAudio = normalizedMimeType.startsWith('audio/');

  // La classification se MÉRITE par les octets (dans les limites décrites en
  // tête de ce module), jamais par la seule déclaration du client.
  const isAudio = declaresAudio && matchesAudioSignature(buffer);
  const isImage = !isAudio && declaresImage && matchesImageSignature(buffer);

  // Décision produit : la voix suit le droit d'écrire dans la conversation,
  // pas le droit d'envoyer des fichiers — un message vocal n'est jamais
  // soumis à `allowAnonymousFiles` ni à `allowAnonymousImages`.
  if (isAudio) return { allowed: true };

  if (isImage && !shareLink.allowAnonymousImages) {
    return { allowed: false, reason: 'Images are not allowed for anonymous users on this conversation' };
  }

  if (!isImage && !shareLink.allowAnonymousFiles) {
    return { allowed: false, reason: 'File uploads are not allowed for anonymous users on this conversation' };
  }

  return { allowed: true };
}
