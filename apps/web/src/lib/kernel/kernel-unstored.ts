import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';

/** Ce que le navigateur, puis le service worker, ne gardent pas : ce qu'on lit depuis le Kernel ne se dépose pas sur le disque. */
export function unstored(transport: Pick<HttpTransport, 'request'>): HttpTransport {
  const request = <T>(asked: HttpRequest): Promise<ApiResult<T>> => transport.request<T>({ ...asked, cache: 'no-store' });
  return Object.assign((asked: HttpRequest) => request(asked), { request }) as HttpTransport;
}
