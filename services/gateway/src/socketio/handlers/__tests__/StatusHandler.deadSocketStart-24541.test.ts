/**
 * #24541 — UNE FRAPPE N'OUVRE PAS DE SUIVI SUR UNE SOCKET DÉJÀ PARTIE.
 *
 * `_startInOrder` franchit CINQ lectures asynchrones avant que `_trackTyping`
 * écrive l'entrée de suivi (débit, normalisation, appartenance, régime E2EE,
 * préférence de confidentialité, identité). Son balayeur de départ,
 * `handleSocketDisconnecting`, n'est **pas enfilé** dans `TypingVerbQueue` —
 * décision de #23990, et elle est JUSTE : l'enfiler derrière un démarrage en vol
 * ferait partir sa rétractation après la sortie des rooms, donc vers personne.
 *
 * Ce qui est FAUX est la seconde moitié de cette décision, qui affirmait qu'une
 * entrée écrite après le balayeur serait ramassée par *« le prochain arrêt — ou
 * la déconnexion suivante »*. Il n'y en a AUCUN : la socket est morte, son
 * `socket.id` est unique à la connexion, et plus aucun verbe ne portera cette
 * clé. `activeTypers` est une `Map` d'instance sans borne, `_evictStale` (30 s)
 * ne la balaie pas, et ses deux seuls effaceurs — `_untrackTyping` et le
 * `finally` du balayeur — exigent tous deux une socket encore là.
 *
 * Le pire cas n'est donc pas borné aux 15 s du filet client : c'est **une entrée
 * par socket, pour la vie du processus**.
 *
 * ─── Même classe que #23885, chez le frère d'à côté ──────────────────────────
 *
 * #23885 a fermé exactement cette forme pour `handleLiveLocationStart` — *« une
 * socket morte PENDANT ces lectures a donc déjà été ramassée quand le verbe
 * revient »* — et en a tiré `socketStillAlive`, fail-closed sur la DÉCLARATION
 * de la socket. Le lot n'a pas balayé ses frères, et des trois handlers qui
 * portent un état par socket, `StatusHandler` est le seul que rien ne retenait :
 *
 * | handler | son balayeur de départ | le verbe peut-il écrire après lui ? |
 * |---|---|---|
 * | `LocationHandler` | synchrone à dessein | non depuis #23885 |
 * | `ConversationViewingHandler` | async, mais dans la MÊME file que ses verbes | non — la file l'ordonne derrière le démarrage |
 * | `StatusHandler` | async, hors file par décision | **oui** |
 *
 * ─── Ce que cette suite prouve, et dans quel ORDRE ───────────────────────────
 *
 * Les deux premiers témoins mesurent les deux conséquences, et une seule est
 * bornée : la pastille fantôme s'éteint au filet de 15 s des clients, la
 * RÉTENTION ne s'éteint jamais. Un correctif qui ne tairait que la diffusion
 * passerait le premier et pas le second.
 *
 * La CONTENTION est créée par le harnais — le démarrage est parqué sur sa
 * normalisation — et c'est légitime au sens du cycle 303 : elle met la socket en
 * vol pendant que son départ se joue, **elle ne rétablit aucun ordre que le code
 * devrait garantir**. Sans elle il n'y a pas de fenêtre à observer.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';

const mockNormalizeConversationId = jest.fn() as jest.Mock<any>;
const mockGetConnectedUser = jest.fn() as jest.Mock<any>;
const mockValidateSocketEvent = jest.fn() as jest.Mock<any>;
const mockResolveParticipant = jest.fn() as jest.Mock<any>;

jest.mock('../../utils/socket-helpers', () => ({
  normalizeConversationId: (...args: unknown[]) => mockNormalizeConversationId(...args),
  getConnectedUser: (...args: unknown[]) => mockGetConnectedUser(...args),
}));

jest.mock('../../utils/participant-resolver', () => ({
  resolveParticipant: (...args: unknown[]) => mockResolveParticipant(...args),
}));

jest.mock('../../../middleware/validation.js', () => ({
  validateSocketEvent: (...args: unknown[]) => mockValidateSocketEvent(...args),
}));

jest.mock('../../../validation/socket-event-schemas.js', () => ({
  SocketTypingSchema: {},
}));

import type { Socket } from 'socket.io';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import {
  CONV_ID,
  USER_ID,
  SOCKET_ID,
  makeHandler,
  makePrisma,
  makeSocket,
} from './status-handler-fixtures';

/** Les noms d'événement partis par `socket.to(...)`, chacun une seule fois. */
function emittedEvents(socket: { to: unknown }): readonly string[] {
  const seen = new Set<object>();
  const emitters = ((socket.to as jest.Mock).mock.results as Array<{ value?: object }>)
    .map((result) => result.value)
    .filter((value): value is object => value !== undefined && !seen.has(value) && seen.add(value) !== undefined);

  return emitters.flatMap((emitter) => {
    const value = emitter as { emit?: jest.Mock; except?: jest.Mock };
    const direct = value.emit?.mock.calls ?? [];
    const exceptSeen = new Set<object>();
    const excepted = ((value.except?.mock.results ?? []) as Array<{ value?: object }>)
      .map((result) => result.value)
      .filter((v): v is object => v !== undefined && !exceptSeen.has(v) && exceptSeen.add(v) !== undefined)
      .flatMap((v) => (v as { emit?: jest.Mock }).emit?.mock.calls ?? []);
    return [...direct, ...excepted].map((args) => String((args as unknown[])[0]));
  });
}

function scene(socketOverrides: Record<string, unknown> = {}) {
  const dbUser = { id: USER_ID, username: 'alice', firstName: 'Alice', lastName: null, displayName: 'Alice' };
  const prisma = makePrisma({ user: { findUnique: jest.fn<any>().mockResolvedValue(dbUser) } });
  return { socket: makeSocket(socketOverrides), handler: makeHandler({ prisma }) };
}

/**
 * Le départ, joué comme `MeeshySocketIOManager` le joue : la socket qui part est
 * passée en `departing`, et `broadcastFn` est le seul canal du balayeur.
 */
function depart(
  handler: ReturnType<typeof makeHandler>,
  socket: Socket,
  broadcastFn: jest.Mock,
): Promise<void> {
  return handler.handleSocketDisconnecting(
    socket.id,
    broadcastFn as never,
    undefined,
    socket,
  );
}

/**
 * La socket meurt PENDANT la normalisation du fil, puis la lecture rend la main.
 *
 * C'est la séquence de Socket.IO 4.8.4 : `_onclose` émet `disconnecting`, puis
 * POURSUIT synchronement vers `_cleanup()` (sortie des rooms) et pose
 * `connected = false`. Toute micro-tâche reprise après un départ voit donc une
 * socket qui se déclare éteinte — et le harnais le reproduit à la lettre.
 */
async function startInterruptedByDeparture(broadcastFn: jest.Mock) {
  const { socket, handler } = scene({ connected: true });

  // On attend que le verbe soit RÉELLEMENT en vol avant de faire mourir la
  // socket. Le premier `await` du démarrage est son débit, pas la
  // normalisation : partir trop tôt laisserait `release` au no-op et le témoin
  // pendrait sur une promesse que personne ne tient — un rouge de harnais, qui
  // ne dit rien du dépôt.
  let release: (id: string) => void = () => undefined;
  const inFlight = new Promise<void>((entered) => {
    mockNormalizeConversationId.mockImplementationOnce(() => {
      entered();
      return new Promise<string>((resolve) => { release = resolve; });
    });
  });

  const started = handler.handleTypingStart(socket, { conversationId: CONV_ID });
  await inFlight;
  await depart(handler, socket, broadcastFn);
  (socket as unknown as { connected: boolean }).connected = false;

  release(CONV_ID);
  await started;

  return { socket, handler };
}

describe('#24541 — une frappe en vol quand sa socket part', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockNormalizeConversationId.mockResolvedValue(CONV_ID);
    mockValidateSocketEvent.mockReturnValue({ success: true, data: { conversationId: CONV_ID } });
    mockGetConnectedUser.mockReturnValue({
      user: { id: USER_ID, isAnonymous: false, socketId: SOCKET_ID, language: 'fr', resolvedLanguages: [] },
      realUserId: USER_ID,
    });
    mockResolveParticipant.mockResolvedValue({
      participantId: 'participant-1', userId: USER_ID, isAnonymous: false, displayName: 'Alice',
    });
  });

  it("n'allume aucune pastille dans une room que la socket a quittée", async () => {
    const { socket } = await startInterruptedByDeparture(jest.fn());

    expect(emittedEvents(socket)).not.toContain(SERVER_EVENTS.TYPING_START);
  });

  it('ne laisse RIEN derrière elle — le handler ne suit plus la socket partie', async () => {
    const broadcastFn = jest.fn();
    const { socket, handler } = await startInterruptedByDeparture(broadcastFn);

    // SONDE, pas une séquence : on redemande au handler ce qu'il garde de cette
    // socket. Sous le défaut, l'entrée écrite APRÈS le balayeur est encore là,
    // et il retracte la pastille de quelqu'un qui est parti depuis longtemps —
    // c'est la RÉTENTION elle-même qui répond. Avec la garde, il n'a rien à
    // dire. Le témoin de la pastille ci-dessus est aveugle à cette moitié : un
    // correctif qui ne tairait que la diffusion le laisserait vert.
    const probe = jest.fn();
    await depart(handler, socket, probe);

    expect(probe).not.toHaveBeenCalled();
  });

  it('une socket qui ne DIT RIEN est refusée : la garde est fail-closed', async () => {
    // `makeSocket` pose `connected: true` ; une socket qui l'omet n'est pas une
    // socket Socket.IO, et un `?.` ou un `!== false` défensif ferait disparaître
    // la garde sous un double incomplet SANS qu'un témoin rougisse. C'est le
    // harnais qu'on complète, jamais la garde qu'on relâche (#23885).
    const { socket, handler } = scene({ connected: undefined });

    await handler.handleTypingStart(socket, { conversationId: CONV_ID });

    expect(emittedEvents(socket)).not.toContain(SERVER_EVENTS.TYPING_START);
  });

  it('une socket VIVANTE continue d’allumer sa pastille', async () => {
    // La polarité inverse, sans laquelle la garde pourrait être un interrupteur
    // général et les trois témoins ci-dessus resteraient verts.
    const { socket, handler } = scene();

    await handler.handleTypingStart(socket, { conversationId: CONV_ID });

    expect(emittedEvents(socket)).toContain(SERVER_EVENTS.TYPING_START);
  });
});
