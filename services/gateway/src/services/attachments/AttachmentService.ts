/**
 * Service orchestrateur de gestion des attachements
 * Délègue à UploadProcessor et MetadataManager
 */

import { forgetAtTranslator } from '../translatorForget';
import { forgetSealing, processAtRestFileAccess, type AtRestFileRecord } from './atRest/atRestFiles';
import { differsOrUnset } from '../../utils/prisma-unset';
import { PrismaClient, Prisma } from '@meeshy/shared/prisma/client';
import { promises as fs } from 'fs';
import path from 'path';
import type {
  Attachment,
  AttachmentType
} from '@meeshy/shared/types/attachment';
import type { EncryptionMode } from '@meeshy/shared/types/encryption';
import type { UploaderRole } from '@meeshy/shared/types/upload-limits';
import {
  AttachmentEncryptionService,
  getAttachmentEncryptionService,
} from '../AttachmentEncryptionService';
import {
  UploadProcessor,
  type FileToUpload,
  type UploadBatch,
  type UploadResult,
  type EncryptedUploadResult,
  type AttachmentValidationVerdict,
} from './UploadProcessor';
import { attachmentServiceRowSelect } from './attachmentIncludes';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { unsetOrNull } from '../../utils/prisma-unset';
import { carrierMessageStillServesWhere } from './carrierMessageLifecycle';
import { newestPieces } from './newestPieces';
import { conventionalDerivedPaths, derivedFileCandidates, resolveInsideUploadRoot } from './derivedAttachmentFiles';
import { eraseMirroredCopy } from '../storage/objects/mirroredErasure';
import { AttachmentBytesSurvivedError, eraseBytesOnlyThisRowCites } from './eraseBytesBeforeRow';

/**
 * `requireBytesGone` (#11269) : les octets que cette ligne est seule à citer
 * partent AVANT elle, et elle ne part que s'ils ont vraiment disparu — sinon
 * `AttachmentBytesSurvivedError`, la ligne gardant la clé pour la reprise.
 */
export type DeleteAttachmentOptions = { readonly requireBytesGone?: boolean };

const logger = enhancedLogger.child({ module: 'AttachmentService' });

const lowerBound = (createdAt: Prisma.MessageWhereInput['createdAt']): Date | null =>
  createdAt && typeof createdAt === 'object' && 'gte' in createdAt && createdAt.gte instanceof Date ? createdAt.gte : null;

const acceptedMimeTypes = async (type: AttachmentType): Promise<readonly string[]> => {
  const { ACCEPTED_MIME_TYPES } = await import('@meeshy/shared/types/attachment');
  return ACCEPTED_MIME_TYPES[type.toUpperCase() as keyof typeof ACCEPTED_MIME_TYPES] || [];
};

/**
 * Service principal de gestion des attachements
 * Orchestrateur qui coordonne l'upload, les métadonnées et le chiffrement
 */
export class AttachmentService {
  private prisma: PrismaClient;
  private uploadBasePath: string;
  private encryptionService: AttachmentEncryptionService;
  private uploadProcessor: UploadProcessor;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
    this.encryptionService = getAttachmentEncryptionService(prisma);
    // UPLOAD_PATH doit être défini dans Docker, fallback sécurisé vers /app/uploads
    this.uploadBasePath = process.env.UPLOAD_PATH || '/app/uploads';
    this.uploadProcessor = new UploadProcessor(prisma);
  }

  // ==================== DÉLÉGATION UPLOAD ====================

  validateFile(file: FileToUpload, role: UploaderRole = 'registered'): AttachmentValidationVerdict {
    return this.uploadProcessor.validateFile(file, role);
  }

  async uploadFile(
    file: FileToUpload,
    userId: string,
    isAnonymous: boolean = false,
    messageId?: string,
    providedMetadata?: any
  ): Promise<UploadResult> {
    return this.uploadProcessor.uploadFile(file, userId, isAnonymous, messageId, providedMetadata);
  }

  async uploadEncryptedFile(
    file: FileToUpload,
    userId: string,
    encryptionMode: EncryptionMode,
    isAnonymous: boolean = false,
    messageId?: string,
    providedMetadata?: any
  ): Promise<EncryptedUploadResult> {
    return this.uploadProcessor.uploadEncryptedFile(
      file,
      userId,
      encryptionMode,
      isAnonymous,
      messageId,
      providedMetadata
    );
  }

  async uploadMultiple(
    files: FileToUpload[],
    userId: string,
    isAnonymous: boolean = false,
    messageId?: string,
    metadataMap?: Map<number, any>
  ): Promise<UploadBatch> {
    return this.uploadProcessor.uploadMultiple(files, userId, isAnonymous, messageId, metadataMap);
  }

  async createTextAttachment(
    content: string,
    userId: string,
    isAnonymous: boolean = false,
    messageId?: string
  ): Promise<UploadResult> {
    return this.uploadProcessor.createTextAttachment(content, userId, isAnonymous, messageId);
  }

  // ==================== URL HELPERS ====================

  getAttachmentUrl(filePath: string): string {
    return this.uploadProcessor.getAttachmentUrl(filePath);
  }

  getAttachmentPath(filePath: string): string {
    return this.uploadProcessor.getAttachmentPath(filePath);
  }

  buildFullUrl(relativePath: string): string {
    return this.uploadProcessor.buildFullUrl(relativePath);
  }

  // ==================== GESTION ATTACHMENTS ====================

  /**
   * Lie des pièces pré-uploadées à leur message — et leur fait porter SA
   * protection (#7498).
   *
   * Les trois colonnes jumelles (`isViewOnce`, `isBlurred`, `effectFlags`)
   * existent sur `MessageAttachment` depuis toujours et restaient à leur
   * défaut : une photo envoyée sous « vue unique » était donc un message à vue
   * unique portant une pièce jointe ORDINAIRE. Tout ce qui garde au niveau de
   * la PIÈCE — `maskedAttachment` de l'éventail de notifications, le gate
   * fail-closed de la traduction de légende — lisait `false` et laissait
   * passer, pendant que la bulle, elle, affichait bien le voile.
   *
   * La protection ne se DÉDUIT pas du message à la lecture : deux niveaux la
   * déclarent, et c'est au moment où le lien se fait qu'ils doivent être mis
   * d'accord. Une pièce non liée n'a pas encore de protection à porter ; une
   * pièce liée en a exactement une, celle de son message.
   *
   * `protection` se lit sur la LIGNE ÉCRITE (l'appelant passe son `message`),
   * jamais sur la charge reçue : c'est la ligne qui a composé `effectFlags`
   * depuis toutes ses sources. Une clé ABSENTE ne touche pas sa colonne —
   * l'appelant qui ne déclare rien n'écrase rien.
   *
   * LE LIEN NE DÉPLACE NI NE DÉPROTÈGE (#9587). Il n'apparie que des pièces
   * NON attachées (`messageId` nul ou absent du document) : une pièce déjà
   * portée par un message y reste. Et il n'AJOUTE que de la protection — un
   * `false` ou un zéro du message n'efface rien de ce que la pièce porte, les
   * bits se composent par OU.
   *
   * LE LIEN FIXE LE RANG (#9776). L'ordre de `attachmentIds` est l'ordre du
   * composeur ; chaque pièce reçoit le sien en `rank`, que toute lecture trie
   * par `MESSAGE_ATTACHMENT_ORDER`. Un id répété garde sa première place.
   */
  async associateAttachmentsToMessage(
    attachmentIds: readonly string[],
    messageId: string,
    protection?: {
      readonly isViewOnce?: boolean;
      readonly isBlurred?: boolean;
      readonly effectFlags?: number;
      readonly maxViewOnceCount?: number | null;
    }
  ): Promise<void> {
    // #19971 — CE SITE est le seul écrivain de production de `isViewOnce`,
    // `isBlurred` et `effectFlags` sur une ligne `MessageAttachment` : aucune
    // des quatre créations ne les pose (`UploadProcessor` ×2, `tus-handler`,
    // `copyAttachments`), et aucun autre `update` ne les touche. Deux
    // conséquences, et la seconde est une DETTE que ce site crée :
    //
    //  1. l'état d'une pièce AVANT sa liaison est le DÉFAUT du schéma — faux,
    //     faux, zéro — ce qui est précisément ce que la libération d'un échec
    //     de liaison lui rend (`attachmentFailureOutcome.ts`) ;
    //  2. comme on n'AJOUTE que de la protection (un `false` du message
    //     n'efface rien, `effectFlags` est OR-é), une pièce qui garderait les
    //     drapeaux d'un message mort les imposerait au message SUIVANT. Tout
    //     chemin qui dé-lie une pièce doit donc les rendre avec le `messageId`.
    const orderedIds = [...new Set(attachmentIds)];
    const added = {
      messageId,
      ...(protection?.isViewOnce === true ? { isViewOnce: true } : {}),
      ...(protection?.isBlurred === true ? { isBlurred: true } : {}),
    };
    const addedFlags = protection?.effectFlags ?? 0;
    const carriedFlags = addedFlags === 0
      ? null
      : new Map(
          (await this.prisma.messageAttachment.findMany({
            where: { id: { in: orderedIds }, ...unsetOrNull('messageId') },
            select: { id: true, effectFlags: true },
          })).map((row) => [row.id, row.effectFlags ?? 0] as const),
        );
    const writes = orderedIds.flatMap((id, rank) => {
      if (carriedFlags === null) return [{ id, data: { ...added, rank } }];
      const carried = carriedFlags.get(id);
      return carried === undefined ? [] : [{ id, data: { ...added, rank, effectFlags: carried | addedFlags } }];
    });
    // #19956 — `allSettled`, jamais `all`. `Promise.all` REJETTE à la première
    // erreur en laissant les autres écritures EN VOL : l'appelant repart aussitôt
    // et, s'il nettoie (libération du `messageId` puis suppression de la ligne,
    // cf. `attachmentFailureOutcome.ts`), une retardataire atterrit APRÈS. Elle
    // matche de nouveau — son `where` porte `unsetOrNull('messageId')`, que la
    // libération vient de satisfaire — et re-lie la pièce à un message qui
    // n'existe plus ou disparaît : détruite par la cascade si elle arrive avant,
    // inéligible au rejeu à jamais si elle arrive après. Dans les deux cas la
    // pièce de l'utilisateur est PERDUE, ce que la libération existe précisément
    // pour éviter. Attendre toutes les écritures est ce qui rend ce nettoyage
    // possible ; le contrat envers l'appelant ne change pas (la première erreur
    // est propagée telle quelle).
    const outcomes = await Promise.allSettled(
      writes.map(({ id, data }) =>
        this.prisma.messageAttachment.updateMany({
          where: { id: { in: [id] }, ...unsetOrNull('messageId') },
          data,
        }),
      ),
    );
    const refused = outcomes.find((outcome) => outcome.status === 'rejected');
    if (refused) throw (refused as PromiseRejectedResult).reason;
  }

  private toAttachment(attachment: {
    id: string;
    messageId: string | null;
    fileName: string;
    originalName: string;
    mimeType: string;
    fileSize: number;
    fileUrl: string;
    thumbnailUrl: string | null;
    width: number | null;
    height: number | null;
    duration: number | null;
    bitrate: number | null;
    sampleRate: number | null;
    codec: string | null;
    channels: number | null;
    uploadedBy: string;
    isAnonymous: boolean;
    createdAt: Date;
    isForwarded: boolean | null;
    capturedInApp?: boolean | null;
    lensSlug?: string | null;
    isViewOnce: boolean | null;
    viewOnceCount: number | null;
    isBlurred: boolean | null;
    viewedCount: number | null;
    downloadedCount: number | null;
    consumedCount: number | null;
    isEncrypted: boolean | null;
  }): Attachment {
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
      uploadedBy: attachment.uploadedBy,
      isAnonymous: attachment.isAnonymous,
      createdAt: attachment.createdAt.toISOString(),
      isForwarded: attachment.isForwarded ?? false,
      capturedInApp: attachment.capturedInApp ?? false,
      lensSlug: attachment.lensSlug ?? null,
      isViewOnce: attachment.isViewOnce ?? false,
      viewOnceCount: attachment.viewOnceCount ?? 0,
      isBlurred: attachment.isBlurred ?? false,
      viewedCount: attachment.viewedCount ?? 0,
      downloadedCount: attachment.downloadedCount ?? 0,
      consumedCount: attachment.consumedCount ?? 0,
      isEncrypted: attachment.isEncrypted ?? false,
    };
  }

  async getAttachment(attachmentId: string): Promise<Attachment | null> {
    // #4166, critère 1 — `findUnique` SANS `select` chargeait la ligne
    // ENTIÈRE (transcription, translations, encryptionIv…) pour n'en garder
    // que les 26 champs que `toAttachment` lit. `attachmentServiceRowSelect`
    // EST ce contrat, rendu explicite à la requête.
    const attachment = await this.prisma.messageAttachment.findUnique({
      where: { id: attachmentId },
      select: attachmentServiceRowSelect,
    });

    if (!attachment) {
      return null;
    }

    return this.toAttachment(attachment);
  }

  /**
   * Charge N pièces jointes en UNE requête, rendues dans l'ordre des ids
   * demandés (`null` pour un id introuvable, afin que l'appelant puisse
   * nommer l'index fautif).
   *
   * Le chemin d'envoi validait chaque pièce par un `findUnique` dans un
   * `Promise.all` : à 199 pièces (`MAX_ATTACHMENTS_PER_MESSAGE`), un seul
   * événement socket ouvrait 199 requêtes concurrentes vers MongoDB. Un
   * `findMany` rend le coût constant — un aller-retour, quel que soit le
   * nombre de pièces.
   *
   * Les doublons d'ids sont tolérés : chacun retrouve la même ligne.
   */
  async getAttachmentsByIds(attachmentIds: readonly string[]): Promise<Array<Attachment | null>> {
    if (attachmentIds.length === 0) {
      return [];
    }

    // Même contrat que `getAttachment` (#4166) : `toAttachment` ne lit que
    // `attachmentServiceRowSelect`, jamais la ligne entière.
    const rows = await this.prisma.messageAttachment.findMany({
      where: { id: { in: [...new Set(attachmentIds)] } },
      select: attachmentServiceRowSelect,
    });

    const byId = new Map(rows.map((row) => [row.id, this.toAttachment(row)]));
    return attachmentIds.map((id) => byId.get(id) ?? null);
  }

  async getAttachmentWithMetadata(attachmentId: string): Promise<any | null> {
    const attachment = await this.prisma.messageAttachment.findUnique({
      where: { id: attachmentId },
      select: {
        id: true,
        messageId: true,
        fileName: true,
        fileUrl: true,
        // `filePath` N'EST PAS chargé (#20048) : cette lecture est la seule du
        // dépôt dont le résultat est SÉRIALISÉ (`GET /attachments/:id/metadata`),
        // et le chemin de stockage du serveur n'a aucun lecteur client. Les
        // lectures internes qui ont besoin du chemin disque l'ont par
        // `getFilePath` / `getThumbnailPath`, qui ne servent rien sur le fil.
        mimeType: true,
        fileSize: true,
        duration: true,
        transcription: true,
        translations: true,
        metadata: true,
        createdAt: true,
        // #20017 — les drapeaux de PROTECTION de la pièce, sans lesquels la loi
        // du contenu latéral ne peut rien garder : `maskedAttachment` ne
        // regarde que les drapeaux PRÉSENTS, donc un `select` qui les omet rend
        // la garde de la route VERTE et INERTE. Le PORTEUR est déjà chargé
        // complet par `attachmentDetailReader`, qui passe `reader.carrier` à la
        // loi ; c'est la pièce qui manquait.
        isViewOnce: true,
        isBlurred: true,
        effectFlags: true,
        isEncrypted: true,
        encryptionMode: true,
        // #4923 — requis par la garde d'appartenance de la route (le
        // déposant d'une pièce PAS ENCORE rattachée à un message est le seul
        // à pouvoir la lire) ; déjà déclaré par `messageAttachmentSchema`
        // mais jamais chargé ici, donc jamais servi malgré le contrat.
        uploadedBy: true,
      },
    });

    if (!attachment) {
      return null;
    }

    return attachment;
  }

  async getFilePath(attachmentId: string): Promise<string | null> {
    const attachment = await this.prisma.messageAttachment.findUnique({
      where: { id: attachmentId },
      select: { filePath: true },
    });

    if (!attachment) {
      return null;
    }

    return path.join(this.uploadBasePath, attachment.filePath);
  }

  async getThumbnailPath(attachmentId: string): Promise<string | null> {
    const attachment = await this.prisma.messageAttachment.findUnique({
      where: { id: attachmentId },
      select: { thumbnailPath: true },
    });

    if (!attachment || !attachment.thumbnailPath) {
      return null;
    }

    return path.join(this.uploadBasePath, attachment.thumbnailPath);
  }

  /**
   * Supprime la LIGNE dans tous les cas ; n'efface les OCTETS que si plus
   * aucune autre ligne ne les désigne.
   *
   * Plusieurs `MessageAttachment` partagent délibérément le même fichier : le
   * transfert (`MessageProcessor.copyForwardedAttachments`) et la diffusion à
   * plusieurs destinataires (`messaging/copyAttachments.ts`) recopient
   * `filePath` / `thumbnailPath` à l'identique, sans dupliquer un octet. Un
   * `unlink` inconditionnel emportait donc la photo de TOUS les autres
   * destinataires — et celle de la conversation d'origine — dès qu'un seul
   * exemplaire éphémère expirait sous `ExpiredMessagesCleanupService`.
   *
   * L'ORDRE porte l'invariant : la ligne part d'abord, donc le compte qui suit
   * ne voit plus que les AUTRES — zéro veut dire « plus personne n'en dépend ».
   * Compter avant obligerait à s'exclure soi-même et, surtout, deux
   * suppressions concurrentes de deux copies se verraient mutuellement
   * vivantes : aucune n'effacerait, et le fichier deviendrait un orphelin
   * éternel que rien ne ramasse — `MaintenanceService` ne balaie que les LIGNES
   * sans message, jamais les fichiers.
   */
  async deleteAttachment(attachmentId: string, options: DeleteAttachmentOptions = {}): Promise<void> {
    const attachment = await this.prisma.messageAttachment.findUnique({
      where: { id: attachmentId },
    });

    if (!attachment) {
      throw new Error('Attachment not found');
    }
    // #13100 — lues AVANT les effacements, qui retirent les lignes de scellement.
    const replacing = await this.replacingRecordsOf(attachmentId);

    if (options.requireBytesGone === true) {
      const survivors = await eraseBytesOnlyThisRowCites(this.prisma, this.uploadBasePath, attachment);
      if (survivors.length > 0) throw new AttachmentBytesSurvivedError(survivors);
    }

    await this.prisma.messageAttachment.delete({
      where: { id: attachmentId },
    });
    // #13102 — la transcription et les pistes que le translator en avait tirées.
    await forgetAtTranslator({ attachmentIds: [attachmentId] });

    await this.unlinkIfUnreferenced('filePath', attachment.filePath);

    if (attachment.thumbnailPath) {
      await this.unlinkIfUnreferenced('thumbnailPath', attachment.thumbnailPath);
    }

    await this.unlinkDerivedFiles(attachment);
    await this.unlinkConventionalDerivedFiles(attachment.filePath);
    await this.unlinkReplacedClears(replacing);
  }

  private async replacingRecordsOf(attachmentId: string): Promise<readonly AtRestFileRecord[]> {
    const access = processAtRestFileAccess();
    if (!access) return [];
    const records = await access.store.ofAttachment(attachmentId).catch(() => [] as readonly AtRestFileRecord[]);
    return records.filter((record) => record.replacedKey !== null);
  }

  /**
   * #13100 — les clairs qu'un scellement de cette pièce a remplacés et qui
   * attendaient leur effacement (une ligne retardataire les désignait, ou la
   * pièce est brûlée avant la fin du scellement) partent avec elle, sauf si
   * une ligne désigne encore l'ancien original.
   */
  private async unlinkReplacedClears(replacing: readonly AtRestFileRecord[]): Promise<void> {
    const oldOriginal = replacing.find((record) => record.role === 'original')?.replacedKey;
    if (!oldOriginal) return;
    try {
      if ((await this.prisma.messageAttachment.count({ where: { filePath: oldOriginal } })) > 0) return;
    } catch (error) {
      logger.error('Erreur suppression fichiers', error as Error);
      return;
    }
    const clears = [...new Set(replacing.map((record) => record.replacedKey as string))]
      .map((key) => resolveInsideUploadRoot(this.uploadBasePath, key))
      .filter((fullPath): fullPath is string => fullPath !== null);
    await Promise.all(clears.map((fullPath) => fs.unlink(fullPath).catch(() => undefined).then(() => eraseMirroredCopy(fullPath, this.uploadBasePath))));
  }

  /**
   * #11264 (contre-audit S9, N2) — les rendus que le worker de médias écrivait
   * PENDANT cette suppression n'étaient pas encore sur la ligne lue plus haut.
   * Une fois qu'aucune ligne ne partage plus les octets, leurs chemins
   * conventionnels partent aussi. Un comptage qui échoue garde tout.
   */
  private async unlinkConventionalDerivedFiles(filePath: string): Promise<void> {
    try {
      if ((await this.prisma.messageAttachment.count({ where: { filePath } })) > 0) return;
    } catch (error) {
      logger.error('Erreur suppression fichiers', error as Error);
      return;
    }
    const files = conventionalDerivedPaths(filePath)
      .map((candidate) => resolveInsideUploadRoot(this.uploadBasePath, candidate))
      .filter((fullPath): fullPath is string => fullPath !== null);
    // Seuls les fichiers PRÉSENTS : la plupart de ces chemins n'existent pas
    // (une image n'a pas de rendu H.264), et leur absence n'est pas une erreur.
    const present = await Promise.all(files.map((fullPath) => Promise.resolve().then(() => fs.stat(fullPath)).then(() => fullPath, () => null)));
    await Promise.all(present.filter((fullPath): fullPath is string => fullPath !== null).map((fullPath) => this.unlinkQuietly(fullPath)));
  }

  /**
   * Les pistes TTS et les variantes WebP de la ligne supprimée (#9315), MOINS
   * ce que citent encore les lignes qui partagent ses octets : une copie
   * transférée reprend le `filePath` et la carte de traductions de l'original,
   * mais peut porter des pistes à elle (`<idCopie>_<langue>`). Sans ce ménage,
   * elles restaient servies par la route de fichiers, à une adresse dérivée de
   * l'ObjectId, après le départ de la ligne. Une lecture qui échoue garde tout.
   */
  private async unlinkDerivedFiles(attachment: {
    filePath: string;
    thumbnailPath: string | null;
    translations?: unknown;
    imageVariants?: unknown;
    avifVariants?: unknown;
    renditions?: unknown;
  }): Promise<void> {
    const candidates = derivedFileCandidates(attachment);
    if (candidates.length === 0) {
      return;
    }

    let survivors: Array<{
      filePath: string;
      thumbnailPath: string | null;
      translations: unknown;
      imageVariants: unknown;
      avifVariants: unknown;
      renditions: unknown;
    }>;
    try {
      survivors = await this.prisma.messageAttachment.findMany({
        where: { filePath: attachment.filePath },
        select: { filePath: true, thumbnailPath: true, translations: true, imageVariants: true, avifVariants: true, renditions: true },
      });
    } catch (error) {
      logger.error('Erreur suppression fichiers', error as Error);
      return;
    }

    const kept = new Set(
      [attachment, ...survivors]
        .flatMap((row) => [
          row.filePath,
          row.thumbnailPath,
          ...(row === attachment ? [] : derivedFileCandidates(row)),
        ])
        .filter((value): value is string => typeof value === 'string')
        .map((value) => resolveInsideUploadRoot(this.uploadBasePath, value))
    );
    const derived = new Set(
      candidates
        .map((candidate) => resolveInsideUploadRoot(this.uploadBasePath, candidate))
        .filter((fullPath): fullPath is string => fullPath !== null && !kept.has(fullPath))
    );

    await Promise.all([...derived].map((fullPath) => this.unlinkQuietly(fullPath)));
  }

  /**
   * Un échec — comptage ou effacement — laisse le fichier en place : perdre un
   * octet encore référencé est irréparable, en garder un orphelin ne l'est pas.
   */
  private async unlinkIfUnreferenced(
    column: 'filePath' | 'thumbnailPath',
    relativePath: string
  ): Promise<void> {
    const where: Prisma.MessageAttachmentWhereInput =
      column === 'filePath' ? { filePath: relativePath } : { thumbnailPath: relativePath };

    try {
      const stillReferenced = await this.prisma.messageAttachment.count({ where });

      if (stillReferenced > 0) {
        return;
      }
    } catch (error) {
      logger.error('Erreur suppression fichiers', error as Error);
      return;
    }

    await this.unlinkQuietly(path.join(this.uploadBasePath, relativePath));
  }

  private async unlinkQuietly(fullPath: string): Promise<void> {
    try {
      await fs.unlink(fullPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') logger.error('Erreur suppression fichiers', error as Error);
    }
    await eraseMirroredCopy(fullPath, this.uploadBasePath);
    await forgetSealing(fullPath, this.uploadBasePath);
  }

  /**
   * Les pièces jointes d'une conversation, telles que CE lecteur a le droit de
   * les voir.
   *
   * `messageFilter` porte les exclusions qui dépendent du lecteur — plancher de
   * lien de partage, masquage personnel. Le service ne les calcule pas : il ne
   * sait pas qui appelle. Il tient en revanche les deux invariants qui ne
   * dépendent de personne, et il les pose APRÈS le filtre de l'appelant pour
   * que celui-ci ne puisse qu'ajouter — sortir de la conversation demandée ou
   * ressusciter une tombstone reste inexprimable.
   *
   * Cette méthode lisait DEUX colonnes lourdes de plus — `transcription`
   * (texte + segments mot-à-mot) et `translations` (toutes les langues) — pour
   * chacune des 100 pièces d'une page, les mappait, et le sérialiseur de la
   * route les jetait : elles ne sont déclarées par aucun schéma de LISTE.
   * Travail mort en base, sans le moindre effet sur le fil (#4887, défaut 3 ;
   * mesuré par #4392, au sens de #4177). Le retrait s'est fait ICI, au
   * `select` — jamais par un élargissement du schéma servi : le DÉTAIL
   * (`getAttachmentWithMetadata`) reste le seul chemin vers ces deux colonnes.
   *
   * Le `select` et le mapper qui restaient sont, à la ligne près,
   * `attachmentServiceRowSelect` et `toAttachment` — la projection que #4166 a
   * établie pour `getAttachment` et `getAttachmentsByIds`. Deux copies d'une
   * même forme dérivent ; une seule ne peut pas. La méthode rend donc un
   * `Attachment`, comme ses deux sœurs.
   */
  /**
   * La galerie d'une conversation — et la seule surface de LISTE qui rende des
   * pièces jointes à un lecteur ordinaire, y compris un participant anonyme.
   *
   * ## Pourquoi le cycle de vie du porteur se borne ICI (#9244)
   *
   * `carrierMessageStillServesBytes` répondait déjà pour le DÉTAIL
   * (`GET /attachments/:id/metadata`, depuis #4923) ; cette liste, elle, ne
   * bornait que `deletedAt`. Elle annonçait donc le nom d'origine, les
   * dimensions, l'auteur et la date d'un média dont le porteur avait EXPIRÉ
   * (`expiresAt`) ou BRÛLÉ (`viewOnceBurnAt`) — un média que l'émetteur avait
   * voulu disparu, et que le détail refusait déjà. #4923 avait aligné le détail
   * sur la liste et lui avait donné, du même geste, une borne de PLUS : la
   * liste restait en retard sur ce qui s'était aligné sur elle.
   *
   * L'exclusion entre dans le `where`, et `newestPieces` descend jusqu'à une
   * page pleine : une pièce écartée ne raccourcit pas la page, elle laisse la
   * place à la suivante. La base ne désigne les candidates qu'à partir des
   * messages de la conversation, jamais en joignant toutes les pièces (#26474).
   *
   * La forme de requête vient de la SSOT (`carrierMessageStillServesWhere`),
   * pas d'une copie locale : deux écritures d'une seule loi dérivent au premier
   * ajout de colonne, et c'est exactement ce défaut qui a laissé la liste
   * derrière le détail.
   *
   * @param options.now L'instant qui tranche les échéances. Passé par
   *   l'appelant comme la route du détail le fait à son site d'appel ; à défaut,
   *   l'heure courante — une borne qui n'agirait que si on pense à l'activer
   *   serait un demi-correctif.
   */
  async getConversationAttachments(
    conversationId: string,
    options: {
      type?: AttachmentType;
      limit?: number;
      offset?: number;
      messageFilter?: Prisma.MessageWhereInput;
      attachmentFilter?: Prisma.MessageAttachmentWhereInput;
      now?: Date;
    } = {}
  ): Promise<Attachment[]> {
    const where: Prisma.MessageAttachmentWhereInput = {
      ...options.attachmentFilter,
      message: {
        ...options.messageFilter,
        conversationId: conversationId,
        ...carrierMessageStillServesWhere(options.now ?? new Date()),
      },
      // #10789 — un blob chiffré de bout en bout ne s'ouvre que par le pointeur
      // du message déchiffré sur l'appareil : la galerie du serveur l'ignore.
      // `differsOrUnset`, jamais un `NOT` nu : une pièce ordinaire n'a PAS de
      // champ `encryptionMode`, et un `NOT` Mongo l'écarterait aussi (#8309,
      // mesuré sur mongod 8.0.4 par l'audit du 2026-10-25).
      ...differsOrUnset('encryptionMode', 'e2ee'),
    };

    const mimeTypes = options.type ? await acceptedMimeTypes(options.type) : null;
    if (mimeTypes) where.mimeType = { in: [...mimeTypes] };

    const offset = options.offset || 0;
    const attachments = await newestPieces(this.prisma, {
      conversations: [{ conversationId, since: lowerBound(options.messageFilter?.createdAt) }],
      piece: mimeTypes ? { mimeType: { $in: [...mimeTypes] } } : {},
      wanted: offset + (options.limit || 50),
      read: (ids) => this.prisma.messageAttachment.findMany({ where: { ...where, id: { in: ids } }, select: attachmentServiceRowSelect }),
    });

    return attachments.slice(offset).map((att) => this.toAttachment(att));
  }

  // ==================== CHIFFREMENT ====================

  async decryptAttachment(
    attachmentId: string,
    encryptionKey: string
  ): Promise<{ buffer: Buffer; mimeType: string; filename: string }> {
    const attachment = await this.prisma.messageAttachment.findUnique({
      where: { id: attachmentId },
    });

    if (!attachment) {
      throw new Error('Attachment not found');
    }

    if (!attachment.isEncrypted) {
      const fullPath = path.join(this.uploadBasePath, attachment.filePath);
      const buffer = await fs.readFile(fullPath);
      return {
        buffer,
        mimeType: attachment.mimeType,
        filename: attachment.originalName,
      };
    }

    const fullPath = path.join(this.uploadBasePath, attachment.filePath);
    const encryptedBuffer = await fs.readFile(fullPath);

    if (attachment.encryptionHmac) {
      const hmacValid = this.encryptionService.verifyHmac(
        encryptedBuffer,
        encryptionKey,
        attachment.encryptionHmac
      );
      if (!hmacValid) {
        throw new Error('HMAC verification failed - file may be corrupted');
      }
    }

    const decryptResult = await this.encryptionService.decryptAttachment({
      encryptedBuffer,
      encryptionKey,
      iv: attachment.encryptionIv!,
      authTag: attachment.encryptionAuthTag!,
      expectedHash: attachment.originalFileHash || undefined,
    });

    if (!decryptResult.hashVerified) {
      logger.warn('Hash verification failed', { attachmentId });
    }

    return {
      buffer: decryptResult.decryptedBuffer,
      mimeType: attachment.mimeType,
      filename: attachment.originalName,
    };
  }

  async isAttachmentEncrypted(attachmentId: string): Promise<boolean> {
    const attachment = await this.prisma.messageAttachment.findUnique({
      where: { id: attachmentId },
      select: { isEncrypted: true },
    });
    return attachment?.isEncrypted ?? false;
  }
}

// Export types pour usage externe
export type { FileToUpload, UploadResult, EncryptedUploadResult };
