import { root } from '@meeshy/shared/api/endpoints/link-preview';

import type { DataSource } from './config';
import type { ApiResult, HttpTransport } from './http';

/**
 * L'APERÇU D'UN SITE EXTERNE (#25968) — la passerelle lit la page et rend son
 * image réencodée. `null` : rien de lisible, ou la préférence « Aperçu des
 * liens » est coupée. L'adresse vient d'un message : l'appelant ne la demande
 * jamais pour un échange chiffré de bout en bout.
 */
export type LinkPreview = {
  readonly title: string | null;
  readonly description: string | null;
  readonly siteName: string | null;
  /** Un JPEG en base64. */
  readonly image: { readonly data: string; readonly width: number; readonly height: number } | null;
};

export async function loadLinkPreview(deps: { readonly source: DataSource; readonly transport: HttpTransport }, url: string): Promise<ApiResult<LinkPreview | null>> {
  if (deps.source === 'fixtures') return { ok: true, data: null };
  return deps.transport.request<LinkPreview | null>({ method: 'GET', path: `${root}?${new URLSearchParams({ url }).toString()}` });
}
