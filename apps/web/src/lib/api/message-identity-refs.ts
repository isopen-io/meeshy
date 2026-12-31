import { httpTransport } from './client';
import type { ConversationsDeps } from './conversations';
import type { ApiResult } from './http';
import type { ListHeaders } from './list-identity-refs';
import type { Message } from './types';

/**
 * **LA LECTURE D'UNE PAGE DE MESSAGES SANS LES IDENTITÉS DÉJÀ CONNUES**
 * (#26651) — la fenêtre récente, l'historique et la fenêtre ancrée
 * (`requestMessageRows`), les épinglés et l'index des médias : tout ce que sert
 * `GET …/messages`. `read` reçoit l'en-tête à poser — `identity-ref-messages`,
 * ou aucun — et peut être rappelé une fois sans lui : la page repart alors
 * entière.
 *
 * Même port et même règle que la liste (`list-identity-refs.ts`) : celui que
 * l'appelant pose, sinon celui de l'application pour le transport de la session.
 * Un autre transport lit comme avant. La mécanique se charge à la demande, dans
 * le morceau que la liste a déjà demandé au démarrage.
 */
export function readMessagePage(
  deps: ConversationsDeps,
  read: (headers: ListHeaders) => Promise<ApiResult<readonly Message[]>>,
): Promise<ApiResult<readonly Message[]>> {
  if (deps.identityRefs === undefined && deps.transport !== httpTransport) return read({});
  /* Le morceau introuvable (hors ligne après une mise à jour) laisse la lecture partir entière, comme avant. */
  return import('@/lib/people/web-identity-ref-port').then(
    ({ readMessagesWithIdentityRefs, webIdentityRefPort }) => readMessagesWithIdentityRefs(deps.identityRefs ?? webIdentityRefPort, read),
    () => read({}),
  );
}
