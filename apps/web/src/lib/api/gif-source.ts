import { currentInterfaceLanguage } from '@/lib/interface-language';

import { apiDeps } from './deps';
import { loadGifs, type GifPage } from './gifs';
import type { ApiResult } from './http';
import { loadClientIntegrations } from './integrations';
import { KLIPY_UNREACHABLE, createKlipyClient, klipyCustomerId, type KlipyClient, type KlipyFetch } from './klipy';
import { onReaderChange } from './on-reader-change';

/**
 * **D'OÙ VIENNENT LES GIF** (#26642) — la clé se lit une fois par lancement, au premier besoin, et ne se garde qu'en
 * mémoire. Servie : le navigateur appelle KLIPY. `null` : la fonction n'existe pas. Deux cas gardent le relais de la
 * passerelle pour la suite de la session, sans y revenir à chaque recherche : une passerelle d'avant `GET /integrations`
 * (404), et un appel direct qui n'aboutit pas alors que l'appareil est en ligne (blocage, CORS).
 */
type Source = { readonly kind: 'klipy'; readonly client: KlipyClient } | { readonly kind: 'relay' } | { readonly kind: 'absent' };

export type GifSource = {
  /** La puce « GIF » existe-t-elle ? `false` seulement quand la passerelle a dit qu'elle ne sert pas KLIPY au web. */
  readonly offered: () => Promise<boolean>;
  readonly page: (params: { readonly query: string; readonly page: number; readonly signal?: AbortSignal }) => Promise<ApiResult<GifPage>>;
  readonly reportShare: (slug: string, query: string) => void;
  /** Le client du fournisseur, pour le lecteur d'un GIF reçu ; `null` sans clé servie. */
  readonly klipy: () => Promise<KlipyClient | null>;
  /** Un autre compte, ou une déconnexion : tout se relit. */
  readonly forget: () => void;
};

export function createGifSource(options: {
  readonly deps: Parameters<typeof loadClientIntegrations>[0];
  readonly fetchImpl?: KlipyFetch;
  readonly customerId?: () => string;
  readonly online?: () => boolean;
}): GifSource {
  const { deps } = options;
  const customerId = options.customerId ?? (() => klipyCustomerId());
  const online = options.online ?? (() => globalThis.navigator?.onLine !== false);
  let read: Promise<ApiResult<Source>> | null = null;
  let relayed = false;

  const source = (): Promise<ApiResult<Source>> => {
    if (read !== null) return read;
    const asked = loadClientIntegrations(deps).then((result): ApiResult<Source> => {
      if (result.ok) {
        const { klipy } = result.data;
        if (klipy === null) return { ok: true, data: { kind: 'absent' } };
        const client = createKlipyClient({ key: klipy.key, customerId, ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }) });
        return { ok: true, data: { kind: 'klipy', client } };
      }
      if (result.status === 404) return { ok: true, data: { kind: 'relay' } };
      /* Une panne passagère ne dit rien : la prochaine demande relit. */
      if (read === asked) read = null;
      return result;
    });
    read = asked;
    return asked;
  };

  return {
    offered: async () => {
      const result = await source();
      return !result.ok || result.data.kind !== 'absent';
    },
    page: async ({ query, page, signal }) => {
      const relay = () => loadGifs({ ...deps, ...(signal === undefined ? {} : { signal }) }, { query, page });
      const result = await source();
      if (!result.ok) return result;
      if (relayed || result.data.kind !== 'klipy') return relay();
      const direct = await result.data.client.page({ query, page, locale: currentInterfaceLanguage(), ...(signal === undefined ? {} : { signal }) });
      if (direct.ok || direct.code !== KLIPY_UNREACHABLE || !online()) return direct;
      relayed = true;
      return relay();
    },
    reportShare: (slug, query) =>
      void source().then((result) => {
        if (result.ok && result.data.kind === 'klipy') result.data.client.reportShare(slug, query);
      }),
    klipy: async () => {
      const result = await source();
      return result.ok && result.data.kind === 'klipy' ? result.data.client : null;
    },
    forget: () => {
      read = null;
      relayed = false;
    },
  };
}

export const gifSource: GifSource = createGifSource({ deps: apiDeps });

onReaderChange(gifSource.forget);
