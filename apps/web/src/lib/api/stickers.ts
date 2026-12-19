import * as z from 'zod/mini';

import {
  STICKER_MIME_TYPES,
  STICKER_ORIGINS,
  type StickerDefinition,
  type StickerOrigin,
} from '@meeshy/shared/types/sticker-definition';
import { parseStickerSemantics, type StickerSemantics } from '@meeshy/shared/types/sticker-copy';
import * as meEndpoints from '@meeshy/shared/api/endpoints/me';

import type { ConversationsDeps } from './conversations';
import type { ApiResult } from './http';

/**
 * **LE PORT DE « MES STICKERS »** (#7938) — `me.stickers`
 * (`services/gateway/src/routes/me/stickers.ts`). La DÉFINITION servie est
 * celle de `@meeshy/shared/types/sticker-definition` ; ce port la décode
 * (`zod/mini`) et n'en invente aucune seconde forme.
 *
 * La clé vit sous `['me']` : une déconnexion qui vide la famille vide aussi
 * la bibliothèque, et aucune autre personne ne la modifie — l'écran l'écrit
 * au geste (création, retrait), le réseau confirme.
 */

/** Réexport de `realtime-catch-up-keys.ts` (#20438), d'où `CATCH_UP_FAMILIES`
 * la nomme : `library-sync.ts` APPLIQUE la charge au cache, et ce qu'on
 * applique est ce qu'une coupure fait perdre. */
export { STICKERS_QUERY_KEY } from './realtime-catch-up-keys';

/** Cinq minutes : seul le porteur modifie sa bibliothèque, et il le fait depuis
 * l'écran qui écrit déjà le cache au geste. */
export const STICKERS_STALE_TIME = 5 * 60 * 1000;

const WireSticker = z.object({
  id: z.string(),
  name: z.optional(z.nullable(z.string())),
  origin: z.enum(STICKER_ORIGINS),
  mimeType: z.enum(STICKER_MIME_TYPES),
  fileUrl: z.string(),
  width: z.number(),
  height: z.number(),
  sizeBytes: z.number(),
  animated: z.boolean(),
  createdAt: z.string(),
  lastUsedAt: z.string(),
  semantics: z.optional(z.unknown()),
});

/** Une ligne malformée tombe SEULE — la bibliothèque reste lisible. */
export function decodeSticker(raw: unknown): StickerDefinition | null {
  const parsed = WireSticker.safeParse(raw);
  if (!parsed.success) return null;
  const { semantics: rawSemantics, ...rest } = parsed.data;
  const semantics = parseStickerSemantics(rawSemantics);
  return { ...rest, name: rest.name ?? null, ...(semantics === null ? {} : { semantics }) };
}

let fixtureStickers: readonly StickerDefinition[] = [];

/** TÉMOIN SEUL — même discipline que `resetSentMessagesForTests`. */
export function resetFixtureStickersForTests(): void {
  fixtureStickers = [];
}

export async function loadMyStickers(
  deps: ConversationsDeps & { readonly signal?: AbortSignal },
): Promise<ApiResult<readonly StickerDefinition[]>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: fixtureStickers };
  const result = await deps.transport.request<unknown>({
    method: 'GET',
    path: meEndpoints.stickers,
    ...(deps.signal === undefined ? {} : { signal: deps.signal }),
  });
  if (!result.ok) return result;
  const stickers = (Array.isArray(result.data) ? result.data : []).flatMap((raw) => {
    const sticker = decodeSticker(raw);
    return sticker === null ? [] : [sticker];
  });
  return { ok: true, data: stickers };
}

/** Un sticker se crée en une requête : l'image SOURCE part telle que le client
 * l'a préparée (`lib/stickers/prepare.ts`), la passerelle la normalise. */
const CREATE_TIMEOUT_MS = 60_000;

export async function createSticker(
  deps: ConversationsDeps,
  params: {
    readonly file: Blob;
    readonly origin: StickerOrigin;
    readonly name?: string;
    /** Ce que le sticker VEUT DIRE (#22809) — gardé par la passerelle, relu par la recherche. */
    readonly semantics?: StickerSemantics;
  },
): Promise<ApiResult<StickerDefinition>> {
  if (__FIXTURES__ && deps.source === 'fixtures') {
    const now = new Date().toISOString();
    const sticker: StickerDefinition = {
      id: `fixture-sticker-${fixtureStickers.length + 1}`,
      name: params.name ?? null,
      origin: params.origin,
      mimeType: params.file.type === 'image/gif' ? 'image/gif' : 'image/png',
      fileUrl: URL.createObjectURL(params.file),
      width: 512,
      height: 512,
      sizeBytes: params.file.size,
      animated: false,
      createdAt: now,
      lastUsedAt: now,
      ...(params.semantics === undefined ? {} : { semantics: params.semantics }),
    };
    fixtureStickers = [sticker, ...fixtureStickers];
    return { ok: true, data: sticker };
  }
  const form = new FormData();
  form.append('origin', params.origin);
  if (params.name !== undefined && params.name.trim() !== '') form.append('name', params.name);
  if (params.semantics !== undefined) form.append('semantics', JSON.stringify(params.semantics));
  form.append('file', params.file, params.file instanceof File ? params.file.name : 'sticker');
  const result = await deps.transport.request<unknown>({
    method: 'POST',
    path: meEndpoints.stickers,
    body: form,
    timeoutMs: CREATE_TIMEOUT_MS,
  });
  if (!result.ok) return result;
  const sticker = decodeSticker(result.data);
  return sticker === null ? { ok: false, status: 0, error: 'Invalid sticker', code: 'DECODE' } : { ok: true, data: sticker };
}

export async function deleteSticker(deps: ConversationsDeps, stickerId: string): Promise<ApiResult<unknown>> {
  if (__FIXTURES__ && deps.source === 'fixtures') {
    fixtureStickers = fixtureStickers.filter((s) => s.id !== stickerId);
    return { ok: true, data: { id: stickerId, removed: true } };
  }
  return deps.transport.request<unknown>({ method: 'DELETE', path: meEndpoints.stickersByStickerId(stickerId) });
}

export async function markStickerUsed(deps: ConversationsDeps, stickerId: string): Promise<ApiResult<unknown>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: null };
  return deps.transport.request<unknown>({ method: 'POST', path: meEndpoints.stickersByStickerIdUse(stickerId) });
}

/** La bibliothèque réordonnée À L'INSTANT du geste : le sticker utilisé passe
 * en tête, les autres gardent leur ordre. Pure — l'écran l'applique au cache. */
export function withStickerFirst(
  list: readonly StickerDefinition[],
  sticker: StickerDefinition,
): readonly StickerDefinition[] {
  return [sticker, ...list.filter((s) => s.id !== sticker.id)];
}
