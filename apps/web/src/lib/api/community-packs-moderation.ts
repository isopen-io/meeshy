import * as packsEndpoints from '@meeshy/shared/api/endpoints/packs';
import * as stickerPacksEndpoints from '@meeshy/shared/api/endpoints/sticker-packs';
import type { CommunityAppearanceDomain } from '@meeshy/shared/types/community-appearance-pack';
import type { StickerPackDetail } from '@meeshy/shared/types/sticker-pack';

import { contractDecorItems, type DecorItem } from '@/lib/packs/decor-items';

import { asRecord } from './admin';
import type { ConversationsDeps } from './conversations';
import type { ApiFailure, ApiResult } from './http';
import { listOf } from './packs';
import { decodeShopPack, type ShopPack } from './packs-shop';
import { decodePackDetail } from './sticker-packs';

/**
 * **LE PORT DE LA MODÉRATION DES PACKS COMMUNAUTAIRES** (#12382) — la file et la
 * revue de chaque domaine : stickers, fonds, contours, bannières. La passerelle
 * garde ces routes par `canModerateContent`. Le prix d'un pack d'apparence se
 * fixe ICI, jamais chez son auteur ; sans prix, il est gratuit. Un pack de
 * stickers n'en a pas.
 */
export type CommunityPackDomain = CommunityAppearanceDomain | 'sticker';

export type CommunityPackReview = { readonly decision: 'approve' | 'reject'; readonly note?: string };
export type CommunityAppearanceReview = CommunityPackReview & { readonly price?: number };

type Routes = { readonly pending: string; readonly review: (slug: string) => string; readonly contract: (slug: string) => string };

const APPEARANCE: Readonly<Record<CommunityAppearanceDomain, Routes>> = {
  wallpaper: { pending: packsEndpoints.wallpaperPending, review: packsEndpoints.wallpaperBySlugReview, contract: packsEndpoints.wallpaperBySlugContract },
  'avatar-ring': { pending: packsEndpoints.avatarRingPending, review: packsEndpoints.avatarRingBySlugReview, contract: packsEndpoints.avatarRingBySlugContract },
  banner: { pending: packsEndpoints.bannerPending, review: packsEndpoints.bannerBySlugReview, contract: packsEndpoints.bannerBySlugContract },
};

export const communityPacksPendingQueryKey = (domain: CommunityPackDomain) => ['admin', 'packs', domain, 'pending'] as const;

const DECODE_FAILURE: ApiFailure = { ok: false, status: 0, error: 'Invalid pack', code: 'DECODE' };

const queueOf = <T>(result: ApiResult<unknown>, decode: (raw: unknown) => T | null): ApiResult<readonly T[]> => {
  if (!result.ok) return result;
  return Array.isArray(result.data) ? { ok: true, data: listOf(result.data, decode) } : DECODE_FAILURE;
};

const packOf = <T>(result: ApiResult<unknown>, decode: (raw: unknown) => T | null): ApiResult<T> => {
  if (!result.ok) return result;
  const pack = decode(result.data);
  return pack === null ? DECODE_FAILURE : { ok: true, data: pack };
};

export const loadPending = async (deps: ConversationsDeps, domain: CommunityAppearanceDomain): Promise<ApiResult<readonly ShopPack[]>> =>
  queueOf(await deps.transport.request<unknown>({ method: 'GET', path: APPEARANCE[domain].pending }), decodeShopPack(domain));

export const reviewAppearance = async (
  deps: ConversationsDeps,
  domain: CommunityAppearanceDomain,
  slug: string,
  review: CommunityAppearanceReview,
): Promise<ApiResult<ShopPack>> => packOf(await deps.transport.request<unknown>({ method: 'POST', path: APPEARANCE[domain].review(slug), body: review }), decodeShopPack(domain));

export const loadPendingPacks = async (deps: ConversationsDeps): Promise<ApiResult<readonly StickerPackDetail[]>> =>
  queueOf(await deps.transport.request<unknown>({ method: 'GET', path: stickerPacksEndpoints.pending }), decodePackDetail);

export const reviewPack = async (deps: ConversationsDeps, slug: string, review: CommunityPackReview): Promise<ApiResult<StickerPackDetail>> =>
  packOf(await deps.transport.request<unknown>({ method: 'POST', path: stickerPacksEndpoints.bySlugReview(slug), body: review }), decodePackDetail);

/** Les modèles d'un pack en attente, lus dans le contrat servi au modérateur : on ne tranche pas un dessin sans le voir. */
export async function loadPendingDesigns(deps: ConversationsDeps, domain: CommunityAppearanceDomain, slug: string): Promise<ApiResult<readonly DecorItem[]>> {
  const result = await deps.transport.request<unknown>({ method: 'GET', path: APPEARANCE[domain].contract(slug) });
  if (!result.ok) return result;
  const json = asRecord(result.data)?.contractJson;
  if (typeof json !== 'string') return DECODE_FAILURE;
  try {
    const items = contractDecorItems(domain, slug, JSON.parse(json));
    return items.length === 0 ? DECODE_FAILURE : { ok: true, data: items };
  } catch {
    return DECODE_FAILURE;
  }
}
