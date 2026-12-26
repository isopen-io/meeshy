import { KERNEL_KEPT_FOLDER, KERNEL_KEPT_MIME_TYPE, KERNEL_KEPT_NAME, KERNEL_LIMITS, kernelPartCount, paddedKeptContentSize } from '@meeshy/shared/types/kernel-kept';
import { kernelContentDigest, kernelPartDigest } from '@meeshy/shared/types/kernel-object';

import { bytesOf, wipe, type Bytes } from './bytes';
import { newClientItemId, randomKey } from './kernel-crypto';
import { createKernelProvenance, type KernelProvenance } from './kernel-deposit-provenance';
import type { KernelLinkTarget } from './kernel-kept';
import type { KernelKeptDraft, KernelManifest } from './kernel-manifest';
import type { KernelCategory, KernelFolder } from './kernel-wire';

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

/**
 * Ce qu'on range dans le Kernel : la COUTURE des autres portes (panneau d'ajout #23089, publication #24422, appui long
 * #22603), qui remettent des octets et rien d'autre. Son identifiant client et sa DEK naissent ensemble, une fois : un
 * nouvel essai reprend CETTE instance et retrouve l'élément du premier. Un identifiant repris sous une clé neuve rendrait
 * un élément à jamais illisible (audit #23850).
 */
export type KernelIncoming = KernelIncomingInput & {
  readonly category: KernelFolder;
  /** Un lien (#26059) : `name` ne sert alors qu'à l'écran, il n'est ni scellé ni envoyé. */
  readonly link?: KernelLinkTarget;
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

function born(input: KernelIncomingInput, category: KernelFolder): KernelIncoming {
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

/** Sa clé est encore en mémoire : le même élément peut repartir. */
export function isHeld(incoming: KernelIncoming): boolean {
  const key = incoming.itemKey();
  wipe(key);
  return key !== null;
}

const draftOf = (link: KernelLinkTarget, keptAtMs: number): KernelKeptDraft => {
  const keptAt = new Date(keptAtMs).toISOString();
  return link.kind === 'post' ? { kind: 'post', body: { keptAt, ref: { postId: link.id, type: link.type } } } : { kind: 'community', body: { keptAt, ref: { communityId: link.id } } };
};

export const manifestOf = ({ name, mimeType, source, width, height, durationMs, thumbnail, origin, link }: KernelIncoming, addedAtMs: number): KernelManifest => ({
  name: link === undefined ? name : KERNEL_KEPT_NAME,
  mimeType,
  plainSize: source.size,
  addedAtMs,
  ...(width === undefined ? {} : { width }),
  ...(height === undefined ? {} : { height }),
  ...(durationMs === undefined ? {} : { durationMs }),
  ...(thumbnail === undefined ? {} : { thumbnail }),
  ...(origin === undefined ? {} : { source: origin }),
  ...(link === undefined ? {} : { kept: draftOf(link, addedAtMs) }),
});

/** Un contenu ne change pas : deux fois le même `Blob` ne se relit pas. */
const digested = new WeakMap<Blob, string>();

/** L'empreinte d'un contenu, part après part : la mémoire reste bornée à une part. `check` arrête entre deux. */
export async function contentDigestOf(source: Blob, check: () => void = () => undefined): Promise<string> {
  const known = digested.get(source);
  if (known !== undefined) return known;
  const digests: Uint8Array[] = [];
  for (let part = 0; part < kernelPartCount(source.size); part += 1) {
    check();
    const start = part * KERNEL_LIMITS.plainPartBytes;
    const plain = new Uint8Array(await source.slice(start, start + KERNEL_LIMITS.plainPartBytes).arrayBuffer());
    try {
      digests.push(await kernelPartDigest(plain));
    } finally {
      wipe(plain);
    }
  }
  const digest = await kernelContentDigest(digests);
  digested.set(source, digest);
  return digest;
}
