import * as z from 'zod/mini';

import {
  BUILTIN_STICKER_PACKS,
  CLOSED_STICKER_PACK_SUBMISSION_RULES,
  STICKER_KINDS,
  STICKER_PACK_AUTHOR_MEESHY,
  STICKER_PACK_STATUSES,
  STICKER_TEXT_ALIGNS,
  STICKER_TEXT_WEIGHTS,
  type StickerPackDetail,
  type StickerPackManifest,
  type StickerPackSubmissionRules,
  type StickerPackSummary,
} from '@meeshy/shared/types/sticker-pack';
import * as packsEndpoints from '@meeshy/shared/api/endpoints/packs';
import * as stickerPacksEndpoints from '@meeshy/shared/api/endpoints/sticker-packs';
import { isStickerPackAssetRef } from '@meeshy/shared/types/sticker-pack-asset';
import { parseStickerPackAliases, type StickerPackAliases } from '@meeshy/shared/types/sticker-pack-aliases';

import { unwrap } from './client';
import type { ConversationsDeps } from './conversations';
import type { ApiResult } from './http';
import { packQueryKeys } from './pack-query-keys';
import { decodePackNames, listOf, loadCatalogueOf, loadDetailOf, loadInstalledOf, setInstalledOf, type PackPort } from './packs';

/**
 * **LE PORT DES PACKS DE STICKERS** (#9141) — `stickerPacks`
 * (`services/gateway/src/routes/sticker-packs.ts`). Les formes servies sont
 * celles de `@meeshy/shared/types/sticker-pack` ; ce port les décode
 * (`zod/mini`) et n'en invente aucune seconde.
 *
 * Les packs INSTALLÉS se lisent cache d'abord : tant que le réseau n'a pas
 * répondu, la feuille montre les packs intégrés installés par défaut
 * (`DEFAULT_INSTALLED_PACKS`) — jamais une feuille vide qui attend.
 */

const STICKER_KEYS = packQueryKeys('sticker');
export const INSTALLED_PACKS_QUERY_KEY = STICKER_KEYS.installed;
export const PACK_CATALOGUE_QUERY_KEY = STICKER_KEYS.catalogue;
export const PACK_SUBMISSIONS_QUERY_KEY = ['me', 'sticker-packs', 'submissions'] as const;
export const PACK_SUBMISSION_RULES_QUERY_KEY = ['me', 'sticker-packs', 'submission-rules'] as const;
export const packQueryKey = STICKER_KEYS.detail;

/** Cinq minutes : l'utilisateur change ses packs depuis l'écran qui écrit déjà le cache au geste. */
export const PACKS_STALE_TIME = 5 * 60 * 1000;

const WireZone = z.object({
  slot: z.string(),
  label: z.string(),
  box: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }),
  defaultText: z.string(),
  maxLength: z.number(),
  maxLines: z.number(),
  minFontSize: z.number(),
  maxFontSize: z.number(),
  color: z.string(),
  weight: z.enum(STICKER_TEXT_WEIGHTS),
  align: z.enum(STICKER_TEXT_ALIGNS),
});

const WireItem = z.object({
  key: z.string(),
  title: z.string(),
  emoji: z.string(),
  kind: z.enum(STICKER_KINDS),
  mimeType: z.string(),
  fileUrl: z.string(),
  width: z.number(),
  height: z.number(),
  zones: z.optional(z.array(WireZone)),
  asset: z.optional(z.unknown()),
});

const WireSummary = z.object({
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  author: z.string(),
  builtin: z.boolean(),
  status: z.enum(STICKER_PACK_STATUSES),
  itemCount: z.number(),
  kinds: z.array(z.enum(STICKER_KINDS)),
  coverUrl: z.optional(z.nullable(z.string())),
  installed: z.boolean(),
  installCount: z.number(),
  price: z.optional(z.nullable(z.number())),
  owned: z.optional(z.boolean()),
  names: z.optional(z.record(z.string(), z.unknown())),
  cover: z.optional(z.unknown()),
});

const WireDetail = z.extend(WireSummary, {
  items: z.optional(z.array(WireItem)),
  reviewNote: z.optional(z.nullable(z.string())),
});

type WireSummaryData = z.infer<typeof WireSummary>;

/**
 * `price`, `owned`, `names` et `cover` sont additifs : absents du fil, ils restent absents du résumé (jamais `undefined` posé).
 * `cover` et `asset` (#10188) : une référence malformée tombe seule, et le fichier garde son ancien chemin.
 */
const summaryOf = ({ price, owned, names, coverUrl, cover, ...rest }: WireSummaryData): StickerPackSummary => ({
  ...rest,
  coverUrl: coverUrl ?? null,
  ...(isStickerPackAssetRef(cover) ? { cover } : {}),
  ...(price === undefined ? {} : { price }),
  ...(owned === undefined ? {} : { owned }),
  ...(names === undefined ? {} : { names: decodePackNames(names) }),
});

export function decodePackSummary(raw: unknown): StickerPackSummary | null {
  const parsed = WireSummary.safeParse(raw);
  return parsed.success ? summaryOf(parsed.data) : null;
}

/** Un pack malformé tombe SEUL ; un sticker malformé aussi, le pack reste. */
export function decodePackDetail(raw: unknown): StickerPackDetail | null {
  const parsed = WireDetail.safeParse(raw);
  if (!parsed.success) return null;
  const { reviewNote, items, ...wire } = parsed.data;
  return {
    ...summaryOf(wire),
    items: (items ?? []).map(({ asset, ...item }) => ({ ...item, zones: item.zones ?? [], ...(isStickerPackAssetRef(asset) ? { asset } : {}) })),
    ...(reviewNote !== undefined ? { reviewNote } : {}),
  };
}

/**
 * Un pack tel que LA BOUTIQUE le montre (#26352) : le résumé d'un pack de
 * stickers, et ce que la vitrine unique en dit de plus. Les deux champs sont
 * additifs — absents d'un ancien serveur et d'un cache écrit avant ce lot.
 */
export type StickerShopPack = StickerPackSummary & {
  /** `false` : pack inclus, que le serveur refuse de retirer. Absent : un intégré est inclus, les autres se retirent. */
  readonly removable?: boolean;
  /**
   * Un pack officiel VERSIONNÉ (#23246). Son contenu vit dans le manifeste de sa version, jamais dans
   * `GET /sticker-packs/installed` : installé, il n'a pas d'onglet à remplir dans la feuille (#23221).
   */
  readonly origin?: 'official';
};

const WireShopExtras = z.object({ removable: z.optional(z.boolean()), origin: z.optional(z.string()) });

export function decodeStickerShopPack(raw: unknown): StickerShopPack | null {
  const pack = decodePackSummary(raw);
  if (pack === null) return null;
  const extras = WireShopExtras.safeParse(raw);
  if (!extras.success) return pack;
  const { removable, origin } = extras.data;
  return { ...pack, ...(removable === undefined ? {} : { removable }), ...(origin === 'official' ? { origin } : {}) };
}

/** Le domaine `sticker` du port générique — adresses `/sticker-packs` et formes inchangées à l'octet. */
export const stickerPackPort: PackPort<StickerPackSummary, StickerPackDetail, StickerPackDetail> = {
  catalogue: stickerPacksEndpoints.root,
  installed: stickerPacksEndpoints.installed,
  bySlug: stickerPacksEndpoints.bySlug,
  install: stickerPacksEndpoints.bySlugInstall,
  decodeSummary: decodePackSummary,
  decodeInstalled: decodePackDetail,
  decodeDetail: decodePackDetail,
  absentMeansEmpty: false,
};

/** Un pack intégré, tel que le serveur le servirait — ses stickers, le client les dessine ; ses sept langues, le catalogue partagé les porte (#10189). */
export const builtinPackDetail = (slug: string, installed: boolean): StickerPackDetail | null => {
  const pack = BUILTIN_STICKER_PACKS.find((candidate) => candidate.slug === slug);
  if (pack === undefined) return null;
  return {
    slug: pack.slug,
    name: pack.name,
    description: pack.description,
    names: pack.names,
    author: STICKER_PACK_AUTHOR_MEESHY,
    builtin: true,
    status: 'approved',
    itemCount: 0,
    kinds: pack.kinds,
    coverUrl: null,
    installed,
    installCount: 0,
    items: [],
  };
};

/** Ce que la feuille montre avant la première réponse : les packs intégrés installés par défaut. */
export const DEFAULT_INSTALLED_PACKS: readonly StickerPackDetail[] = BUILTIN_STICKER_PACKS.filter((pack) => pack.installedByDefault).flatMap((pack) => {
  const detail = builtinPackDetail(pack.slug, true);
  return detail === null ? [] : [detail];
});

let fixtureChoices = new Map<string, boolean>();
let fixtureSubmissions: readonly StickerPackDetail[] = [];

/** TÉMOIN SEUL — même discipline que `resetFixtureStickersForTests`. */
export function resetFixturePacksForTests(): void {
  fixtureChoices = new Map();
  fixtureSubmissions = [];
}

const fixtureInstalled = (slug: string): boolean =>
  fixtureChoices.get(slug) ?? BUILTIN_STICKER_PACKS.find((pack) => pack.slug === slug)?.installedByDefault ?? false;

type Deps = ConversationsDeps & { readonly signal?: AbortSignal };
const signalOf = (deps: Deps) => (deps.signal === undefined ? {} : { signal: deps.signal });

export async function loadInstalledPacks(deps: Deps): Promise<ApiResult<readonly StickerPackDetail[]>> {
  if (__FIXTURES__ && deps.source === 'fixtures') {
    return { ok: true, data: BUILTIN_STICKER_PACKS.flatMap((pack) => (fixtureInstalled(pack.slug) ? [builtinPackDetail(pack.slug, true)!] : [])) };
  }
  return loadInstalledOf(stickerPackPort, deps);
}

export async function loadPackCatalogue(deps: Deps): Promise<ApiResult<readonly StickerPackSummary[]>> {
  if (__FIXTURES__ && deps.source === 'fixtures') {
    return { ok: true, data: BUILTIN_STICKER_PACKS.map((pack) => builtinPackDetail(pack.slug, fixtureInstalled(pack.slug))!) };
  }
  return loadCatalogueOf(stickerPackPort, deps);
}

const WireShop = z.object({ domains: z.array(z.object({ domain: z.string(), packs: z.array(z.unknown()) })) });

/** Le rayon `sticker` de la vitrine unique — la même adresse que `loadShop` filtrée sur ce domaine. */
const STICKER_SHOP_PATH = `${packsEndpoints.shop}?domains=sticker`;

/**
 * **LA BOUTIQUE DE STICKERS** (#26352) — le catalogue Meeshy complet : les
 * intégrés, les packs officiels versionnés et ceux des tiers, tels que la
 * vitrine unique les sert (`GET /packs/shop`, rayon `sticker`). La boutique
 * historique (`GET /sticker-packs`, figée à l'octet) ne sert jamais les
 * officiels : elle n'est relue que face à un serveur qui ne connaît pas la
 * vitrine (404). Une panne reste une panne, jamais une boutique vide.
 */
export async function loadStickerShop(deps: Deps): Promise<ApiResult<readonly StickerShopPack[]>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return loadPackCatalogue(deps);
  const result = await deps.transport.request<unknown>({ method: 'GET', path: STICKER_SHOP_PATH, ...signalOf(deps) });
  if (!result.ok) return result.status === 404 ? loadPackCatalogue(deps) : result;
  const shop = WireShop.safeParse(result.data);
  if (!shop.success) return { ok: false, status: 0, error: 'Invalid sticker shop', code: 'DECODE' };
  return { ok: true, data: shop.data.domains.filter((entry) => entry.domain === 'sticker').flatMap((entry) => listOf(entry.packs, decodeStickerShopPack)) };
}

export async function loadPack(deps: Deps, slug: string): Promise<ApiResult<StickerPackDetail>> {
  if (__FIXTURES__ && deps.source === 'fixtures') {
    const known = fixtureSubmissions.find((pack) => pack.slug === slug) ?? builtinPackDetail(slug, fixtureInstalled(slug));
    return known === null || known === undefined ? { ok: false, status: 404, error: 'Not found', code: 'STICKER_PACK_NOT_FOUND' } : { ok: true, data: known };
  }
  return loadDetailOf(stickerPackPort, deps, slug);
}

export async function setPackInstalled(deps: ConversationsDeps, slug: string, installed: boolean): Promise<ApiResult<StickerPackSummary>> {
  if (__FIXTURES__ && deps.source === 'fixtures') {
    fixtureChoices = new Map([...fixtureChoices, [slug, installed]]);
    const pack = builtinPackDetail(slug, installed);
    return pack === null ? { ok: false, status: 404, error: 'Not found' } : { ok: true, data: pack };
  }
  return setInstalledOf(stickerPackPort, deps, slug, installed);
}

export async function loadMySubmissions(deps: Deps): Promise<ApiResult<readonly StickerPackDetail[]>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: fixtureSubmissions };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: stickerPacksEndpoints.submissions, ...signalOf(deps) });
  return result.ok ? { ok: true, data: listOf(result.data, decodePackDetail) } : result;
}

const WireSubmissionRules = z.object({ films: z.boolean(), combinations: z.boolean() });

/**
 * Ce que le dépôt admet aujourd'hui (#22860) : films, combinaisons. Une passerelle qui ne connaît pas l'adresse
 * ou une réponse illisible ferment TOUT ; tout autre refus ÉCHOUE, donc se relit (#26657), et l'éditeur reste fermé
 * sans règles : il n'offre jamais un contrôle sur une supposition.
 */
export async function loadSubmissionRules(deps: Deps): Promise<StickerPackSubmissionRules> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { films: true, combinations: true };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: stickerPacksEndpoints.submissionsRules, ...signalOf(deps) });
  if (!result.ok && result.status === 404) return CLOSED_STICKER_PACK_SUBMISSION_RULES;
  const parsed = WireSubmissionRules.safeParse(unwrap(result));
  return parsed.success ? parsed.data : CLOSED_STICKER_PACK_SUBMISSION_RULES;
}

/**
 * La table d'alias des stickers (#23999) : un ancien pack → ses successeurs, un ancien id → `<pack>/<clé>`. Une
 * passerelle d'avant le découpage, un réseau absent ou une réponse illisible rendent `null` : rien ne se traduit.
 */
export async function loadStickerAliases(deps: Deps): Promise<StickerPackAliases | null> {
  if (__FIXTURES__ && deps.source === 'fixtures') return null;
  const result = await deps.transport.request<unknown>({ method: 'GET', path: stickerPacksEndpoints.aliases, ...signalOf(deps) });
  return result.ok ? parseStickerPackAliases(result.data) : null;
}

/** Une proposition pèse ses images : on laisse au réseau le temps de les monter. */
const SUBMIT_TIMEOUT_MS = 180_000;

export async function submitPack(
  deps: ConversationsDeps,
  params: { readonly manifest: StickerPackManifest; readonly files: ReadonlyMap<string, Blob> },
): Promise<ApiResult<StickerPackDetail>> {
  if (__FIXTURES__ && deps.source === 'fixtures') {
    const pack: StickerPackDetail = {
      slug: params.manifest.slug,
      name: params.manifest.name,
      description: params.manifest.description,
      author: params.manifest.author,
      builtin: false,
      status: 'pending',
      itemCount: params.manifest.items.length,
      kinds: STICKER_KINDS.filter((kind) => params.manifest.items.some((item) => item.kind === kind)),
      coverUrl: null,
      installed: false,
      installCount: 0,
      items: [],
      reviewNote: null,
    };
    fixtureSubmissions = [pack, ...fixtureSubmissions];
    return { ok: true, data: pack };
  }
  const form = new FormData();
  form.append('manifest', JSON.stringify(params.manifest));
  params.files.forEach((blob, name) => form.append('file', blob, name));
  const result = await deps.transport.request<unknown>({ method: 'POST', path: stickerPacksEndpoints.submissions, body: form, timeoutMs: SUBMIT_TIMEOUT_MS });
  if (!result.ok) return result;
  const pack = decodePackDetail(result.data);
  return pack === null ? { ok: false, status: 0, error: 'Invalid sticker pack', code: 'DECODE' } : { ok: true, data: pack };
}
