import * as attachmentsEndpoints from '@meeshy/shared/api/endpoints/attachments';

import { credentialHeaders, type Credential } from '@/lib/api/http';

/**
 * L'ADRESSE NEUVE D'UN FICHIER SIGNÉ POUR SON LECTEUR (#26838). Elle vaut quelques heures ; un téléchargement se reprend une
 * semaine plus tard. Son refus ne dit donc rien du fichier : la fiche de la pièce, elle, dit s'il existe encore et où il se lit.
 *
 * Seul le chemin change, jamais l'hôte : une fiche ne peut pas envoyer le jeton du compte ailleurs.
 */
export type FreshAddress = { readonly kind: 'fresh'; readonly url: string } | { readonly kind: 'gone' } | { readonly kind: 'unknown' };

const SIGNED = /\/attachments\/signed\/([^/?#]+)\/([^?#]+)/;
const SERVED = /\/attachments\/(?:signed\/[^/"?#]+|file)\/([^"?#]+)/g;
const NOT_THERE = new Set([404, 410]);

const keyOf = (encoded: string): string => {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return encoded;
  }
};

/** `null` : l'adresse n'est pas signée, son refus fait foi. */
export async function freshAddressOf(params: {
  readonly url: string;
  readonly base: string;
  readonly credential: Credential | null;
  readonly fetchImpl: typeof fetch;
  readonly signal?: AbortSignal | undefined;
}): Promise<FreshAddress | null> {
  const signed = SIGNED.exec(params.url);
  const pieceId = signed?.[1]?.split('.')[0];
  if (signed === null || pieceId === undefined || pieceId === '') return null;
  try {
    const response = await params.fetchImpl(`${params.base}${attachmentsEndpoints.byAttachmentIdMetadata(pieceId)}`, {
      headers: credentialHeaders(params.credential),
      cache: 'no-cache',
      ...(params.signal === undefined ? {} : { signal: params.signal }),
    });
    if (NOT_THERE.has(response.status)) return { kind: 'gone' };
    if (!response.ok) return { kind: 'unknown' };
    const sheet = JSON.stringify(await response.json());
    const same = [...sheet.matchAll(SERVED)].find(([, key]) => keyOf(key ?? '') === keyOf(signed[2] ?? ''));
    const url = same === undefined ? params.url : params.url.replace(signed[0], () => same[0]);
    return url === params.url ? { kind: 'gone' } : { kind: 'fresh', url };
  } catch {
    return { kind: 'unknown' };
  }
}
