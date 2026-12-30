import { apiConfig } from '@/lib/api/config';
import { credentialHeaders, type Credential } from '@/lib/api/http';

import { EXPORT_EXTENSION_BY_MIME } from './export-extensions';
import { freshAddressOf } from './fresh-address';
import { fileOf, interruptedDownloads, type InterruptedDownload, type InterruptedDownloads } from './interrupted-downloads';

/**
 * **LE TÉLÉCHARGEMENT D'UN FICHIER PROTÉGÉ, AVEC PROGRESSION** (#7116) —
 * miroir web des DEUX passes d'AVFoundation d'iOS (`StoryPhotoSaveService`,
 * `StoryVideoExportService`) : ici, une seule passe réseau, lue chunk par
 * chunk pour nourrir l'anneau (`lib/stories/save-progress.ts`).
 *
 * **UNE BALISE `<a href>` N'ENVOIE AUCUN `Authorization`** — même défaut que
 * `protected-media.ts` (#7015) : le téléchargement passe par `fetch` +
 * `credentialHeaders(credential)`, jamais par une URL nue.
 *
 * Le nom de repli lit `EXPORT_EXTENSION_BY_MIME` (`export-extensions.ts`),
 * le miroir de la carte serveur — la MÊME que celle qui décide d'offrir le
 * geste, jamais une seconde copie.
 */
const CONTENT_DISPOSITION_FILENAME = /filename="([^"]+)"/i;

/** Le nom de fichier — celui que la passerelle a nommé
 * (`Content-Disposition`, `media-export.ts:181`), ou un repli composé depuis
 * l'identifiant du média et son type — jamais un nom opaque de blob. */
export function fileNameOf(params: {
  readonly contentDisposition: string | null;
  readonly fallbackMediaId: string;
  readonly mimeType: string | null;
}): string {
  const match = params.contentDisposition === null ? null : CONTENT_DISPOSITION_FILENAME.exec(params.contentDisposition);
  if (match?.[1] !== undefined) return match[1];
  const essence = params.mimeType?.split(';')[0]?.trim().toLowerCase();
  const ext = essence === undefined ? undefined : EXPORT_EXTENSION_BY_MIME[essence];
  return `meeshy-${params.fallbackMediaId}${ext ?? ''}`;
}

export type DownloadFileResult =
  | { readonly status: 'ready'; readonly blob: Blob; readonly fileName: string }
  | { readonly status: 'unavailable'; readonly reason: 'refused' | 'missing' }
  | { readonly status: 'offline' }
  | { readonly status: 'cancelled' };

export type DownloadFileDeps = {
  readonly fetchImpl: typeof fetch;
  readonly credential: () => Credential | null;
  /** L'origine de la passerelle ; celle du déploiement par défaut. */
  readonly base?: string;
  /** Où attendent les octets d'un téléchargement coupé (#26838) ; ceux du compte par défaut. */
  readonly interrupted?: InterruptedDownloads;
  readonly now?: () => number;
};

/** L'origine d'une page quand la passerelle est derrière son mandataire (`base` vide) : seule une adresse relative y est la nôtre. */
const SAME_PAGE = 'https://meeshy.invalid';

/**
 * L'ADRESSE EST-ELLE CELLE DE NOTRE PASSERELLE ? Un serveur, un lien ou un ancien enregistrement peut nommer n'importe quel
 * hôte : le jeton du compte ne part que vers le nôtre, schéma et port compris. Le magasin statique est public et s'en passe.
 */
export function isOwnGateway(url: string, base: string): boolean {
  try {
    const own = new URL(base === '' ? SAME_PAGE : base).origin;
    return new URL(url, own).origin === own;
  } catch {
    return false;
  }
}

/** Les octets rangés d'un coup : assez pour ne pas écrire à chaque paquet, assez peu pour qu'une page fermée n'en perde guère. */
export const KEPT_PART_BYTES = 1024 * 1024;
/** En deçà, un téléchargement qui aboutit n'écrit rien : une page fermée n'en perd que ces deux secondes. */
export const KEPT_AFTER_MS = 2000;

const STRONG_ETAG = /^"[^"]+"$/;
const NOT_KEPT = /(?:^|,)\s*no-(?:store|cache)\s*(?:[,=]|$)/i;
/** Rappelé, expiré, ou plage sans objet : ce qu'on gardait du fichier ne sert plus. */
const GONE = new Set([404, 410, 416]);
const NOT_FOUND = new Set([404, 410]);

const lengthOf = (response: Response): number | null => {
  const raw = response.headers.get('content-length');
  const value = raw === null ? Number.NaN : Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
};

/** Le validateur qui permettra de demander la suite, ou `null` : `ETag` absent ou faible, longueur inconnue, garde interdite. */
function validatorOf(response: Response, total: number | null): string | null {
  const etag = response.headers.get('etag');
  if (total === null || etag === null || !STRONG_ETAG.test(etag)) return null;
  return NOT_KEPT.test(response.headers.get('cache-control') ?? '') ? null : etag;
}

/**
 * La `206` commence-t-elle où l'on s'était arrêté ? `Content-Range` n'est pas lisible d'une autre origine : la longueur, qui l'est
 * toujours, le dit aussi bien, puisque la suite va jusqu'au bout.
 */
function continues(response: Response, kept: InterruptedDownload, offset: number): boolean {
  const range = response.headers.get('content-range');
  const etag = response.headers.get('etag');
  const starts = range === null || range.trim().toLowerCase().startsWith(`bytes ${offset}-`);
  return starts && (etag === null || etag === kept.validator) && lengthOf(response) === kept.total - offset;
}

/** Les octets déjà là, sortis de la base AVANT qu'on l'efface ; `null` si l'appareil ne les rend plus. */
const headOf = (kept: InterruptedDownload, offset: number): Promise<ArrayBuffer | null> =>
  new Blob([...kept.parts]).slice(0, offset).arrayBuffer().catch(() => null);

/** Lit le flux jusqu'au bout : `cancelled` dès que le signal tombe, `cut` si le réseau lâche. */
async function drain(body: ReadableStream<Uint8Array>, signal: AbortSignal | undefined, onChunk: (chunk: Uint8Array) => void): Promise<'whole' | 'cancelled' | 'cut'> {
  const reader = body.getReader();
  /* Une fonction : l'état du signal change PENDANT une lecture, aucun rétrécissement de type ne tient. */
  const isAborted = (): boolean => signal?.aborted === true;
  const abortListener = (): void => {
    void reader.cancel().catch(() => {});
  };
  signal?.addEventListener('abort', abortListener);
  try {
    for (;;) {
      if (isAborted()) {
        await reader.cancel().catch(() => {});
        return 'cancelled';
      }
      const { done, value } = await reader.read();
      /* Annuler ferme le lecteur : sa lecture en attente rend alors `done`, et ce flux TRONQUÉ ne doit pas passer pour un fichier entier (#25141). */
      if (done) return isAborted() ? 'cancelled' : 'whole';
      if (value !== undefined) onChunk(value);
    }
  } catch {
    return isAborted() ? 'cancelled' : 'cut';
  } finally {
    signal?.removeEventListener('abort', abortListener);
  }
}

/** Range au fil de l'eau ce qui descend, à la suite de ce qui était déjà là. */
function keeperOf(params: {
  readonly store: InterruptedDownloads;
  readonly url: string;
  readonly validator: string;
  readonly total: number;
  readonly kept: InterruptedDownload | null;
  readonly mediaId: string;
  readonly now: () => number;
}) {
  const { store, url, validator, total, kept, mediaId, now } = params;
  const startedAt = now();
  let index = kept?.parts.length ?? 0;
  let start = kept?.bytes ?? 0;
  let pending: Uint8Array[] = [];
  let size = 0;
  let writes: Promise<void> = Promise.resolve();
  const flush = (): void => {
    if (size === 0) return;
    const part = { validator, total, index, start, blob: new Blob(pending as BlobPart[]), mediaId };
    writes = writes.then(() => store.append(url, part));
    index += 1;
    start += size;
    pending = [];
    size = 0;
  };
  return {
    take: (chunk: Uint8Array): void => {
      pending = [...pending, chunk];
      size += chunk.byteLength;
      if (size >= KEPT_PART_BYTES && now() - startedAt >= KEPT_AFTER_MS) flush();
    },
    interrupted: async (): Promise<void> => {
      flush();
      await writes;
      await store.trim(url);
    },
    completed: async (): Promise<void> => {
      await writes;
      if (index > 0) await store.forget(url);
    },
  };
}

/** Les fichiers en cours, leur ménage compris : le second à demander le même descend sans rien garder, plutôt que d'écrire à deux. */
const keeping = new Set<string>();

/**
 * **AUCUNE PROMESSE REJETÉE NON RATTRAPÉE** (même invariant que
 * `fetchProtectedObjectUrl`, `protected-media.ts`) : chaque issue rend sa
 * propre raison, jamais un `null` muet.
 *
 * `onProgress(null)` — flux SANS `Content-Length` (chunké) : la barre passe
 * en INDÉTERMINÉ, exactement le cas que `media-export.ts:178-181` documente
 * (`createReadStream`, pas de longueur garantie).
 *
 * **UNE COUPURE NE PERD RIEN** (#26838) : les octets reçus attendent dans
 * `interrupted-downloads.ts`, et l'appel suivant ne demande que la suite, sous
 * l'`ETag` reçu au départ. Fichier changé : le serveur le rend entier, et l'on
 * repart de zéro. Une adresse signée échue se renouvelle (`fresh-address.ts`) :
 * le début ne part que si la pièce n'existe plus. Seule notre passerelle en profite : `If-Range` demande un
 * accord CORS qu'une autre origine peut refuser.
 */
export async function downloadFile(params: DownloadFileParams): Promise<DownloadFileResult> {
  const isOwn = isOwnGateway(params.url, params.deps.base ?? apiConfig.base);
  const store = !isOwn || params.cache === 'no-store' || keeping.has(fileOf(params.url)) ? null : (params.deps.interrupted ?? interruptedDownloads());
  if (store === null) return transfer(params, isOwn, null, () => undefined);
  keeping.add(fileOf(params.url));
  let tidying: Promise<void> = Promise.resolve();
  try {
    return await transfer(params, isOwn, store, (work) => (tidying = work));
  } finally {
    const release = (): boolean => keeping.delete(fileOf(params.url));
    void tidying.then(release, release);
  }
}

type DownloadFileParams = {
  readonly url: string;
  readonly fallbackMediaId: string;
  readonly deps: DownloadFileDeps;
  readonly signal?: AbortSignal;
  /** `no-store` : le navigateur ne garde aucune copie de ce qui descend. */
  readonly cache?: RequestCache;
  readonly onProgress: (ratio: number | null) => void;
  /** L'adresse vient d'être renouvelée : un second refus fait foi. */
  readonly isRenewed?: boolean;
};

/** `tidy` reçoit le ménage d'un fichier arrivé entier : la livraison ne l'attend pas. */
async function transfer(params: DownloadFileParams, isOwn: boolean, store: InterruptedDownloads | null, tidy: (work: Promise<void>) => void): Promise<DownloadFileResult> {
  const credential = params.deps.credential();
  if (isOwn && credential === null) return { status: 'unavailable', reason: 'refused' };

  await store?.trim(params.url);
  const kept = store === null ? null : await store.read(params.url);
  /* Un début déjà entier redemande son dernier octet : le serveur confirme que le fichier existe encore. */
  const offset = kept === null ? 0 : Math.min(kept.bytes, kept.total - 1);
  if (kept !== null) params.onProgress(offset / kept.total);

  let response: Response;
  try {
    response = await params.deps.fetchImpl(params.url, {
      ...(isOwn
        ? { headers: { ...credentialHeaders(credential), ...(kept === null ? {} : { Range: `bytes=${offset}-`, 'If-Range': kept.validator }) } }
        : { credentials: 'omit' as const }),
      ...(params.cache === undefined ? {} : { cache: params.cache }),
      ...(params.signal !== undefined ? { signal: params.signal } : {}),
    });
  } catch {
    if (params.signal?.aborted === true) return { status: 'cancelled' };
    return { status: 'offline' };
  }

  if (!response.ok) {
    const fresh =
      isOwn && params.isRenewed !== true && NOT_FOUND.has(response.status)
        ? await freshAddressOf({ url: params.url, base: params.deps.base ?? apiConfig.base, credential, fetchImpl: params.deps.fetchImpl, signal: params.signal })
        : null;
    if (fresh?.kind === 'fresh') return transfer({ ...params, url: fresh.url, isRenewed: true }, isOwn, store, tidy);
    if (fresh?.kind === 'unknown') return { status: params.signal?.aborted === true ? 'cancelled' : 'offline' };
    if (kept !== null && GONE.has(response.status)) await store?.forget(params.url);
    if (response.status === 401 || response.status === 403) return { status: 'unavailable', reason: 'refused' };
    return { status: 'unavailable', reason: 'missing' };
  }

  const contentType = response.headers.get('content-type');
  const fileName = fileNameOf({
    contentDisposition: response.headers.get('content-disposition'),
    fallbackMediaId: params.fallbackMediaId,
    mimeType: contentType,
  });
  const resumed = kept !== null && response.status === 206 && continues(response, kept, offset) ? kept : null;
  const head = resumed === null ? null : await headOf(resumed, offset);
  const total = resumed?.total ?? lengthOf(response);
  const validator = validatorOf(response, total);
  /* Fichier changé, suite inattendue, ou garde désormais interdite : ce qu'on tenait part. */
  if (kept !== null && (head === null || validator === null)) await store?.forget(params.url);
  if (response.status === 206 && head === null) {
    await response.body?.cancel().catch(() => undefined);
    return { status: 'unavailable', reason: 'missing' };
  }
  const keeper =
    store === null || total === null || validator === null
      ? null
      : keeperOf({ store, url: params.url, validator, total, kept: resumed, mediaId: params.fallbackMediaId, now: params.deps.now ?? Date.now });

  if (response.body === null || total === null) {
    params.onProgress(null);
    try {
      const blob = await response.blob();
      return { status: 'ready', blob, fileName };
    } catch {
      if (params.signal?.aborted === true) return { status: 'cancelled' };
      return { status: 'unavailable', reason: 'missing' };
    }
  }

  const chunks: Uint8Array[] = [];
  let received = head === null ? 0 : offset;
  const end = await drain(response.body, params.signal, (chunk) => {
    chunks.push(chunk);
    keeper?.take(chunk);
    received += chunk.byteLength;
    params.onProgress(Math.min(1, received / total));
  });
  if (end !== 'whole' || received < total) {
    await keeper?.interrupted();
    return end === 'cancelled' ? { status: 'cancelled' } : { status: 'unavailable', reason: 'missing' };
  }

  if (keeper !== null) tidy(keeper.completed());
  const parts = [...(head === null ? [] : [head]), ...(chunks as BlobPart[])];
  return { status: 'ready', blob: contentType === null ? new Blob(parts) : new Blob(parts, { type: contentType }), fileName };
}
