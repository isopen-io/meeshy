import { apiConfig } from '@/lib/api/config';
import { credentialHeaders, type Credential } from '@/lib/api/http';

import { EXPORT_EXTENSION_BY_MIME } from './export-extensions';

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

/**
 * **AUCUNE PROMESSE REJETÉE NON RATTRAPÉE** (même invariant que
 * `fetchProtectedObjectUrl`, `protected-media.ts`) : chaque issue rend sa
 * propre raison, jamais un `null` muet.
 *
 * `onProgress(null)` — flux SANS `Content-Length` (chunké) : la barre passe
 * en INDÉTERMINÉ, exactement le cas que `media-export.ts:178-181` documente
 * (`createReadStream`, pas de longueur garantie).
 */
export async function downloadFile(params: {
  readonly url: string;
  readonly fallbackMediaId: string;
  readonly deps: DownloadFileDeps;
  readonly signal?: AbortSignal;
  /** `no-store` : le navigateur ne garde aucune copie de ce qui descend. */
  readonly cache?: RequestCache;
  readonly onProgress: (ratio: number | null) => void;
}): Promise<DownloadFileResult> {
  const isOwn = isOwnGateway(params.url, params.deps.base ?? apiConfig.base);
  const credential = params.deps.credential();
  if (isOwn && credential === null) return { status: 'unavailable', reason: 'refused' };

  let response: Response;
  try {
    response = await params.deps.fetchImpl(params.url, {
      ...(isOwn ? { headers: credentialHeaders(credential) } : { credentials: 'omit' as const }),
      ...(params.cache === undefined ? {} : { cache: params.cache }),
      ...(params.signal !== undefined ? { signal: params.signal } : {}),
    });
  } catch {
    if (params.signal?.aborted === true) return { status: 'cancelled' };
    return { status: 'offline' };
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) return { status: 'unavailable', reason: 'refused' };
    return { status: 'unavailable', reason: 'missing' };
  }

  const contentType = response.headers.get('content-type');
  const fileName = fileNameOf({
    contentDisposition: response.headers.get('content-disposition'),
    fallbackMediaId: params.fallbackMediaId,
    mimeType: contentType,
  });
  const contentLengthHeader = response.headers.get('content-length');
  const total = contentLengthHeader === null ? null : Number(contentLengthHeader);

  if (response.body === null || total === null || !Number.isFinite(total) || total <= 0) {
    params.onProgress(null);
    try {
      const blob = await response.blob();
      return { status: 'ready', blob, fileName };
    } catch {
      if (params.signal?.aborted === true) return { status: 'cancelled' };
      return { status: 'unavailable', reason: 'missing' };
    }
  }

  const reader = response.body.getReader();
  /* Une fonction : l'état du signal change PENDANT une lecture, aucun rétrécissement de type ne tient. */
  const isAborted = (): boolean => params.signal?.aborted === true;
  const abortListener = (): void => {
    void reader.cancel().catch(() => {});
  };
  params.signal?.addEventListener('abort', abortListener);
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      if (params.signal?.aborted === true) {
        await reader.cancel().catch(() => {});
        return { status: 'cancelled' };
      }
      const { done, value } = await reader.read();
      /* Annuler ferme le lecteur : sa lecture en attente rend alors `done`, et ce flux TRONQUÉ ne doit pas passer pour un fichier entier (#25141). */
      if (done) {
        if (isAborted()) return { status: 'cancelled' };
        break;
      }
      if (value !== undefined) {
        chunks.push(value);
        received += value.byteLength;
        params.onProgress(Math.min(1, received / total));
      }
    }
  } catch {
    if (params.signal?.aborted === true) return { status: 'cancelled' };
    return { status: 'unavailable', reason: 'missing' };
  } finally {
    params.signal?.removeEventListener('abort', abortListener);
  }

  return {
    status: 'ready',
    blob: contentType === null ? new Blob(chunks as BlobPart[]) : new Blob(chunks as BlobPart[], { type: contentType }),
    fileName,
  };
}
