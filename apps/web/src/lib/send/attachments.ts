import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  SMALL_FILE_THRESHOLD,
  isAudioMimeType,
  isImageMimeType,
  isVideoMimeType,
} from '@meeshy/shared/types/attachment';
import { messageTypeForClientAttachments, type AttachmentMessageType } from '@meeshy/shared/utils/attachment-message-type';
import { canonicalMediaMimeType } from '@meeshy/shared/utils/media-mime-type';
import type { ParticipantPermissions } from '@meeshy/shared/types/participant';
import type { AudioKind, DeclarableOrigin } from '@meeshy/shared/types/content-origin';

import { attachmentDefaults } from '@/lib/api/fixtures-base';
import type { Attachment } from '@/lib/api/types';

import type { InterfaceLanguage } from '@/lib/interface-language';
import { translate } from '@/lib/i18n-catalog';
import { briefList } from '@/lib/view/brief-list';

import { geometryOf } from '@/lib/media/pending-geometry';

import { previewUrlFor } from './attachment-preview-url';
import { MEMORY_ONLY_PREVIEW } from '@/lib/api/ephemeral-cache';
import type { GuestAttachmentKind } from '@meeshy/shared/types/guest-attachment-kind-rules';
import { guestAttachmentVerdict, guestRefusalText } from './guest-attachment-policy';

/**
 * LA SÉLECTION DU COMPOSEUR (#5668, étape b) — état PUR, hors DOM et hors
 * React : ce que `RecentMediaStrip`/`+ComposerAttachments.swift` appellent le
 * « tiroir » (`customAttachmentsPreview`). Une pièce en attente porte le
 * `File` du navigateur (jamais téléversé pour composer cet état — la vignette
 * et le nom viennent du fichier lui-même) et son GENRE, dérivé du MIME par la
 * MÊME règle que le serveur (`messageTypeFromMimeTypes`,
 * `@meeshy/shared/utils/attachment-message-type`) : aucune seconde table.
 */
export type PendingAttachment = {
  readonly localId: string;
  readonly file: File;
  readonly kind: AttachmentMessageType;
  readonly name: string;
  readonly size: number;
  /** Ko en MILLISECONDES — présent seulement pour un enregistrement vocal
   * (`use-recorder.ts`) : c'est ce que `duration` (`Attachment`) porte sur le
   * dépôt. */
  readonly durationMs?: number;
  readonly origin?: DeclarableOrigin;
  readonly audioKind?: AudioKind;
  /** L'appel manqué que cette messagerie suit (#21180) — posé seulement avec `audioKind = voicemail`. */
  readonly voicemailCallId?: string;
} & PendingMark;

/** Ce qu'une pièce prise dans mon espace Meeshy porte de plus ; jamais dans la bulle, jamais au serveur. */
export type PendingMark = {
  /** Le média dont elle vient : le panneau la numérote et la retire par lui. */
  readonly sourceKey?: string;
  /** Sortie du Kernel : ni le brouillon ni la file d'envoi ne l'écrivent sur l'appareil. */
  readonly memoryOnly?: true;
};

export type PendingProvenance = Pick<PendingAttachment, 'origin' | 'audioKind' | 'voicemailCallId'>;

let counter = 0;

/** TÉMOIN SEUL — même discipline que `resetSentMessagesForTests`
 * (`api/fixtures.ts`) : l'identifiant vit pour la durée du PROCESSUS. */
export function resetPendingAttachmentIdsForTests(): void {
  counter = 0;
}

function kindOfMimeType(mimeType: string): AttachmentMessageType {
  if (isImageMimeType(mimeType)) return 'image';
  if (isAudioMimeType(mimeType)) return 'audio';
  if (isVideoMimeType(mimeType)) return 'video';
  return 'file';
}

/**
 * LE FICHIER SOUS LE TYPE DE CE QU'IL EST (#9693) — Firefox et la WebView
 * Android nomment un WAV `audio/x-wav`, et un MP3 que le système ne connaît
 * pas arrive SANS type : la pièce devenait un « fichier », refusée d'un
 * commentaire et montrée sans lecteur. Les octets restent ceux de l'original ;
 * seul le type déclaré change, et un fichier déjà juste est rendu tel quel.
 */
function typedAsItsMedia(file: File): File {
  const type = canonicalMediaMimeType({ mimeType: file.type, fileName: file.name });
  return type === file.type ? file : new File([file], file.name, { type, lastModified: file.lastModified });
}

export function pendingAttachmentOf(
  source: File,
  opts?: { readonly durationMs?: number } & PendingProvenance & PendingMark,
): PendingAttachment {
  counter += 1;
  const file = typedAsItsMedia(source);
  return {
    localId: `pending-${counter}`,
    file,
    kind: kindOfMimeType(file.type),
    name: file.name,
    size: file.size,
    ...(opts?.durationMs === undefined ? {} : { durationMs: opts.durationMs }),
    ...provenanceOf({ ...opts, audioKind: declaredAudioKindOf(file, opts) }),
    ...markOf(opts),
  };
}

export const isMemoryOnly = ({ memoryOnly }: PendingMark): boolean => memoryOnly === true;

const markOf = (source: PendingMark | undefined): PendingMark => ({
  ...(source?.sourceKey === undefined ? {} : { sourceKey: source.sourceKey }),
  ...(source?.memoryOnly === undefined ? {} : { memoryOnly: source.memoryOnly }),
});

const FILE_ORIGINS: ReadonlySet<DeclarableOrigin> = new Set(['imported', 'pasted']);

function declaredAudioKindOf(file: File, provenance: PendingProvenance | undefined): AudioKind | undefined {
  if (provenance?.audioKind !== undefined) return provenance.audioKind;
  const fromFiles = provenance?.origin !== undefined && FILE_ORIGINS.has(provenance.origin);
  return fromFiles && kindOfMimeType(file.type) === 'audio' ? 'file' : undefined;
}

function provenanceOf(
  source:
    | { readonly origin?: DeclarableOrigin | undefined; readonly audioKind?: AudioKind | undefined; readonly voicemailCallId?: string | undefined }
    | undefined,
): PendingProvenance {
  return {
    ...(source?.origin === undefined ? {} : { origin: source.origin }),
    ...(source?.audioKind === undefined ? {} : { audioKind: source.audioKind }),
    ...(source?.audioKind !== 'voicemail' || source.voicemailCallId === undefined ? {} : { voicemailCallId: source.voicemailCallId }),
  };
}

/**
 * LA BORNE EST ICI, ET NULLE PART AILLEURS (revue-correction #5668) —
 * `MAX_ATTACHMENTS_PER_MESSAGE` (`@meeshy/shared/types/attachment.ts:454`)
 * borne `attachmentIds` sur le schéma de la passerelle
 * (`messages-send.ts:75`, `z.array(z.string()).max(...)`) : au-delà, le corps
 * entier est refusé en 400 et le message est perdu APRÈS que les fichiers ont
 * déjà été téléversés. `api/messages.ts` déclarait ne pas revérifier la borne
 * « c'est `send/attachments.ts` qui compose la sélection » — et cette
 * fonction-ci ne la posait pas : deux absences qui se justifiaient l'une
 * l'autre. Elle est POSÉE, au seul endroit qui ajoute.
 */
export function addPendingAttachment(
  list: readonly PendingAttachment[],
  attachment: PendingAttachment,
): readonly PendingAttachment[] {
  if (list.length >= MAX_ATTACHMENTS_PER_MESSAGE) return list;
  return [...list, attachment];
}

/**
 * LE DROIT QUI GOUVERNE UN TYPE MIME — miroir EXACT de
 * `attachmentSendRightForMimeType` (`services/gateway/src/services/participantRights.ts:230-235`),
 * y compris son repli générique `canSendFiles`. C'est une JUMELLE ASSUMÉE :
 * la table vit dans la passerelle, pas dans `@meeshy/shared`, et la v3.1 ne
 * déplace rien côté serveur (§ « Conformité à la passerelle »). Elle est ici
 * pour que le composeur n'OFFRE pas une porte que la passerelle refusera
 * (loi 4) — l'issue compagnon qui hisse la table dans `@meeshy/shared` est
 * proposée à la clôture.
 */
export function attachmentRightFor(mimeType: string | undefined): keyof ParticipantPermissions {
  if (mimeType?.startsWith('image/')) return 'canSendImages';
  if (mimeType?.startsWith('video/')) return 'canSendVideos';
  if (mimeType?.startsWith('audio/')) return 'canSendAudios';
  return 'canSendFiles';
}

/** `rights` absent ⇒ tout est permis (aucun participant chargé encore) ;
 * `canViewHistory` mis à part, une permission absente vaut PERMISE. */
export function mayAttach(rights: ParticipantPermissions | undefined, mimeType: string | undefined): boolean {
  return rights === undefined || rights[attachmentRightFor(mimeType)] !== false;
}

const MEBIBYTE = 1024 * 1024;

type AcceptParams = {
  readonly current: readonly PendingAttachment[];
  readonly files: readonly File[];
  readonly rights?: ParticipantPermissions;
  /** L'INVITÉ D'UN LIEN RESTREINT PAR FAMILLE (#10003) — ses familles priment
   * sur ses droits instantanés (#10029), et le refus nomme ce qui passe. */
  readonly guest?: { readonly kinds: readonly GuestAttachmentKind[]; readonly language: InterfaceLanguage };
  readonly origin?: DeclarableOrigin;
  readonly markOf?: (file: File) => PendingMark;
  /** La langue d'interface dans laquelle le refus se DIT (#22103) — `fr`, celle du HTML statique, à défaut. */
  readonly language?: InterfaceLanguage;
};

/** La cause qui écarte CE fichier, `undefined` s'il entre. */
function refusalOf(file: File, params: AcceptParams): string | undefined {
  const { guest, language = 'fr' } = params;
  if (guest !== undefined) {
    const verdict = guestAttachmentVerdict(file, guest.kinds);
    if (!verdict.ok) return guestRefusalText(guest.language, { name: file.name, reason: verdict.reason, kinds: guest.kinds });
  }
  if (guest === undefined && !mayAttach(params.rights, file.type)) return translate(language, 'composer.refused.right', { name: file.name });
  if (file.size <= SMALL_FILE_THRESHOLD) return undefined;
  return translate(language, 'composer.refused.tooLarge', { name: file.name, max: String(SMALL_FILE_THRESHOLD / MEBIBYTE) });
}

/**
 * CE QUE LE COMPOSEUR ACCEPTE, ET CE QU'IL REFUSE EN LE DISANT
 * (revue-correction #5668) — un refus SILENCIEUX est le pire des deux mondes :
 * le fichier ne s'affiche pas et rien n'explique pourquoi. Trois causes, dans
 * l'ordre où elles se décident :
 *
 * 1. **Le droit** — la passerelle rend 403 `ATTACHMENT_RIGHT_NOT_PERMITTED`
 *    (`MessagingService.ts:284-298`) APRÈS que les octets sont partis ; le
 *    dire AVANT coûte une comparaison.
 * 2. **La taille** — au-delà de `SMALL_FILE_THRESHOLD`
 *    (`attachment.ts:487`, « below this, use direct REST upload »), le chemin
 *    REST de ce lot n'est PAS celui du dépôt : il faut la reprise TUS
 *    (`routes/uploads/tus-handler.ts`), issue compagnon.
 * 3. **Le nombre** — `MAX_ATTACHMENTS_PER_MESSAGE`.
 * 4. **Le DOUBLON** (#6956) — directive porteur du 2026-09-18, « ici on ne peut
 *    pas avoir deux fois la même image ». Il s'écarte AVANT le compte : sans
 *    cela, reprendre deux fois la même photo rendrait « pas plus de 199 pièces
 *    jointes », un refus qui parle d'autre chose.
 *
 * Un refus n'écarte que SON fichier (#26812) : dix photos et une vidéo trop
 * lourde donnent dix photos, et la vidéo est nommée.
 */
export function acceptPendingFiles(params: AcceptParams): { readonly list: readonly PendingAttachment[]; readonly refusal?: string } {
  const language = params.language ?? 'fr';
  const judged = params.files.map((file) => ({ file, refusal: refusalOf(file, params) }));
  const refusals = judged.flatMap(({ refusal }) => (refusal === undefined ? [] : [refusal]));

  const tri = judged
    .filter(({ refusal }) => refusal === undefined)
    .reduce<{
      readonly retenus: readonly File[];
      readonly vues: ReadonlySet<string>;
      readonly doublon?: string;
    }>(
      (acc, { file }) => {
        const signature = fileSignature(file);
        if (acc.vues.has(signature)) return { ...acc, doublon: acc.doublon ?? file.name };
        return { ...acc, retenus: [...acc.retenus, file], vues: new Set([...acc.vues, signature]) };
      },
      { retenus: [], vues: new Set(params.current.map((piece) => fileSignature(piece.file))) },
    );

  const list = tri.retenus.reduce(
    (acc, file) => addPendingAttachment(acc, pendingAttachmentOf(file, { ...provenanceOf(params), ...params.markOf?.(file) })),
    params.current,
  );
  const overflow = list.length < params.current.length + tri.retenus.length;
  const surplus = overflow
    ? [translate(language, 'composer.refused.count', { max: String(MAX_ATTACHMENTS_PER_MESSAGE) })]
    : tri.doublon === undefined
      ? []
      : [translate(language, 'composer.refused.duplicate', { name: tri.doublon })];
  const said = [...(refusals.length === 0 ? [] : [briefList(refusals, ' · ')]), ...surplus];
  return said.length === 0 ? { list } : { list, refusal: said.join(' · ') };
}

/**
 * L'IDENTITÉ D'UN FICHIER TELLE QUE LE NAVIGATEUR LA DONNE (#6956) — nom, poids,
 * date de modification, sans lire un seul octet.
 *
 * Une empreinte de CONTENU (SHA-256) serait plus honnête : deux copies du même
 * cliché sous deux noms passeraient ici. Mais elle demanderait de lire jusqu'à
 * `SMALL_FILE_THRESHOLD` (50 Mo) à chaque sélection, sur le fil principal, pour
 * trancher une question que ces trois champs tranchent déjà dans le cas qui se
 * produit — **le même fichier repris deux fois dans le sélecteur**, qui rend
 * trois valeurs identiques. Le coût ne se paie pas là où le défaut n'est pas.
 *
 * Le séparateur est un octet NUL parce qu'aucun nom de fichier n'en contient :
 * « a.jpg » + 12 et « a.jpg1 » + 2 se confondraient sur une simple concaténation.
 */
export function fileSignature(file: File): string {
  return `${file.name}\u0000${file.size}\u0000${file.lastModified}`;
}

export function removePendingAttachment(
  list: readonly PendingAttachment[],
  localId: string,
): readonly PendingAttachment[] {
  return list.filter((a) => a.localId !== localId);
}

/** REMPLACER une pièce par sa RETOUCHE (#8416) — à son rang, sous une
 * identité neuve : l'URL d'aperçu est mémoïsée par `localId`
 * (`attachment-preview-url.ts`), la garder rendrait l'image d'AVANT. */
export function replacePendingAttachment(
  list: readonly PendingAttachment[],
  localId: string,
  file: File,
): readonly PendingAttachment[] {
  if (!list.some((a) => a.localId === localId)) return list;
  return list.map((a) => (a.localId === localId ? pendingAttachmentOf(file, { ...provenanceOf(a), ...markOf(a) }) : a));
}

/**
 * LE TYPE QUE LE COMPOSEUR DOIT DÉCLARER (§0 de la spécification #5668) —
 * projette `messageTypeForClientAttachments` sur la sélection courante.
 * `'text'` dès que la liste est vide, jamais un type de média inventé.
 */
export function messageTypeOfPending(list: readonly PendingAttachment[]): 'text' | AttachmentMessageType {
  return messageTypeForClientAttachments({
    hasAttachments: list.length > 0,
    mimeTypes: list.map((a) => a.file.type),
  });
}

/**
 * LA BULLE OPTIMISTE PORTE UN `Attachment` DU DOMAINE, jamais son `File` cru
 * (revue-correction, miroir `ConversationView+AttachmentHandlers.swift:217-300`,
 * « tempId »). `fileUrl` est un URL D'OBJET LOCAL : il vit tant que la bulle
 * optimiste vit, jamais persisté, jamais envoyé au serveur — c'est
 * `attachmentIds` (obtenus par `uploadAttachments`) qui voyage sur le POST.
 *
 * `previewUrlFor` (défaut 7, revue #5668) — PARTAGE l'URL avec la tuile du
 * plateau (`composer-tray.tsx § PreviewTile`) au lieu d'en créer une SECONDE
 * pour le même fichier : avant ce partage, une photo choisie fuyait deux
 * blobs, un seul jamais révoqué.
 *
 * LA FORME (#25136) — `width`/`height` (et `thumbHash` d'une image) sont ceux que
 * la tuile du plateau a reportés (`lib/media/pending-geometry.ts`) : la rangée
 * garde la même hauteur à l'écho. Inconnue, la clé est ABSENTE.
 */
export function attachmentPreviewOf(pending: PendingAttachment): Attachment {
  const shape = geometryOf(pending.localId);
  return {
    ...attachmentDefaults,
    id: pending.localId,
    messageId: '',
    fileName: pending.name,
    originalName: pending.name,
    mimeType: pending.file.type,
    fileSize: pending.size,
    fileUrl: previewUrlFor(pending.localId, pending.file),
    // `uploadedBy`/`createdAt` : le domaine les exige (`Attachment.uploadedBy`,
    // `.createdAt: string`) mais AUCUN écran ne les lit sur une pièce en
    // ATTENTE (`message-blocks.tsx` ne consulte ni l'un ni l'autre) — posés
    // pour que le type soit habité, jamais pour être affichés.
    uploadedBy: '',
    createdAt: new Date().toISOString(),
    ...(isMemoryOnly(pending) ? MEMORY_ONLY_PREVIEW : {}),
    ...(pending.durationMs === undefined ? {} : { duration: pending.durationMs }),
    ...(shape === undefined ? {} : { width: shape.width, height: shape.height }),
    ...(shape?.thumbHash === undefined ? {} : { thumbHash: shape.thumbHash }),
    ...provenanceOf(pending),
  };
}
