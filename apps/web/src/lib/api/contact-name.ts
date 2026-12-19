import * as directoryEndpoints from '@meeshy/shared/api/endpoints/directory';

import type { FriendRequestsDeps } from './friend-requests';
import type { ApiResult } from './http';

/**
 * **LE NOM QUE JE DONNE À QUELQU'UN** (#21417) — `PUT
 * directory.peopleByUserIdContactName` corps `{ name }`
 * (`services/gateway/src/routes/directory/contact-name.ts`). `null` le vide :
 * la personne s'affiche de nouveau sous son nom de profil. Il n'est servi qu'à
 * moi, et l'autre n'en sait rien.
 */
export const CONTACT_NAME_MAX = 80;

export const cleanContactName = (name: string | null): string | null => {
  const trimmed = (name ?? '').trim().slice(0, CONTACT_NAME_MAX).trim();
  return trimmed === '' ? null : trimmed;
};

export async function setContactName(deps: FriendRequestsDeps, userId: string, name: string | null): Promise<ApiResult<null>> {
  if (__FIXTURES__ && deps.source === 'fixtures') {
    const { fixtureSetContactName } = await import('./fixtures-friends');
    return fixtureSetContactName(userId, name);
  }
  const result = await deps.transport.request<unknown>({
    method: 'PUT',
    path: directoryEndpoints.peopleByUserIdContactName(userId),
    body: { name },
  });
  return result.ok ? { ...result, data: null } : result;
}
