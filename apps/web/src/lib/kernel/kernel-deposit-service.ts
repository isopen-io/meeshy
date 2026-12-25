import * as meEndpoints from '@meeshy/shared/api/endpoints/me';
import type { KernelDepositCreateBody, KernelDepositPair, KernelDepositSettingBody, KernelDepositSettingReply, KernelUnconvertedDeposit } from '@meeshy/shared/types/kernel-deposit';

import type { Bytes } from './bytes';
import { isRouteAbsent, KernelRefused, refusalOf } from './kernel-refusal';
import { dataOf, isOk, jsonOf, KEPT_STATES } from './kernel-service';
import type { KernelRequest, KernelResponse, KernelTransport } from './kernel-transport';
import { decodeDepositPair, decodeDepositSetting, decodeStatus, decodeUnconverted, fieldsOf, textOf, type KernelStatus } from './kernel-wire';

export type KernelConvertedDeposit = { readonly id: string; readonly wrappedDek: string };

/** Ce que la passerelle rend d'un ajout commencé. Sans jeton : l'élément est déjà gardé. */
export type KernelDepositTicket = { readonly id: string; readonly isKept: boolean; readonly token: string | null };

/** Les routes de l'ajout lui-même : le compte suffit, aucune session du Kernel. */
export type KernelDepositSending = {
  readonly status: (signal?: AbortSignal) => Promise<KernelStatus>;
  readonly start: (body: KernelDepositCreateBody) => Promise<KernelDepositTicket>;
  readonly uploadPart: (id: string, index: number, bytes: Bytes, token: string, signal?: AbortSignal) => Promise<void>;
  readonly commit: (id: string, token: string) => Promise<void>;
  /** Seulement un ajout en cours : un élément gardé ne se retire qu'avec le code. */
  readonly abandon: (id: string, token: string) => Promise<void>;
};

/** Celles d'un coffre ouvert. */
export type KernelDepositKeeping = {
  /** Rend la paire EN PLACE, qui peut être celle d'un autre appareil. */
  readonly writeKey: (pair: KernelDepositPair, session: string) => Promise<KernelDepositPair>;
  readonly writeSetting: (body: KernelDepositSettingBody, session: string) => Promise<KernelDepositSettingReply>;
  /** Une page vide dit qu'il n'y a plus rien pour cette session. */
  readonly unconverted: (after: string | null, session: string) => Promise<readonly KernelUnconvertedDeposit[]>;
  readonly convert: (items: readonly KernelConvertedDeposit[], unreadable: readonly string[], session: string) => Promise<void>;
  /** Ne retire que ce que la passerelle tient pour illisible. */
  readonly discard: (ids: readonly string[], session: string) => Promise<void>;
};

export type KernelDepositService = KernelDepositSending & KernelDepositKeeping;

/** Ce que la passerelle accepte par appel de conversion ou de retrait. */
export const DEPOSIT_BATCH = 100;

export function createKernelDepositService(transport: KernelTransport): KernelDepositService {
  const send = async (request: KernelRequest): Promise<KernelResponse> => {
    const response = await transport(request);
    if (isOk(response)) return response;
    const body = jsonOf(response.body);
    throw new KernelRefused(isRouteAbsent(response.status, body) ? { kind: 'unavailable' } : refusalOf(response.status, body, { erasing: false }));
  };
  const post = async (path: string, json: Readonly<Record<string, unknown>>, extra: Pick<KernelRequest, 'session' | 'depositToken'> = {}): Promise<unknown> => dataOf(await send({ method: 'POST', path, json, ...extra }));

  return {
    status: async (signal) => decodeStatus(dataOf(await send({ method: 'GET', path: meEndpoints.kernel, ...(signal === undefined ? {} : { signal }) }))),
    async start(body) {
      const data = fieldsOf(await post(meEndpoints.kernelDeposits, body));
      return { id: textOf(data.id), isKept: KEPT_STATES.has(data.state), token: typeof data.depositToken === 'string' ? data.depositToken : null };
    },
    async uploadPart(id, index, bytes, depositToken, signal) {
      await send({ method: 'PUT', path: meEndpoints.kernelDepositsByIdPartsByN(id, String(index)), bytes, depositToken, ...(signal === undefined ? {} : { signal }) });
    },
    async commit(id, depositToken) {
      await post(meEndpoints.kernelDepositsByIdCommit(id), {}, { depositToken });
    },
    async abandon(id, depositToken) {
      await send({ method: 'DELETE', path: meEndpoints.kernelDepositsById(id), depositToken });
    },
    writeKey: async ({ folder, publicKey, sealedPrivateKey }, session) => decodeDepositPair(await post(meEndpoints.kernelDepositKeys, { folder, publicKey, sealedPrivateKey }, { session })),
    writeSetting: async (body, session) => decodeDepositSetting(dataOf(await send({ method: 'PUT', path: meEndpoints.kernelDepositSetting, json: body, session }))),
    async unconverted(after, session) {
      const query = new URLSearchParams({ limit: String(DEPOSIT_BATCH), ...(after === null ? {} : { after }) });
      return decodeUnconverted(dataOf(await send({ method: 'GET', path: `${meEndpoints.kernelDepositsUnconverted}?${query}`, session })));
    },
    async convert(items, unreadable, session) {
      await post(meEndpoints.kernelDepositsConvert, { items, unreadable }, { session });
    },
    async discard(ids, session) {
      await post(meEndpoints.kernelDepositsDiscard, { ids }, { session });
    },
  };
}
