/**
 * La sortie d'un INVITÉ de lien est annoncée, et le sortant est sorti.
 *
 * `socketio/endConversationMembership.ts` ouvre sur « Quatre chemins mettent
 * fin à l'appartenance d'un membre » — quitter, être banni, être retiré,
 * supprimer le fil pour soi. La sortie d'invité est le CINQUIÈME, et elle n'est
 * dans aucune de ces listes : `endGuestSession` désactivait la ligne, annonçait
 * un changement de langue, libérait la place du lien, et retournait.
 *
 * C'est la forme de la leçon 261 : le lot a fermé « les verbes qui retirent un
 * MEMBRE », et la sortie d'invité est un verbe de SESSION.
 *
 * Deux moitiés, et elles sont indépendantes :
 *
 *  - LES AUTRES ne savaient rien. Le web ne retire une rangée du trombinoscope
 *    que sur `conversation:participant-left` / `-banned`
 *    (`apps/web/src/lib/api/conversation-members-live.ts`), et iOS POSE
 *    l'effectif ABSOLU que ces événements portent. L'effectif d'une
 *    conversation à invités ne pouvait donc DÉRIVER QUE VERS LE HAUT — ce que
 *    le commentaire de `memberArrivalFanOut.ts` affirmait impossible, en ne
 *    comptant pas cette porte.
 *  - LE SORTANT gardait tout : sa socket restait dans `ROOMS.conversation(...)`
 *    (c'est `endConversationMembership` qui l'en sort), donc il continuait de
 *    recevoir les messages d'un fil quitté ; son partage de position vive, sa
 *    participation d'appel et son marqueur « ici » restaient actifs ; et son
 *    cache d'appartenance le laissait écrire.
 *
 * Aucun changement de contrat : `ConversationParticipantLeftEventData` déclare
 * `participantId` toujours présent et `userId: string | null` — « `null` quand
 * la personne n'a PAS de compte ». C'est exactement un invité, et
 * `identifyTarget` est le helper qui l'écrit.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

import { endGuestSession } from '../../../routes/conversations/guest-sessions';
import { hashSessionToken } from '../../../utils/session-token';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

const TOKEN = 'guest-session-token-abc';
const CONV_ID = '507f1f77bcf86cd799439222';
const GUEST_PARTICIPANT = '507f1f77bcf86cd799439233';
const MEMBER_USER = '507f1f77bcf86cd799439244';
const MEMBER_PARTICIPANT = '507f1f77bcf86cd799439255';

type Emitted = { readonly room: string; readonly event: string; readonly payload: Record<string, unknown> };

function harness(options: { readonly alreadyInactive?: boolean } = {}) {
  const emitted: Emitted[] = [];
  const left: string[] = [];
  /**
   * Le double REFUSE ce que le vrai refuse, et il a d'abord menti : écrit avec
   * un `socketsLeave`, il laissait `endConversationMembership` lever sur un
   * `fetchSockets` absent — donc le témoin d'éviction tombait pour la mauvaise
   * raison. Le contrat réel est `in(room).fetchSockets()`
   * (`MembershipRoomReader`), et le `as never` du site d'appel est ce qui a
   * empêché le compilateur de le dire.
   */
  const io = {
    to: (room: string) => ({
      emit: (event: string, payload: Record<string, unknown>) => {
        emitted.push({ room, event, payload });
      },
    }),
    in: (room: string) => ({
      fetchSockets: async () => [
        { leave: async (left_: string) => { left.push(`${room}->${left_}`); } },
      ],
    }),
  };
  const ended: Array<{ conversationId: string; userId: string }> = [];
  const invalidated: Array<{ userId: string; conversationId: string }> = [];
  const manager = {
    endLiveLocationForDepartedMember: (conversationId: string, userId: string) => {
      ended.push({ conversationId, userId });
    },
    endCallParticipationForDepartedMember: async () => {},
    retractViewingForDepartedMember: async () => {},
    invalidateParticipantCache: (userId: string, conversationId: string) => {
      invalidated.push({ userId, conversationId });
    },
  };

  const prisma = {
    participant: {
      findFirst: jest.fn(async () => ({
        id: GUEST_PARTICIPANT,
        conversationId: CONV_ID,
        userId: null,
        displayName: 'Nova',
        type: 'anonymous',
        isActive: !options.alreadyInactive,
        sessionTokenHash: hashSessionToken(TOKEN),
        shareLinkId: null,
      })),
      updateMany: jest.fn(async () => ({ count: options.alreadyInactive ? 0 : 1 })),
      findMany: jest.fn(async () => [
        { id: MEMBER_PARTICIPANT, userId: MEMBER_USER, displayName: 'Ana' },
      ]),
    },
    conversationShareLink: { updateMany: jest.fn(async () => ({ count: 0 })) },
  };

  return { prisma, io, manager, emitted, left, ended, invalidated };
}

const departures = (emitted: readonly Emitted[]) =>
  emitted.filter((e) => e.event === SERVER_EVENTS.CONVERSATION_PARTICIPANT_LEFT);

describe('la sortie d’un invité de lien est annoncée aux autres', () => {
  it('diffuse `conversation:participant-left` avec l’effectif ABSOLU restant', async () => {
    const h = harness();

    const outcome = await endGuestSession({
      prisma: h.prisma as never,
      sessionToken: TOKEN,
      io: h.io as never,
      manager: h.manager as never,
    });

    expect(outcome.kind).toBe('ended');
    const seen = departures(h.emitted);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen[0].payload).toMatchObject({
      conversationId: CONV_ID,
      participantId: GUEST_PARTICIPANT,
      // `userId` est `null`, JAMAIS le `Participant.id` : le champ déclare un
      // `User.id`, et un invité n'en a pas.
      userId: null,
      displayName: 'Nova',
      memberCount: 1,
    });
  });

  it('nomme le sortant par son `participantId` — le seul champ qu’un invité possède', async () => {
    const h = harness();
    await endGuestSession({
      prisma: h.prisma as never,
      sessionToken: TOKEN,
      io: h.io as never,
      manager: h.manager as never,
    });
    const payloads = departures(h.emitted).map((e) => e.payload);
    // `every` sur une liste VIDE rend `true` : sans cette ligne, ce témoin
    // passait au vert AVANT le lot, quand aucun départ n'était annoncé du tout.
    // Un témoin qui ne peut pas tomber n'est pas un témoin.
    expect(payloads.length).toBeGreaterThan(0);
    expect(payloads.every((p) => p.participantId === GUEST_PARTICIPANT)).toBe(true);
    expect(JSON.stringify(payloads)).not.toContain(`"userId":"${GUEST_PARTICIPANT}"`);
  });

  it('sort le partant de la room du fil et éteint ce qu’il y tenait de vivant', async () => {
    const h = harness();
    await endGuestSession({
      prisma: h.prisma as never,
      sessionToken: TOKEN,
      io: h.io as never,
      manager: h.manager as never,
    });

    // La clé est `userId ?? id` : un invité est nommé par son `Participant.id`.
    expect(h.ended).toEqual([{ conversationId: CONV_ID, userId: GUEST_PARTICIPANT }]);
    expect(h.invalidated).toEqual([{ userId: GUEST_PARTICIPANT, conversationId: CONV_ID }]);
    // Et la socket du partant quitte bien la room du FIL, lue depuis sa room
    // PERSONNELLE — la seule où un invité se trouve par son `Participant.id` —,
    // ainsi que celle du fil REFERMÉ (#26256) : parti, il ne voit plus qui épie.
    expect(h.left).toEqual([
      `user:${GUEST_PARTICIPANT}->conversation:${CONV_ID}`,
      `user:${GUEST_PARTICIPANT}->conversation-closed:${CONV_ID}`,
    ]);
  });

  it('une sortie DÉJÀ faite n’annonce rien et ne sort personne — la porte reste idempotente', async () => {
    const h = harness({ alreadyInactive: true });
    const outcome = await endGuestSession({
      prisma: h.prisma as never,
      sessionToken: TOKEN,
      io: h.io as never,
      manager: h.manager as never,
    });
    expect(outcome.kind).toBe('ended');
    expect(departures(h.emitted)).toEqual([]);
    expect(h.ended).toEqual([]);
  });

  it('sans couche socket, la sortie aboutit quand même — c’est un canal latéral', async () => {
    const h = harness();
    const outcome = await endGuestSession({ prisma: h.prisma as never, sessionToken: TOKEN });
    expect(outcome.kind).toBe('ended');
    expect(h.prisma.participant.updateMany).toHaveBeenCalled();
  });

  it('une lecture des membres qui tombe ne fait pas échouer une sortie déjà persistée', async () => {
    const h = harness();
    h.prisma.participant.findMany = jest.fn(async () => {
      throw new Error('mongo down');
    }) as never;
    const outcome = await endGuestSession({
      prisma: h.prisma as never,
      sessionToken: TOKEN,
      io: h.io as never,
      manager: h.manager as never,
    });
    expect(outcome.kind).toBe('ended');
  });
});

/**
 * #23832 — l'effectif servi à CHAQUE destinataire, au-dessus du plafond.
 *
 * Les sept témoins ci-dessus s'exécutent tous SOUS le plafond de 199, où
 * `presentMemberCount` rend le même objet dans les deux branches : l'omission
 * des deux titres y est strictement indiscernable. C'est la leçon 261 — **un
 * témoin de RANG s'écrit sur un rang AUTRE que le premier.**
 *
 * Et le double de `findMany` ci-dessus IGNORE son argument `select` : même
 * porté au-dessus du plafond, il ne ferait pas apparaître l'écart. Le double de
 * ce bloc PROJETTE selon le `select` reçu, comme la vraie requête — sans quoi
 * le témoin resterait vert avant le correctif.
 */
describe('#23832 — au-dessus du plafond, l’effectif entier atteint ceux qui y ont droit', () => {
  const ADMIN_USER = '507f1f77bcf86cd799439266';
  const ADMIN_PARTICIPANT = '507f1f77bcf86cd799439277';
  const STAFF_USER = '507f1f77bcf86cd799439288';
  /** 243 vivants : au-dessus de `MEMBER_COUNT_DISPLAY_CAP` (199). */
  const REMAINING_TOTAL = 243;

  /**
   * Le double LIT son `select` et ne rend que les colonnes demandées —
   * exactement ce que Prisma fait. Un double qui rend ses lignes entières quel
   * que soit le `select` ne peut PAS faire tomber ce témoin : il prouverait la
   * ligne, pas la projection.
   *
   * Et son `io` est CHAÎNABLE. `emitToRooms` compose `io.to(a).to(b)…` avant
   * d'émettre une fois ; le double du bloc au-dessus rend un objet SANS `.to`,
   * donc la chaîne levait dès la deuxième room — avalée par le `catch`
   * best-effort de l'annonce, le témoin observait ZÉRO émission et non une
   * mauvaise. Six témoins ne l'avaient jamais vu parce qu'à un seul restant la
   * chaîne n'a qu'un maillon.
   */
  function projectingHarness() {
    const h = harness();
    const emitted: Emitted[] = [];
    const chain = (rooms: readonly string[]): any => ({
      to: (room: string | string[]) => chain([...rooms, ...[room].flat()]),
      emit: (event: string, payload: Record<string, unknown>) => {
        for (const room of rooms) emitted.push({ room, event, payload });
      },
    });
    (h as any).io = { to: (room: string | string[]) => chain([room].flat()), in: h.io.in };
    (h as any).emitted = emitted;
    const rows = [
      { id: ADMIN_PARTICIPANT, userId: ADMIN_USER, role: 'admin' },
      { id: '507f1f77bcf86cd799439299', userId: STAFF_USER, role: 'member' },
      ...Array.from({ length: REMAINING_TOTAL - 2 }, (_, i) => ({
        id: `507f1f77bcf86cd7994${String(40000 + i).slice(0, 5)}`,
        userId: `507f1f77bcf86cd7994${String(50000 + i).slice(0, 5)}`,
        role: 'member',
      })),
    ];
    (h.prisma as any).user = { findMany: jest.fn(async () => [{ id: STAFF_USER, role: 'MODERATOR' }]) };
    h.prisma.participant.findMany = jest.fn(async (args: any) => {
      const keys = Object.keys(args?.select ?? {});
      return rows.map((row: any) =>
        Object.fromEntries(keys.filter((k) => k in row).map((k) => [k, row[k]])),
      );
    }) as never;
    return h;
  }

  const leftTo = (h: ReturnType<typeof projectingHarness>, room: string) =>
    h.emitted.filter((e) => e.room === room && e.event === SERVER_EVENTS.CONVERSATION_PARTICIPANT_LEFT);

  it('l’admin du fil reçoit l’effectif ENTIER, un membre ordinaire reçoit le plafond', async () => {
    const h = projectingHarness();

    await endGuestSession({
      prisma: h.prisma as never,
      sessionToken: TOKEN,
      io: h.io as never,
      manager: h.manager as never,
    });

    const toAdmin = leftTo(h, `user:${ADMIN_USER}`);
    expect(toAdmin.length).toBeGreaterThan(0);
    expect(toAdmin[0].payload.memberCount).toBe(REMAINING_TOTAL);
    // L'absence du drapeau EST la déclaration « non plafonné » : l'asserter
    // nommément, parce qu'un `toMatchObject` ne verrait pas une clé APPARAÎTRE.
    expect(Object.prototype.hasOwnProperty.call(toAdmin[0].payload, 'memberCountCapped')).toBe(false);

    const ordinary = h.emitted.find(
      (e) => e.event === SERVER_EVENTS.CONVERSATION_PARTICIPANT_LEFT
        && e.room !== `user:${ADMIN_USER}`
        && e.room.startsWith('user:'),
    );
    expect(ordinary).toBeDefined();
    expect(ordinary!.payload).toMatchObject({ memberCount: 199, memberCountCapped: true });
  });

  // Le témoin de PROJECTION, qui ne subsume pas celui de VALEUR et n'en est pas
  // subsumé : il tombe même si un jour le fanout cesse de lire ces colonnes,
  // et c'est le seul instrument là où un double ne juge pas la requête.
  // Le rôle de plateforme se lit dans la liste de l'équipe (#26473) : le demander
  // par la relation cherchait chaque compte.
  it('la lecture qui alimente le fanout DEMANDE le rang, et l’équipe de la plateforme lit l’effectif ENTIER', async () => {
    const h = projectingHarness();

    await endGuestSession({
      prisma: h.prisma as never,
      sessionToken: TOKEN,
      io: h.io as never,
      manager: h.manager as never,
    });

    const select = (h.prisma.participant.findMany as any).mock.calls[0][0].select;
    expect(select).toEqual({ id: true, userId: true, role: true });
    expect(leftTo(h, `user:${STAFF_USER}`)[0].payload.memberCount).toBe(REMAINING_TOTAL);
  });
});
