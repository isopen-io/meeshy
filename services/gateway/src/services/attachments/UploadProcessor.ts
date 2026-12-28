/**
 * Processeur d'upload des attachments
 * Gère la validation, le stockage physique et le chiffrement
 */

import { apiPath } from '@meeshy/shared/api/prefix';
import { promises as fs } from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { PrismaClient } from '@meeshy/shared/prisma/client';

const logger = enhancedLogger.child({ module: 'UploadProcessor' });
import {
  getAttachmentType,
  type AttachmentMetadata,
} from '@meeshy/shared/types/attachment';
import type { UploaderRole } from '@meeshy/shared/types/upload-limits';
import { uploadLimitPolicyFromEnv, uploadSizeRefusal, uploaderRole } from './upload-admission.js';
import type { EncryptionMode } from '@meeshy/shared/types/encryption';
import {
  AttachmentEncryptionService,
  getAttachmentEncryptionService,
} from '../AttachmentEncryptionService';
import { MetadataManager } from './MetadataManager';
import { produceMediaRenditions, produceEncryptedThumbnail, imageVariantsJson, renditionsJson } from './media-renditions.js';
import { UnconvertibleImageError, convertHeifBuffer, isServerConvertedImage } from './heif-conversion.js';
import { mediaJobQueueFromEnv, type MediaJobQueue } from './media-processing/queue.js';
import { deferrableKinds, scheduleDeferred } from './media-processing/dispatch.js';
import { isMediaMetadataStrippable, stripMediaMetadataBuffer } from './media-metadata-strip.js';
import { verifyDeclaredMimeType } from './ContentSignature.js';
import { NORMALIZED_AUDIO, normalizeAudioBuffer, normalizedAudioPath } from './audio-normalization.js';
import { audioOnlyContainerMimeType, mayBeAudioOnlyContainer } from './uploadMimeType.js';
import { UnsupportedMediaTypeError, PayloadTooLargeError } from '../../errors/custom-errors.js';
import { runFfmpeg } from './ffmpeg-run.js';
import { mediaDescriptionFields } from './mediaDescriptionInput.js';
import { declaredProvenanceFields } from './declaredProvenance.js';
import { lensAttributionFields } from '../packs/lensAttribution.js';
import { withDeposit, type Deposit } from './unrecordedDeposit.js';
import { triggerMessageAttachmentAltTranslation } from './MessageAttachmentAltTranslationService.js';

export interface FileToUpload {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  size: number;
}

/**
 * Verdict de `validateFile` (#6604). `code` distingue un refus de TAILLE
 * (413) d'un refus de TYPE (415) — les deux sont des erreurs de DEMANDE,
 * jamais de serveur, et un appelant HTTP en a besoin pour choisir le bon
 * statut plutôt que de laisser une exception nue dégénérer en 500 générique.
 */
/** Ce que `saveFile` a écrit : un audio peut changer de chemin, de type, et porter sa sonie mesurée (#11259). */
export type SavedFile = { size: number; relativePath: string; mimeType?: string; loudnessLufs?: number | null };

export type AttachmentValidationVerdict =
  | { valid: true; error?: undefined; code?: undefined }
  | { valid: false; error: string; code: 'FILE_TOO_LARGE' | 'UNSUPPORTED_MEDIA_TYPE' };

export interface UploadResult {
  id: string;
  messageId: string | null;
  fileName: string;
  originalName: string;
  mimeType: string;
  fileSize: number;
  fileUrl: string;
  thumbnailUrl?: string;
  width?: number;
  height?: number;
  duration?: number;
  bitrate?: number;
  sampleRate?: number;
  codec?: string;
  channels?: number;
  /** #11264 — `pending` quand des rendus sont confiés au worker de médias. */
  processingState?: string;
  loudnessLufs?: number;
  metadata?: any;
  fps?: number;
  videoCodec?: string;
  pageCount?: number;
  lineCount?: number;
  uploadedBy: string;
  isAnonymous: boolean;
  createdAt: Date;
  /** #21177 — origine retenue à l'upload ; absente = inconnue. */
  origin?: string;
  /** #21184 — nature d'un audio retenue à l'upload ; absente = repli client. */
  audioKind?: string;
  /** #21180 — l'appel que suit une messagerie, demandé à l'upload, jugé à la liaison. */
  voicemailCallId?: string;
}

/** Une pièce non gardée : son rang dans l'envoi, et ce qui l'a arrêtée. */
export type UploadFailure = { readonly index: number; readonly error: unknown };

export type UploadBatch = { readonly uploaded: readonly UploadResult[]; readonly failed: readonly UploadFailure[] };

export interface EncryptedUploadResult extends UploadResult {
  encryptionMetadata: {
    encryptionKey: string;
    iv: string;
    authTag: string;
    hmac: string;
    originalSize: number;
    originalHash: string;
    mode: EncryptionMode;
    thumbnailIv?: string;
    thumbnailAuthTag?: string;
  };
}

/**
 * La provenance que le client DÉCLARE : ce fichier sort-il de la caméra ou du
 * micro de l'application ?
 *
 * Rien dans un fichier ne permet de la déduire — le serveur ne peut donc que
 * croire le client, et il ne le croit que sur un booléen VRAI. `providedMetadata`
 * arrive d'un corps multipart par un canal non typé, où la chaîne `'false'` est
 * véridique : une lecture laxiste (`!!m?.capturedInApp`) déclarerait capture ce
 * qui n'en est pas une, et se tromperait donc dans le sens qui fait apparaître
 * une confirmation là où elle n'a pas lieu d'être.
 *
 * L'omission vaut « pas une capture » : c'est le cas de tous les clients qui ne
 * connaissent pas encore ce champ, et de tout fichier choisi dans une galerie.
 * @see packages/shared/utils/forward-to-publication.ts
 */
const declaredCaptureInApp = (providedMetadata?: any): boolean =>
  providedMetadata?.capturedInApp === true;

/**
 * Traduit un verdict `{valid:false}` en exception TYPÉE (#6604) — jamais un
 * `Error` nu, pour que tout appelant qui laisse l'exception s'échapper (au
 * lieu de l'avaler comme `uploadMultiple`) obtienne le bon statut HTTP via
 * `typedErrorResponse` (`errors/custom-errors.ts`) plutôt qu'un 500 générique.
 *
 * Prend `code`/`error` à PART (pas le verdict entier) : `strictNullChecks`
 * étant désactivé pour ce paquet (`tsconfig.json`), le compilateur ne
 * rétrécit pas `AttachmentValidationVerdict` sur `if (!validation.valid)`
 * assez pour prouver `code`/`error` définis à l'appel — passer les deux
 * champs contourne la preuve plutôt que de la contester.
 */
function throwUploadValidationError(code: 'FILE_TOO_LARGE' | 'UNSUPPORTED_MEDIA_TYPE', error: string): never {
  throw code === 'FILE_TOO_LARGE'
    ? new PayloadTooLargeError(error)
    : new UnsupportedMediaTypeError(error);
}

/**
 * Processeur d'upload des attachments
 */
export class UploadProcessor {
  private prisma: PrismaClient;
  private uploadBasePath: string;
  private publicUrl: string;
  private encryptionService: AttachmentEncryptionService;
  private metadataManager: MetadataManager;

  private readonly mediaQueue: MediaJobQueue | null;

  constructor(prisma: PrismaClient, options: { readonly mediaQueue?: MediaJobQueue | null } = {}) {
    this.prisma = prisma;
    this.mediaQueue = options.mediaQueue === undefined ? mediaJobQueueFromEnv() : options.mediaQueue;
    this.encryptionService = getAttachmentEncryptionService(prisma);
    // UPLOAD_PATH doit être défini dans Docker, fallback sécurisé vers /app/uploads
    this.uploadBasePath = process.env.UPLOAD_PATH || '/app/uploads';
    this.metadataManager = new MetadataManager(this.uploadBasePath);
    this.publicUrl = this.determinePublicUrl();
  }

  /**
   * Détermine l'URL publique selon l'environnement
   */
  private determinePublicUrl(): string {
    const isProduction = process.env.NODE_ENV === 'production';
    const isDevelopment = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'local';

    if (process.env.PUBLIC_URL) {
      return process.env.PUBLIC_URL;
    }

    if (isProduction) {
      const domain = process.env.DOMAIN || 'meeshy.me';
      const url = `https://gate.${domain}`;
      logger.warn('PUBLIC_URL non définie, utilisation du domaine par défaut', { url });
      return url;
    }

    if (isDevelopment) {
      if (process.env.BACKEND_URL) return process.env.BACKEND_URL;
      if (process.env.NEXT_PUBLIC_BACKEND_URL) return process.env.NEXT_PUBLIC_BACKEND_URL;

      const port = process.env.PORT || '3000';
      const url = `http://localhost:${port}`;
      logger.warn('BACKEND_URL non définie, utilisation de localhost', { url });
      return url;
    }

    const fallback = process.env.BACKEND_URL || process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:3000';
    logger.error('Impossible de déterminer PUBLIC_URL', { fallback });
    return fallback;
  }

  /**
   * Valide un fichier selon son type, sa taille, et — pour les familles dont
   * une signature fiable existe (image, audio, SVG, PDF) — la correspondance
   * entre le `mimeType` déclaré et le contenu réel (#5615). Site UNIQUE de
   * cette vérification pour `uploadFile`/`uploadEncryptedFile`, donc pour
   * TOUT upload REST qui passe par `AttachmentService.uploadMultiple` —
   * inscrit ou anonyme. Avant #5615, `ContentSignature.ts` ne sniffait que
   * l'exemption anonyme (`classifyAnonymousAttachment`) ; un compte inscrit
   * pouvait déclarer n'importe quel mimeType sans qu'aucun octet ne soit
   * jamais regardé.
   */
  validateFile(file: FileToUpload, role: UploaderRole = 'registered'): AttachmentValidationVerdict {
    // #11266 — la limite est celle du RÔLE de l'appelant (anonymes ÷10).
    const sizeRefusal = uploadSizeRefusal({
      policy: uploadLimitPolicyFromEnv(),
      type: getAttachmentType(file.mimeType, file.filename),
      role,
      size: file.size,
    });
    if (sizeRefusal) {
      return { valid: false, code: 'FILE_TOO_LARGE', error: sizeRefusal.message };
    }

    const signatureVerdict = verifyDeclaredMimeType(file.mimeType, file.buffer);
    if (signatureVerdict.verified === false) {
      // #6604 — un type déclaré qui ne correspond pas au contenu réel est un
      // refus de MÉDIA, pas une panne serveur : le `code` laisse l'appelant
      // choisir 415 plutôt que de laisser une exception nue dégénérer en 500
      // générique (§ `throw new Error` plus bas, avalé par `uploadMultiple`
      // mais nu pour tout appelant qui ne l'avale pas).
      return { valid: false, code: 'UNSUPPORTED_MEDIA_TYPE', error: signatureVerdict.reason };
    }

    return { valid: true };
  }

  /**
   * Génère un chemin de fichier structuré: YYYY/mm/userId/filename
   */
  generateFilePath(userId: string, originalFilename: string): string {
    const now = new Date();
    const year = now.getFullYear().toString();
    const month = (now.getMonth() + 1).toString().padStart(2, '0');

    const ext = path.extname(originalFilename);
    const nameWithoutExt = path.basename(originalFilename, ext);
    const cleanName = nameWithoutExt.replace(/[^a-zA-Z0-9]/g, '_').substring(0, 50);
    const uniqueName = `${cleanName}_${uuidv4()}${ext}`;

    return path.join(year, month, userId, uniqueName);
  }

  /**
   * Sauvegarde physiquement un fichier avec permissions sécurisées.
   * Un audio est normalisé en M4A : le fichier écrit peut alors changer
   * d'extension et de type — ce que rend `relativePath`/`mimeType`, et ce que
   * l'appelant persiste.
   */
  async saveFile(
    buffer: Buffer,
    relativePath: string,
    mimeType?: string
  ): Promise<SavedFile> {
    let finalBuffer = buffer;
    let finalPath = relativePath;
    let finalMimeType = mimeType;
    let loudnessLufs: number | null = null;
    if (mimeType && mimeType.startsWith('audio/')) {
      const normalized = await normalizeAudioBuffer(buffer, relativePath);
      if (normalized) {
        finalBuffer = normalized.buffer;
        finalPath = normalizedAudioPath(relativePath);
        finalMimeType = NORMALIZED_AUDIO.mimeType;
        loudnessLufs = normalized.loudnessLufs;
      }
    } else if (mimeType && isMediaMetadataStrippable(mimeType)) {
      // #3627, #11258 — GPS et métadonnées retirés AVANT persistance, photo et
      // vidéo : c'est ce fichier que `GET /attachments/:id` sert tel quel.
      // `mimeType` absent (octets déjà chiffrés) saute cette branche : le
      // chemin chiffré retire AVANT de chiffrer (`uploadEncryptedFile`).
      finalBuffer = await stripMediaMetadataBuffer({ buffer, mimeType, fileName: relativePath });
    }

    const fullPath = path.join(this.uploadBasePath, finalPath);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, finalBuffer);

    try {
      await fs.chmod(fullPath, 0o644);
    } catch (error) {
      logger.error('Impossible de modifier les permissions du fichier', error as Error);
    }

    return { size: finalBuffer.length, relativePath: finalPath, mimeType: finalMimeType, ...(loudnessLufs === null ? {} : { loudnessLufs }) };
  }

  /**
   * Écrit le fichier sous le type de ce qu'il EST (#9693) : un `.mp4` n'a
   * qu'un type système, `video/mp4`, qu'il porte une image ou non. Une fois
   * écrit, la sonde lit ses pistes ; sans piste vidéo, il est réécrit comme un
   * son (normalisé en M4A, comme tout audio). Une vraie vidéo n'est écrite
   * qu'une fois ; une sonde muette ne change rien.
   */
  private async saveAdmittedFile(
    file: FileToUpload,
    relativePath: string
  ): Promise<{ saved: SavedFile; declaredMimeType: string }> {
    const saved = await this.saveFile(file.buffer, relativePath, file.mimeType);
    if (!mayBeAudioOnlyContainer(file.mimeType)) return { saved, declaredMimeType: file.mimeType };
    const storedPath = path.join(this.uploadBasePath, saved.relativePath);
    const streams = await this.metadataManager.probeMediaStreams(storedPath).catch(() => null);
    const admitted = audioOnlyContainerMimeType(file.mimeType, streams);
    if (admitted === file.mimeType) return { saved, declaredMimeType: file.mimeType };
    await fs.unlink(storedPath).catch(() => {});
    return { saved: await this.saveFile(file.buffer, relativePath, admitted), declaredMimeType: admitted };
  }

  /**
   * Génère une URL publique pour un fichier
   */
  getAttachmentUrl(filePath: string): string {
    return `${this.publicUrl}${apiPath(`/attachments/file/${encodeURIComponent(filePath)}`)}`;
  }

  /**
   * CE QUI SE PERSISTE — la CLÉ DE STOCKAGE, jamais une adresse (#4324, #7022).
   *
   * Elle valait `apiPath('/attachments/file/<clé percent-encodée>')` : une
   * ROUTE, et donc une décision de déploiement (le préfixe, la version) gravée
   * dans la donnée. 539 `MessageAttachment` et 35 `PostMedia` la portent en
   * production, la dernière écrite le 2026-09-16 — ce producteur était VIVANT,
   * et normaliser la base avant de le tarir aurait payé une migration pour un
   * sursis : chaque téléversement suivant regravait la route.
   *
   * La clé est la forme que `tus-handler` écrit déjà (`const fileUrl = relPath`)
   * et que les quatre surfaces vivantes savent lire — `resolveAttachmentSrc`
   * (web-v2) en fait son cas NOMINAL, `MeeshyConfig.resolveMediaURL` (iOS) a sa
   * branche explicite, et la passerelle recompose partout où ça compte
   * (`publicMediaUrlFromEnv` pour le fil push, `relativePathFromUrl` pour les
   * octets). Rendre la clé ne leur AJOUTE aucune forme à supporter : elle en
   * RETIRE une.
   *
   * La fonction est l'identité sur `filePath`, et c'est le fait à retenir : la
   * colonne d'adresse (`fileUrl`) et la colonne de disque (`filePath`) portent
   * désormais la MÊME valeur. Ce site reste nommé parce qu'il porte la
   * DÉCISION — ce que la base reçoit se change ici, pas aux cinq appels.
   */
  getAttachmentPath(filePath: string): string {
    return filePath;
  }

  /**
   * Construit l'URL complète à partir d'un chemin relatif
   */
  buildFullUrl(relativePath: string): string {
    if (relativePath.startsWith('http://') || relativePath.startsWith('https://')) {
      return relativePath;
    }
    return `${this.publicUrl}${relativePath}`;
  }

  /**
   * Upload un fichier standard (non chiffré)
   */
  async uploadFile(
    file: FileToUpload,
    userId: string,
    isAnonymous: boolean = false,
    messageId?: string,
    providedMetadata?: any
  ): Promise<UploadResult> {
    return withDeposit((deposit) => this.depositFile(deposit, file, userId, isAnonymous, messageId, providedMetadata));
  }

  private async depositFile(
    deposit: Deposit,
    ...[file, userId, isAnonymous = false, messageId, providedMetadata]: Parameters<UploadProcessor['uploadFile']>
  ): Promise<UploadResult> {
    logger.debug('uploadFile called', {
      filename: file.filename,
      mimeType: file.mimeType,
      size: file.size,
    });

    const validation = this.validateFile(file, uploaderRole(isAnonymous));
    if (!validation.valid) {
      logger.error('Validation échouée', { error: validation.error, code: validation.code });
      throwUploadValidationError(validation.code, validation.error);
    }

    const target = this.generateFilePath(userId, file.filename);
    deposit.placed(path.join(this.uploadBasePath, target));
    const { saved, declaredMimeType } = await this.saveAdmittedFile(file, target);
    const filePath = saved.relativePath;
    const savedMimeType = saved.mimeType ?? declaredMimeType;

    const attachmentType = getAttachmentType(declaredMimeType, file.filename);
    let metadata = await this.metadataManager.extractMetadata(
      filePath,
      attachmentType,
      savedMimeType,
      providedMetadata,
      saved.size  // Passer la taille du fichier RÉELLEMENT écrit (EXIF/audio peuvent la changer)
    );

    // Les rendus (vignette, variantes WebP, transcodage vidéo, thumbhash) sont
    // décidés par la fabrique que le chemin résumable appelle aussi (#11260) :
    // un même fichier laisse la même trace par les deux portes. La
    // représentation stockée peut diverger de l'upload après transcodage ;
    // tout ce qui est persisté plus bas (URL, taille, type, dimensions) lit
    // `renditions`, pas l'upload brut.
    // #11264 — ce qui est différé au worker de médias (file allumée seulement).
    // Différé seulement quand un worker bat : sinon tout reste dans la requête.
    const deferred = await deferrableKinds(this.mediaQueue, {
      attachmentType,
      fileSize: saved.size,
      compatRenditionEnabled: process.env.VIDEO_COMPAT_RENDITION === 'true',
    });
    const renditions = await produceMediaRenditions(
      { uploadBasePath: this.uploadBasePath, metadataManager: this.metadataManager, runFfmpeg },
      {
        relPath: filePath,
        mimeType: savedMimeType,
        attachmentType,
        fileSize: saved.size,
        metadata,
        clientThumbHash: providedMetadata?.thumbHash ?? null,
      },
      { defer: deferred }
    ).catch(async (error: unknown) => {
      // #11263 — un HEIC/AVIF que le serveur ne sait pas convertir n'est
      // jamais servi tel quel aux lecteurs : l'upload est refusé.
      if (!(error instanceof UnconvertibleImageError)) throw error;
      await fs.unlink(path.join(this.uploadBasePath, filePath)).catch(() => {});
      return throwUploadValidationError('UNSUPPORTED_MEDIA_TYPE', error.message);
    });
    const storedFilePath = renditions.storedPath;
    const storedFileSize = renditions.storedSize;
    const storedMimeType = renditions.storedMimeType;
    const thumbnailPath = renditions.thumbnailPath;
    const imageVariants = renditions.imageVariants;
    const thumbHash = renditions.thumbHash;
    metadata = renditions.metadata;

    const fileUrl = this.getAttachmentPath(storedFilePath);
    const thumbnailUrl = thumbnailPath ? this.getAttachmentPath(thumbnailPath) : undefined;
    const finalMessageId = messageId || null;

    const metadataJson = metadata.audioEffectsTimeline
      ? { audioEffectsTimeline: metadata.audioEffectsTimeline } as any
      : undefined;

    const attachment = await deposit.record(this.prisma.messageAttachment, storedFilePath, async () => this.prisma.messageAttachment.create({
      data: {
        messageId: finalMessageId,
        fileName: path.basename(storedFilePath),
        originalName: file.filename,
        mimeType: storedMimeType,
        fileSize: storedFileSize,
        filePath: storedFilePath,
        fileUrl: fileUrl,
        thumbnailPath: thumbnailPath || undefined,
        thumbnailUrl: thumbnailUrl,
        thumbHash: thumbHash || undefined,
        imageVariants: imageVariants ? imageVariantsJson(imageVariants) : undefined,
        avifVariants: renditions.avifVariants ? imageVariantsJson(renditions.avifVariants) : undefined,
        renditions: renditions.renditions ? renditionsJson(renditions.renditions) : undefined,
        width: metadata.width,
        height: metadata.height,
        duration: metadata.duration,
        bitrate: metadata.bitrate,
        sampleRate: metadata.sampleRate,
        codec: metadata.codec,
        channels: metadata.channels,
        fps: metadata.fps,
        videoCodec: metadata.videoCodec,
        pageCount: metadata.pageCount,
        lineCount: metadata.lineCount,
        loudnessLufs: saved.loudnessLufs ?? undefined,
        metadata: metadataJson,
        uploadedBy: userId,
        isAnonymous: isAnonymous,
        // #21177, #21184 — origine et nature déclarées (invalide ⇒ ignorée, jamais refusée).
        ...declaredProvenanceFields({
          declaredOrigin: providedMetadata?.origin,
          legacyCapturedInApp: declaredCaptureInApp(providedMetadata),
          declaredAudioKind: providedMetadata?.audioKind,
          declaredVoicemailCallId: providedMetadata?.voicemailCallId,
          attachmentType,
        }),
        // #11327 — la lens qui a produit ce média, retenue si publiée ET installée par l'expéditeur.
        ...(await lensAttributionFields(this.prisma, isAnonymous ? null : userId, providedMetadata?.lensSlug)),
        ...mediaDescriptionFields(providedMetadata?.alt),
        ...(deferred.length > 0 ? { processingState: 'pending' } : {}),
      },
    }));
    // File muette : la pièce reste `pending`, le balayage du worker la reprend.
    await scheduleDeferred({ queue: this.mediaQueue, target: 'messageAttachment', recordId: attachment.id, kinds: deferred });
    if (attachment.alt) triggerMessageAttachmentAltTranslation(attachment.id);

    return {
      id: attachment.id,
      messageId: attachment.messageId,
      fileName: attachment.fileName,
      originalName: attachment.originalName,
      mimeType: attachment.mimeType,
      fileSize: attachment.fileSize,
      fileUrl: attachment.fileUrl,
      thumbnailUrl: attachment.thumbnailUrl || undefined,
      width: attachment.width || undefined,
      height: attachment.height || undefined,
      duration: attachment.duration || undefined,
      bitrate: attachment.bitrate || undefined,
      sampleRate: attachment.sampleRate || undefined,
      codec: attachment.codec || undefined,
      channels: attachment.channels || undefined,
      processingState: attachment.processingState ?? undefined,
      loudnessLufs: attachment.loudnessLufs ?? undefined,
      metadata: attachment.metadata || undefined,
      fps: attachment.fps || undefined,
      videoCodec: attachment.videoCodec || undefined,
      pageCount: attachment.pageCount || undefined,
      lineCount: attachment.lineCount || undefined,
      uploadedBy: attachment.uploadedBy,
      isAnonymous: attachment.isAnonymous,
      createdAt: attachment.createdAt,
      origin: attachment.origin ?? undefined,
      audioKind: attachment.audioKind ?? undefined,
      voicemailCallId: attachment.voicemailCallId ?? undefined,
    };
  }

  /**
   * Upload un fichier chiffré (E2EE)
   */
  async uploadEncryptedFile(
    file: FileToUpload,
    userId: string,
    encryptionMode: EncryptionMode,
    isAnonymous: boolean = false,
    messageId?: string,
    providedMetadata?: any
  ): Promise<EncryptedUploadResult> {
    return withDeposit((deposit) => this.depositEncryptedFile(deposit, file, userId, encryptionMode, isAnonymous, messageId, providedMetadata));
  }

  private async depositEncryptedFile(
    deposit: Deposit,
    ...[file, userId, encryptionMode, isAnonymous = false, messageId, providedMetadata]: Parameters<UploadProcessor['uploadEncryptedFile']>
  ): Promise<EncryptedUploadResult> {
    logger.debug('uploadEncryptedFile called', {
      filename: file.filename,
      encryptionMode,
    });

    const validation = this.validateFile(file, uploaderRole(isAnonymous));
    if (!validation.valid) {
      throwUploadValidationError(validation.code, validation.error);
    }

    const attachmentType = getAttachmentType(file.mimeType, file.filename);

    // Amplifier l'audio AVANT chiffrement pour améliorer la transcription/diarization
    let fileBuffer = file.buffer;
    let storedMimeType = file.mimeType;
    let loudnessLufs: number | null = null;
    if (attachmentType === 'audio') {
      const normalized = await normalizeAudioBuffer(file.buffer, file.filename);
      if (normalized) {
        fileBuffer = normalized.buffer;
        storedMimeType = NORMALIZED_AUDIO.mimeType;
        loudnessLufs = normalized.loudnessLufs;
      }
    } else {
      fileBuffer = await stripMediaMetadataBuffer({ buffer: file.buffer, mimeType: file.mimeType, fileName: file.filename });
    }
    // #11263 — un HEIC/AVIF est chiffré en JPEG : le destinataire qui déchiffre
    // ne reçoit jamais `image/heic`. Ce chemin ne garde aucun rendu en clair,
    // donc pas l'original non plus. Illisible ⇒ upload refusé.
    if (attachmentType === 'image' && isServerConvertedImage(file.mimeType)) {
      fileBuffer = await convertHeifBuffer(fileBuffer, file.mimeType).catch((error: unknown) =>
        throwUploadValidationError('UNSUPPORTED_MEDIA_TYPE', error instanceof Error ? error.message : 'image illisible'));
      storedMimeType = 'image/jpeg';
    }

    // Le serveur reçoit le CLAIR ici : ce chemin n'est pas du E2EE (#9224). Il
    // retire donc GPS et métadonnées AVANT de chiffrer (#11258), et ne fabrique
    // que la vignette en tampon, chiffrée avec le fichier — aucune variante ni
    // thumbhash en clair (voir `media-renditions.ts`).
    const thumbnailBuffer = await produceEncryptedThumbnail({
      metadataManager: this.metadataManager,
      attachmentType,
      buffer: fileBuffer,
      mimeType: storedMimeType,
    });

    const encryptionResult = await this.encryptionService.encryptAttachment({
      fileBuffer: fileBuffer,
      filename: file.filename,
      mimeType: storedMimeType,
      mode: encryptionMode,
      thumbnailBuffer,
    });

    const filePath = this.generateFilePath(userId, `${file.filename}.enc`);
    deposit.placed(path.join(this.uploadBasePath, filePath));
    await this.saveFile(encryptionResult.encryptedBuffer, filePath);

    let thumbnailPath: string | undefined;
    if (encryptionResult.encryptedThumbnail) {
      const thumbPath = filePath.replace('.enc', '_thumb.enc');
      await this.saveFile(encryptionResult.encryptedThumbnail.buffer, thumbPath);
      thumbnailPath = thumbPath;
    }

    let serverCopyPath: string | undefined;
    if (encryptionResult.serverCopy && attachmentType === 'audio') {
      serverCopyPath = this.generateFilePath(userId, `${file.filename}.server.enc`);
      deposit.placed(path.join(this.uploadBasePath, serverCopyPath));
      await this.saveFile(encryptionResult.serverCopy.encryptedBuffer, serverCopyPath);
    }

    const metadata: AttachmentMetadata = {};

    if (attachmentType === 'image') {
      const imageMeta = await this.metadataManager.extractImageMetadataFromBuffer(fileBuffer);
      metadata.width = imageMeta.width;
      metadata.height = imageMeta.height;
    }

    if (attachmentType === 'audio' && providedMetadata) {
      metadata.duration = Math.round(providedMetadata.duration || 0);
      metadata.bitrate = providedMetadata.bitrate || 0;
      metadata.sampleRate = providedMetadata.sampleRate || 0;
      metadata.codec = providedMetadata.codec || 'unknown';
      metadata.channels = providedMetadata.channels || 1;
      if (providedMetadata.audioEffectsTimeline) {
        metadata.audioEffectsTimeline = providedMetadata.audioEffectsTimeline;
      }
    }

    const fileUrl = this.getAttachmentPath(filePath);
    const thumbnailUrl = thumbnailPath ? this.getAttachmentPath(thumbnailPath) : undefined;

    const metadataJson = metadata.audioEffectsTimeline
      ? { audioEffectsTimeline: metadata.audioEffectsTimeline } as any
      : undefined;

    const attachment = await deposit.record(this.prisma.messageAttachment, filePath, async () => this.prisma.messageAttachment.create({
      data: {
        messageId: messageId || null,
        fileName: path.basename(filePath),
        originalName: file.filename,
        mimeType: storedMimeType,
        fileSize: encryptionResult.metadata.encryptedSize,
        filePath: filePath,
        fileUrl: fileUrl,
        thumbnailPath: thumbnailPath,
        thumbnailUrl: thumbnailUrl,
        width: metadata.width,
        height: metadata.height,
        duration: metadata.duration,
        bitrate: metadata.bitrate,
        sampleRate: metadata.sampleRate,
        codec: metadata.codec,
        channels: metadata.channels,
        loudnessLufs: loudnessLufs ?? undefined,
        metadata: metadataJson,
        uploadedBy: userId,
        isAnonymous: isAnonymous,
        // #21177, #21184 — origine et nature déclarées (invalide ⇒ ignorée, jamais refusée).
        ...declaredProvenanceFields({
          declaredOrigin: providedMetadata?.origin,
          legacyCapturedInApp: declaredCaptureInApp(providedMetadata),
          declaredAudioKind: providedMetadata?.audioKind,
          declaredVoicemailCallId: providedMetadata?.voicemailCallId,
          attachmentType,
        }),
        // #11327 — EN CLAIR à côté d'une pièce chiffrée : métadonnée assumée par le porteur (#11251).
        ...(await lensAttributionFields(this.prisma, isAnonymous ? null : userId, providedMetadata?.lensSlug)),
        isEncrypted: true,
        encryptionMode: encryptionMode,
        encryptionIv: encryptionResult.metadata.iv,
        encryptionAuthTag: encryptionResult.metadata.authTag,
        encryptionHmac: encryptionResult.metadata.hmac,
        originalFileHash: encryptionResult.metadata.originalHash,
        encryptedFileHash: encryptionResult.metadata.encryptedHash,
        originalFileSize: encryptionResult.metadata.originalSize,
        serverKeyId: encryptionResult.serverCopy?.keyId,
        thumbnailEncryptionIv: encryptionResult.encryptedThumbnail?.iv,
        thumbnailEncryptionAuthTag: encryptionResult.encryptedThumbnail?.authTag,
      },
    }));

    return {
      id: attachment.id,
      messageId: attachment.messageId,
      fileName: attachment.fileName,
      originalName: attachment.originalName,
      mimeType: attachment.mimeType,
      fileSize: attachment.fileSize,
      fileUrl: attachment.fileUrl,
      thumbnailUrl: attachment.thumbnailUrl || undefined,
      width: attachment.width || undefined,
      height: attachment.height || undefined,
      duration: attachment.duration || undefined,
      bitrate: attachment.bitrate || undefined,
      sampleRate: attachment.sampleRate || undefined,
      codec: attachment.codec || undefined,
      channels: attachment.channels || undefined,
      loudnessLufs: attachment.loudnessLufs ?? undefined,
      metadata: attachment.metadata || undefined,
      uploadedBy: attachment.uploadedBy,
      isAnonymous: attachment.isAnonymous,
      createdAt: attachment.createdAt,
      origin: attachment.origin ?? undefined,
      audioKind: attachment.audioKind ?? undefined,
      voicemailCallId: attachment.voicemailCallId ?? undefined,
      encryptionMetadata: {
        encryptionKey: encryptionResult.metadata.encryptionKey,
        iv: encryptionResult.metadata.iv,
        authTag: encryptionResult.metadata.authTag,
        hmac: encryptionResult.metadata.hmac,
        originalSize: encryptionResult.metadata.originalSize,
        originalHash: encryptionResult.metadata.originalHash,
        mode: encryptionResult.metadata.mode,
        thumbnailIv: encryptionResult.encryptedThumbnail?.iv,
        thumbnailAuthTag: encryptionResult.encryptedThumbnail?.authTag,
      },
    };
  }

  /**
   * Garde les pièces d'un envoi, l'une après l'autre. Une pièce qui échoue n'emporte pas les autres : elle est rendue
   * dans `failed`, avec son rang dans l'envoi.
   */
  async uploadMultiple(
    files: FileToUpload[],
    userId: string,
    isAnonymous: boolean = false,
    messageId?: string,
    metadataMap?: Map<number, any>
  ): Promise<UploadBatch> {
    const uploaded: UploadResult[] = [];
    const failed: UploadFailure[] = [];

    for (const [index, file] of files.entries()) {
      try {
        uploaded.push(await this.uploadFile(file, userId, isAnonymous, messageId, metadataMap?.get(index)));
        logger.info('Fichier uploadé', { filename: file.filename, sizeMB: (file.size / (1024 * 1024)).toFixed(1) });
      } catch (error) {
        logger.error('Erreur upload fichier', error as Error);
        failed.push({ index, error });
      }
    }

    logger.info('Résultat upload', { uploaded: uploaded.length, total: files.length });
    return { uploaded, failed };
  }

  /**
   * Crée un attachment depuis du texte
   */
  async createTextAttachment(
    content: string,
    userId: string,
    isAnonymous: boolean = false,
    messageId?: string
  ): Promise<UploadResult> {
    const filename = `text_${Date.now()}.txt`;
    const buffer = Buffer.from(content, 'utf-8');

    return this.uploadFile(
      {
        buffer,
        filename,
        mimeType: 'text/plain',
        size: buffer.length,
      },
      userId,
      isAnonymous,
      messageId
    );
  }
}
