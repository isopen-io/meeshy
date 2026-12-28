import { anySignal, timeoutSignal } from '../api/abort';
import { credentialHeaders, type Credential, type HttpRenewal } from '../api/http';
import type { XhrFetchInit } from '../api/xhr-fetch';
import { idleUpload } from '../media/idle-upload';

import type { Bytes } from './bytes';
import { KernelRefused } from './kernel-refusal';

export type KernelRequest = {
  readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  readonly path: string;
  readonly json?: Readonly<Record<string, unknown>>;
  readonly bytes?: Bytes;
  /** Le jeton d'ouverture du coffre : il ne remplace jamais la session du compte. */
  readonly session?: string | null;
  /** Le jeton d'UN ajout sans code en cours : il écrit ses parts, le valide ou l'abandonne, et rien d'autre. */
  readonly depositToken?: string;
  readonly signal?: AbortSignal;
  /** Part même si l'onglet se ferme : réservé à ce qui conclut. */
  readonly keepalive?: boolean;
  /** Sa réponse se rend à ce coffre même si le compte a changé entre-temps : un code commencé doit pouvoir se conclure. */
  readonly answersLate?: boolean;
  /**
   * Conclut ce que ce coffre a commencé (finir ou déclarer faux un essai, révoquer) : elle seule peut encore PARTIR après un
   * changement de compte, sous le crédential d'origine. Une ouverture, elle, ne se commence jamais au nom d'un autre.
   */
  readonly concludes?: boolean;
};

export type KernelResponse = { readonly status: number; readonly body: Uint8Array; /** L'en-tête `Retry-After`, s'il est là. */ readonly retryAfter?: string };
export type KernelTransport = (request: KernelRequest) => Promise<KernelResponse>;

export type KernelTransportOptions = {
  readonly base: string;
  readonly credential: () => Credential | null;
  /** Le compte qui parle : une réponse arrivée sous un autre compte ne se rend jamais. */
  readonly identity: () => string | null;
  /** Le compte de ce coffre : sous un autre, plus aucune demande ne part, sauf ce qui conclut. Absent, chaque demande prend celui de l'instant. */
  readonly owner?: string | null;
  readonly renewal?: HttpRenewal;
  readonly fetchImpl?: typeof fetch;
  /** La voie d'une part : `fetch` ne dit rien des octets qui montent. */
  readonly upload?: (url: string, init: XhrFetchInit) => Promise<Response>;
  readonly timeoutMs?: number;
};

const JSON_TIMEOUT_MS = 20_000;
/** Une part n'a pas de durée limite : elle s'arrête quand plus aucun octet ne part (#26492). */
const PART_STALLED_MS = 60_000;

/**
 * Le transport du Kernel. Il n'emprunte pas `httpTransport` : une part est faite d'octets, et les refus portent des
 * compteurs que l'enveloppe commune ne relaie pas. Même crédential, même renouvellement. Rien n'est mis en cache
 * (`cache: 'no-store'`), et le service worker exclut ces routes (`API_RESPONSE_CACHE_PATTERN`).
 */
export function createKernelTransport(options: KernelTransportOptions): KernelTransport {
  const fetchImpl = options.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const upload = options.upload ?? ((url: string, init: XhrFetchInit) => idleUpload(PART_STALLED_MS, url, init));
  const timeoutMs = options.timeoutMs ?? JSON_TIMEOUT_MS;

  const signalOf = ({ method, bytes, signal, path }: KernelRequest): AbortSignal | undefined => {
    const carriesPart = bytes !== undefined || (method === 'GET' && path.includes('/parts/'));
    if (carriesPart) return signal;
    const deadline = timeoutSignal(timeoutMs);
    return signal === undefined ? deadline : anySignal([signal, deadline]);
  };

  const attempt = async (request: KernelRequest, credential: Credential | null): Promise<KernelResponse> => {
    const { method, path, json, bytes, session, depositToken, keepalive } = request;
    const signal = signalOf(request);
    const url = `${options.base}${path}`;
    const init = {
      method,
      headers: {
        ...credentialHeaders(credential),
        ...(json === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(bytes === undefined ? {} : { 'Content-Type': 'application/octet-stream' }),
        ...(session === undefined || session === null ? {} : { 'X-Kernel-Session': session }),
        // Ce client sait lire un élément ajouté sans code : sans ce mot, la passerelle n'en sert aucun.
        'X-Kernel-Deposits': '1',
        ...(depositToken === undefined ? {} : { 'X-Kernel-Deposit': depositToken }),
      },
      ...(signal === undefined ? {} : { signal }),
    };
    try {
      const response =
        bytes === undefined
          ? await fetchImpl(url, { ...init, cache: 'no-store', ...(json === undefined ? {} : { body: JSON.stringify(json) }), ...(keepalive === true ? { keepalive: true } : {}) })
          : await upload(url, { ...init, body: bytes });
      const retryAfter = response.headers.get('Retry-After');
      return { status: response.status, body: new Uint8Array(await response.arrayBuffer()), ...(retryAfter === null ? {} : { retryAfter }) };
    } catch {
      throw new KernelRefused({ kind: 'unreachable' });
    }
  };

  /** Se déconnecter efface le crédential AVANT que la révocation du coffre ne parte : elle parle au nom du compte qui l'a ouvert. */
  let opener: { readonly identity: string | null; readonly credential: Credential | null } = { identity: null, credential: null };

  return async (request) => {
    const asked = options.owner === undefined ? options.identity() : options.owner;
    const isSame = (): boolean => options.identity() === asked;
    const concludes = request.concludes === true;
    const sameAccount = (isAllowed: boolean): void => {
      if (!isSame() && !isAllowed) throw new KernelRefused({ kind: 'account-expired' });
    };
    const answers = concludes || request.answersLate === true;
    sameAccount(concludes);
    // Le compte a changé : seul le crédential qui a ouvert ce coffre peut conclure, jamais celui du compte suivant.
    if (!isSame()) {
      if (opener.identity !== asked) throw new KernelRefused({ kind: 'account-expired' });
      return attempt(request, opener.credential);
    }
    if (!concludes && options.renewal?.isDue() === true) {
      await options.renewal.ensureFresh();
      sameAccount(false);
    }
    const credential = options.credential();
    opener = { identity: asked, credential };
    const response = await attempt(request, credential);
    sameAccount(answers);
    if (response.status !== 401 || credential?.kind !== 'registered' || options.renewal === undefined || !isSame()) return response;
    if ((await options.renewal.renewAfterRefusal(credential.token)) !== 'renewed' || !isSame()) return response;
    const renewed = options.credential();
    opener = { identity: asked, credential: renewed };
    const replayed = await attempt(request, renewed);
    sameAccount(answers);
    return replayed;
  };
}
