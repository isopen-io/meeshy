import { KERNEL_KEPT_FOLDER, KERNEL_KEPT_MIME_TYPE, KERNEL_KEPT_NAME, paddedKeptContentSize, type KernelKeptMessageBody } from '@meeshy/shared/types/kernel-kept';
import { kernelContentDigest, kernelPartDigest } from '@meeshy/shared/types/kernel-object';

import { bytesOf, wipe, type Bytes } from './bytes';
import { newClientItemId, partCount, randomKey, readPart } from './kernel-crypto';
import { createKernelProvenance, type KernelProvenance } from './kernel-deposit-provenance';
import type { KernelAddFolder, KernelLinkTarget } from './kernel-kept';
import type { KernelKeptRefusal } from './kernel-kept-gate';
import { optional, type KernelKeptDraft, type KernelManifest } from './kernel-manifest';
import type { KernelCategory } from './kernel-wire';

export type KernelIncomingInput = {
  readonly source: Blob;
  readonly name: string;
  readonly mimeType: string;
  readonly width?: number;
  readonly height?: number;
  readonly durationMs?: number;
  readonly thumbnail?: Bytes;
  /** D'où vient l'élément, scellé dans son manifeste : la passerelle ne le lit jamais. */
  readonly origin?: string;
};

/** Un message FIGÉ (#26055) : un nouvel essai renvoie CE corps, à la même date, sous le même identifiant. */
export type KernelKeptParcel = {
  readonly body: KernelKeptMessageBody;
  readonly keptAtMs: number;
  /** Le portillon, relu dans l'état local juste avant la validation. */
  readonly recheck: () => KernelKeptRefusal | null;
};

/**
 * Ce qu'on range dans le Kernel : la COUTURE des autres portes (panneau d'ajout #23089, publication #24422, appui long
 * #22603), qui remettent des octets et rien d'autre. Son identifiant client et sa DEK naissent ensemble, une fois : un
 * nouvel essai reprend CETTE instance et retrouve l'élément du premier. Un identifiant repris sous une clé neuve rendrait
 * un élément à jamais illisible (audit #23850).
 */
export type KernelIncoming = KernelIncomingInput & {
  readonly category: KernelAddFolder;
  /** Un lien (#26059) : `name` ne sert alors qu'à l'écran, il n'est ni scellé ni envoyé. */
  readonly link?: KernelLinkTarget;
  /** Un message entier : `name` est alors celui de son auteur, pour l'écran. */
  readonly message?: KernelKeptParcel;
  readonly clientItemId: string;
  /** Une copie de la DEK, que l'appelant efface ; `null` une fois l'élément relâché. */
  readonly itemKey: () => Bytes | null;
  /** La DEK quitte la mémoire une fois l'élément CONFIRMÉ, jamais avant : une reprise en a besoin. */
  readonly release: () => void;
  /** Commencé avec le code, ou sans (#25160) : elle suit l'identifiant client, jusque dans une reprise. */
  readonly provenance: KernelProvenance;
};

export function kernelCategoryOf(mimeType: string): KernelCategory {
  const family = mimeType.split('/')[0];
  if (family === 'image') return 'IMAGE';
  if (family === 'video') return 'VIDEO';
  return family === 'audio' ? 'AUDIO' : 'DOCUMENT';
}

function born(input: KernelIncomingInput, category: KernelAddFolder): KernelIncoming {
  let dek: Bytes | null = randomKey();
  return {
    ...input,
    category,
    clientItemId: newClientItemId(),
    itemKey: () => (dek === null ? null : bytesOf(dek)),
    release: () => {
      wipe(dek);
      dek = null;
    },
    provenance: createKernelProvenance(),
  };
}

export const kernelIncoming = (input: KernelIncomingInput): KernelIncoming => born(input, kernelCategoryOf(input.mimeType));

/** Une publication ou une communauté se garde par son lien : son contenu n'est qu'un palier de zéros. */
export const kernelLink = (link: KernelLinkTarget, title: string): KernelIncoming => ({
  ...born({ source: new Blob([new Uint8Array(paddedKeptContentSize(0) ?? 0)]), name: title, mimeType: KERNEL_KEPT_MIME_TYPE }, KERNEL_KEPT_FOLDER),
  link,
});

/** `content` : ses pièces bout à bout, bourrées jusqu'à un palier. */
export const kernelMessage = (message: KernelKeptParcel, content: Blob): KernelIncoming => ({
  ...born({ source: content, name: message.body.author.displayName, mimeType: KERNEL_KEPT_MIME_TYPE }, KERNEL_KEPT_FOLDER),
  message,
});

/** Sa clé est encore en mémoire : le même élément peut repartir. */
export function isHeld(incoming: KernelIncoming): boolean {
  const key = incoming.itemKey();
  wipe(key);
  return key !== null;
}

const linkDraftOf = (link: KernelLinkTarget, keptAtMs: number): KernelKeptDraft => {
  const keptAt = new Date(keptAtMs).toISOString();
  return link.kind === 'post' ? { kind: 'post', body: { keptAt, ref: { postId: link.id, type: link.type } } } : { kind: 'community', body: { keptAt, ref: { communityId: link.id } } };
};

const keptDraftOf = ({ link, message }: KernelIncoming, addedAtMs: number): KernelKeptDraft | null => {
  if (message !== undefined) return { kind: 'message', body: message.body };
  return link === undefined ? null : linkDraftOf(link, addedAtMs);
};

export const manifestOf = (incoming: KernelIncoming, nowMs: number): KernelManifest => {
  const { name, mimeType, source, width, height, durationMs, thumbnail, origin, message } = incoming;
  const addedAtMs = message?.keptAtMs ?? nowMs;
  const kept = keptDraftOf(incoming, addedAtMs);
  return {
    name: kept === null ? name : KERNEL_KEPT_NAME,
    mimeType,
    plainSize: source.size,
    addedAtMs,
    ...optional('width', width),
    ...optional('height', height),
    ...optional('durationMs', durationMs),
    ...optional('thumbnail', thumbnail),
    ...optional('source', origin),
    ...optional('kept', kept),
  };
};

/**
 * L'empreinte de chaque part d'un contenu : la mémoire reste bornée à l'une d'elles. `check` arrête entre deux. Rien n'est
 * retenu d'un essai à l'autre : un fichier de l'appareil peut changer.
 */
export async function partDigestsOf(source: Blob, check: () => void = () => undefined): Promise<readonly Uint8Array[]> {
  const digests: Uint8Array[] = [];
  for (let part = 0; part < partCount(source.size); part += 1) {
    check();
    const plain = await readPart(source, part);
    try {
      digests.push(await kernelPartDigest(plain));
    } finally {
      wipe(plain);
    }
  }
  return digests;
}

export const contentDigestOf = async (source: Blob, check?: () => void): Promise<string> => kernelContentDigest(await partDigestsOf(source, check));
