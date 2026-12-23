import * as linkPreviewEndpoints from '@meeshy/shared/api/endpoints/link-preview';
import * as z from 'zod/mini';

import type { DataSource } from './config';
import type { HttpTransport } from './http';

/**
 * L'APERÇU D'UN SITE EXTERNE (#25968) — la passerelle lit la page et rend son
 * image réencodée. `null` : rien de lisible, ou la préférence « Aperçu des
 * liens » est coupée, ou la lecture a échoué — la carte s'en passe. L'adresse vient d'un message : l'appelant ne la demande
 * jamais pour un échange chiffré de bout en bout.
 */
const Served = z.nullable(
  z.object({
    title: z.nullable(z.string()),
    description: z.nullable(z.string()),
    siteName: z.nullable(z.string()),
    /** Un JPEG en base64. */
    image: z.nullable(z.object({ data: z.string(), width: z.number(), height: z.number() })),
  }),
);

export type LinkPreview = NonNullable<z.infer<typeof Served>>;

export async function loadLinkPreview(deps: { readonly source: DataSource; readonly transport: HttpTransport }, url: string): Promise<LinkPreview | null> {
  if (__FIXTURES__ && deps.source === 'fixtures') return null;
  const result = await deps.transport.request<unknown>({ method: 'GET', path: `${linkPreviewEndpoints.root}?${new URLSearchParams({ url }).toString()}` });
  if (!result.ok) return null;
  const served = Served.safeParse(result.data);
  return served.success ? served.data : null;
}
