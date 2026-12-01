import * as authEndpoints from '@meeshy/shared/api/endpoints/auth';

import type { PreservedSession } from './accounts';
import type { HttpTransport } from './http';
import type { ClosureOutcome } from './pending-session-closures';

/**
 * FERMER LA SESSION D'UN AUTRE COMPTE (#21245, revue de sécurité) — une
 * session évincée, quittée sans « rester connecté » ou en attente de
 * fermeture. Elle part avec SES jetons et `credential: null` : la requête
 * n'appartient alors à aucune identité de session (`http.ts`), si bien que
 * son 401 — la session n'existe déjà plus — n'atteint pas `onUnauthorized`
 * et ne déconnecte jamais le compte ouvert, et rien de ce compte n'est
 * présenté. L'`ApiResult` est réduit à ce que la file de fermetures lit.
 */
export async function closeForeignSession(transport: HttpTransport, session: PreservedSession): Promise<ClosureOutcome> {
  const result = await transport.request<{ message: string }>({
    method: 'POST',
    path: authEndpoints.logout,
    credential: null,
    headers: { Authorization: `Bearer ${session.token}`, 'X-Session-Token': session.sessionToken },
  });
  return result.ok ? { ok: true, status: result.status ?? 200 } : { ok: false, status: result.status };
}
