import * as integrationsEndpoints from '@meeshy/shared/api/endpoints/integrations';

import type { DataSource } from './config';
import type { ApiResult, HttpTransport } from './http';

/**
 * **LES SERVICES TIERS QUE CE CLIENT APPELLE LUI-MÊME** (#22989, #26642) — la passerelle distribue leur clé, une par
 * plateforme, et ne relaie rien. `null` : le service n'est pas servi au web, et sa fonction est ABSENTE de l'interface.
 * Aucune clé ne s'embarque dans le bundle ni ne se garde sur l'appareil.
 */
export type ClientIntegrations = { readonly klipy: { readonly key: string } | null };

/** Une clé s'écrit dans un CHEMIN chez le fournisseur : la grammaire de la passerelle (`routes/integrations.ts`). */
const CLIENT_KEY = /^[A-Za-z0-9_-]{16,128}$/;

const keyOf = (service: unknown): { readonly key: string } | null => {
  const key = (service as { readonly key?: unknown } | null | undefined)?.key;
  return typeof key === 'string' && CLIENT_KEY.test(key) ? { key } : null;
};

export async function loadClientIntegrations(deps: { readonly source: DataSource; readonly transport: HttpTransport }): Promise<ApiResult<ClientIntegrations>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: { klipy: null } };
  const result = await deps.transport.request<{ readonly klipy?: unknown }>({
    method: 'GET',
    path: integrationsEndpoints.root,
    headers: { 'X-Meeshy-Platform': 'web' },
  });
  return result.ok ? { ok: true, data: { klipy: keyOf(result.data?.klipy) } } : result;
}
