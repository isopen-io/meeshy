import { bytesOf, wipe, type Bytes } from './bytes';
import { newClientItemId, randomKey } from './kernel-crypto';
import { createKernelProvenance, type KernelProvenance } from './kernel-deposit-provenance';
import type { KernelManifest } from './kernel-manifest';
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

/**
 * Ce qu'on range dans le Kernel : la COUTURE des autres portes (panneau d'ajout #23089, publication #24422, appui long
 * #22603), qui remettent des octets et rien d'autre. Son identifiant client et sa DEK naissent ensemble, une fois : un
 * nouvel essai reprend CETTE instance et retrouve l'élément du premier. Un identifiant repris sous une clé neuve rendrait
 * un élément à jamais illisible (audit #23850).
 */
export type KernelIncoming = KernelIncomingInput & {
  readonly category: KernelCategory;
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

export function kernelIncoming(input: KernelIncomingInput): KernelIncoming {
  let dek: Bytes | null = randomKey();
  return {
    ...input,
    category: kernelCategoryOf(input.mimeType),
    clientItemId: newClientItemId(),
    itemKey: () => (dek === null ? null : bytesOf(dek)),
    release: () => {
      wipe(dek);
      dek = null;
    },
    provenance: createKernelProvenance(),
  };
}

/** Sa clé est encore en mémoire : le même élément peut repartir. */
export function isHeld(incoming: KernelIncoming): boolean {
  const key = incoming.itemKey();
  wipe(key);
  return key !== null;
}

export const manifestOf = ({ name, mimeType, source, width, height, durationMs, thumbnail, origin }: KernelIncoming, addedAtMs: number): KernelManifest => ({
  name,
  mimeType,
  plainSize: source.size,
  addedAtMs,
  ...(width === undefined ? {} : { width }),
  ...(height === undefined ? {} : { height }),
  ...(durationMs === undefined ? {} : { durationMs }),
  ...(thumbnail === undefined ? {} : { thumbnail }),
  ...(origin === undefined ? {} : { source: origin }),
});
