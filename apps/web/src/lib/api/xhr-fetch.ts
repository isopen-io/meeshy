/**
 * LA VOIE `XMLHttpRequest` D'UN ENVOI QUI DOIT DIRE SES OCTETS (#25141) — `fetch`
 * ne rend AUCUNE progression d'envoi : un fichier de moins de 50 Mo partait en un
 * multipart dont la fraction passait de 0 à 1 à l'accusé. `XMLHttpRequest.upload`
 * publie, lui, les octets partis. Cette fonction a la forme de `fetch` (elle rend
 * un `Response`, rejette sur coupure et sur annulation) : le transport JSON
 * (`http.ts`) garde TOUTE sa logique — renouvellement, enveloppe, 401 — et ne
 * change que la fonction qui envoie.
 */
export type UploadProgressListener = (sent: number, total: number) => void;

export type XhrLike = {
  status: number;
  responseText: string;
  readonly upload: { onprogress: ((event: { readonly lengthComputable: boolean; readonly loaded: number; readonly total: number }) => void) | null };
  onload: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  getAllResponseHeaders(): string;
  send(body?: unknown): void;
  abort(): void;
};

export type XhrFetchInit = {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: unknown;
  readonly signal?: AbortSignal;
};

const abortError = (): DOMException => new DOMException('Téléversement annulé', 'AbortError');

const headersOf = (raw: string): Headers => {
  const headers = new Headers();
  raw
    .split(/\r?\n/)
    .filter((line) => line.includes(':'))
    .forEach((line) => {
      const at = line.indexOf(':');
      try {
        headers.append(line.slice(0, at).trim(), line.slice(at + 1).trim());
      } catch {
        /* un en-tête que le moteur refuse ne bloque pas la réponse */
      }
    });
  return headers;
};

const NULL_BODY_STATUSES: ReadonlySet<number> = new Set([101, 204, 205, 304]);

export function xhrFetch(
  url: string,
  init: XhrFetchInit,
  options: { readonly onUploadProgress: UploadProgressListener; readonly create?: () => XhrLike },
): Promise<Response> {
  const { signal } = init;
  if (signal?.aborted === true) return Promise.reject(abortError());
  const xhr = (options.create ?? ((): XhrLike => new XMLHttpRequest() as unknown as XhrLike))();
  return new Promise<Response>((resolve, reject) => {
    const onAbort = (): void => xhr.abort();
    const settle = (): void => signal?.removeEventListener('abort', onAbort);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) options.onUploadProgress(event.loaded, event.total);
    };
    xhr.onload = () => {
      settle();
      resolve(
        new Response(NULL_BODY_STATUSES.has(xhr.status) ? null : xhr.responseText, {
          status: xhr.status,
          headers: headersOf(xhr.getAllResponseHeaders()),
        }),
      );
    };
    xhr.onerror = () => {
      settle();
      reject(new TypeError('Réseau indisponible'));
    };
    xhr.onabort = () => {
      settle();
      reject(abortError());
    };
    xhr.open(init.method ?? 'GET', url);
    Object.entries(init.headers ?? {}).forEach(([name, value]) => xhr.setRequestHeader(name, value));
    signal?.addEventListener('abort', onAbort, { once: true });
    xhr.send(init.body);
  });
}
