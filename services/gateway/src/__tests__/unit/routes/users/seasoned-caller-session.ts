/**
 * #21181 — `PATCH /users/me/password` relit l'ancienneté de la session qui
 * appelle. Les harnais qui n'éprouvent pas cette porte appellent depuis une
 * session ouverte il y a 400 h, qu'un double de `userSession` sert.
 */
import { createUserSessionStore, makeSession } from '../auth/user-session-store';

export const SEASONED_SID = '507f1f77bcf86cd7994390aa';

export function seasonedSessions(userId: string) {
  return createUserSessionStore([
    makeSession({ id: SEASONED_SID, userId, sessionToken: 'seasoned', createdAt: new Date(Date.now() - 400 * 60 * 60 * 1000) }),
  ]);
}
