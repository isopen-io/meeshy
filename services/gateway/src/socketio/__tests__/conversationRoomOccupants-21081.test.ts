/**
 * #21081 — les occupants d'une room de conversation, lus sur la GRAPPE.
 *
 * Cette suite garde l'unité ; `StatusHandler.crossNodeTypingAudience-21081`
 * prouve la propriété de bout en bout contre un vrai Redis à deux instances,
 * et `StatusHandler.circleTyping` garde son effet sur la loi des cercles.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS } from '@meeshy/shared/types/socketio-events';

import { conversationRoomOccupantKeys, type ConversationRoomIO } from '../conversationRoomOccupants';

const CONV = '507f1f77bcf86cd799439011';

const socketIn = (id: string, rooms: readonly string[]) => ({ id, rooms: new Set([id, ...rooms]) });

const ioWith = (sockets: readonly { id: string; rooms: Set<string> }[]): ConversationRoomIO =>
  ({ in: () => ({ fetchSockets: async () => sockets }) });

const noop = () => { /* le témoin lit le VERDICT, pas le journal */ };

describe('#21081 — conversationRoomOccupantKeys', () => {
  it('lit la clé personnelle de chaque occupant, DÉDOUBLONNÉE sur les appareils', async () => {
    // Deux sockets du même compte (multi-appareil) ⇒ UNE clé. La loi juge des
    // PERSONNES, pas des connexions.
    const occupants = await conversationRoomOccupantKeys({
      io: ioWith([
        socketIn('sock-a', [ROOMS.user('alice'), ROOMS.conversation(CONV)]),
        socketIn('sock-a2', [ROOMS.user('alice'), ROOMS.conversation(CONV)]),
        socketIn('sock-b', [ROOMS.user('bob'), ROOMS.feed('bob'), ROOMS.conversation(CONV)]),
      ]),
      conversationId: CONV,
      onError: noop,
      onSocketWithoutPersonalRoom: noop,
    });

    expect(occupants).toEqual({ kind: 'keys', keys: ['alice', 'bob'] });
  });

  it('interroge la room de la CONVERSATION, et pas une autre', async () => {
    // L'adresse est la seule chose que cette unité choisit ; s'en remettre à
    // l'appelant la ferait réécrire à chaque site.
    const inSpy = jest.fn<any>().mockReturnValue({ fetchSockets: async () => [] });
    await conversationRoomOccupantKeys({
      io: { in: inSpy } as any,
      conversationId: CONV,
      onError: noop,
      onSocketWithoutPersonalRoom: noop,
    });
    expect(inSpy).toHaveBeenCalledWith(ROOMS.conversation(CONV));
  });

  it('une room VIDE est une AFFIRMATION, pas une panne', async () => {
    const occupants = await conversationRoomOccupantKeys({
      io: ioWith([]), conversationId: CONV, onError: noop, onSocketWithoutPersonalRoom: noop,
    });
    expect(occupants).toEqual({ kind: 'keys', keys: [] });
  });

  it('une lecture qui TOMBE ne dit RIEN — elle ne dit pas « la room est vide »', async () => {
    // Le discriminant du lot : `[]` servait les deux phrases, et la seconde
    // compose une liste de REFUS vide.
    const boom = new Error('adapter request timed out');
    const onError = jest.fn();
    const occupants = await conversationRoomOccupantKeys({
      io: { in: () => ({ fetchSockets: async () => { throw boom; } }) },
      conversationId: CONV,
      onError,
      onSocketWithoutPersonalRoom: noop,
    });
    expect(occupants).toEqual({ kind: 'unproven', cause: 'fetch-failed' });
    expect(onError).toHaveBeenCalledWith(boom);
  });

  it('une lecture qui ne SETTLE JAMAIS rend « unproven » — le troisième état d’une promesse', async () => {
    // Constat C1 de l'audit adversarial : avec `maxRetriesPerRequest: null`,
    // `fetchSockets()` ne rejette PAS quand Redis est indisponible — elle
    // PEND. Le `try/catch` ne la voit donc pas, et sans échéance le verdict
    // fail-closed ne s'arme jamais : la frappe reste en vol, et le `finally`
    // de `handleSocketDisconnecting` ne tourne pas.
    const onDeadline = jest.fn();
    const occupants = await conversationRoomOccupantKeys({
      io: { in: () => ({ fetchSockets: () => new Promise(() => { /* pend */ }) }) },
      conversationId: CONV,
      onError: noop,
      onSocketWithoutPersonalRoom: noop,
      deadlineMs: 20,
      onDeadline,
    });
    expect(occupants).toEqual({ kind: 'unproven', cause: 'fetch-timeout' });
    expect(onDeadline).toHaveBeenCalledTimes(1);
  });

  it('distingue l’échéance du REJET — deux pannes, deux causes', async () => {
    // Un journal qui les confond envoie chercher la mauvaise panne : un rejet
    // nomme Redis dans sa pile, une échéance ne nomme rien du tout.
    const timeout = await conversationRoomOccupantKeys({
      io: { in: () => ({ fetchSockets: () => new Promise(() => { /* pend */ }) }) },
      conversationId: CONV, onError: noop, onSocketWithoutPersonalRoom: noop, deadlineMs: 20,
    });
    const rejected = await conversationRoomOccupantKeys({
      io: { in: () => ({ fetchSockets: async () => { throw new Error('boom'); } }) },
      conversationId: CONV, onError: noop, onSocketWithoutPersonalRoom: noop, deadlineMs: 20,
    });
    expect(timeout).toEqual({ kind: 'unproven', cause: 'fetch-timeout' });
    expect(rejected).toEqual({ kind: 'unproven', cause: 'fetch-failed' });
  });

  it('une lecture RAPIDE n’attend pas l’échéance', async () => {
    // Le contrôle : sans lui, « l'échéance tire » serait aussi vrai d'un code
    // qui ne lit jamais rien.
    const onDeadline = jest.fn();
    const occupants = await conversationRoomOccupantKeys({
      io: ioWith([socketIn('sock-a', [ROOMS.user('alice'), ROOMS.conversation(CONV)])]),
      conversationId: CONV, onError: noop, onSocketWithoutPersonalRoom: noop,
      deadlineMs: 5_000, onDeadline,
    });
    expect(occupants).toEqual({ kind: 'keys', keys: ['alice'] });
    expect(onDeadline).not.toHaveBeenCalled();
  });

  it('une socket SANS room personnelle rend « unproven » : elle est innommable pour une exclusion', async () => {
    // La RÉCIPROQUE de l'invariant d'`admitPersonalRooms` (#20817), qui refuse
    // une telle socket à l'admission. Si elle existe quand même, aucune
    // `except` ne peut l'atteindre : conclure « personne n'est refusé » lui
    // servirait la charge que la loi lui refuse peut-être.
    const onSocketWithoutPersonalRoom = jest.fn();
    const occupants = await conversationRoomOccupantKeys({
      io: ioWith([
        socketIn('sock-a', [ROOMS.user('alice'), ROOMS.conversation(CONV)]),
        socketIn('orphan', [ROOMS.conversation(CONV)]),
      ]),
      conversationId: CONV,
      onError: noop,
      onSocketWithoutPersonalRoom,
    });
    expect(occupants).toEqual({ kind: 'unproven', cause: 'socket-without-personal-room' });
    expect(onSocketWithoutPersonalRoom).toHaveBeenCalledWith('orphan');
  });

  it('DEUX rooms personnelles sur une socket rendent « unproven » plutôt qu’un choix silencieux', async () => {
    // Impossible aujourd'hui (`admitSocketIdentity`, #20826), donc ce témoin
    // garde une CONSÉQUENCE, pas un bug : le jour où un lot rend deux
    // identités possibles sur une socket, il tombe ici au lieu de laisser
    // l'ordre d'itération d'un `Set` choisir l'identité sur laquelle
    // l'exclusion se compose.
    const occupants = await conversationRoomOccupantKeys({
      io: ioWith([socketIn('sock-two', [ROOMS.user('alice'), ROOMS.user('bob'), ROOMS.conversation(CONV)])]),
      conversationId: CONV,
      onError: noop,
      onSocketWithoutPersonalRoom: noop,
    });
    expect(occupants).toEqual({ kind: 'unproven', cause: 'socket-without-personal-room' });
  });

  it('ne prend pas une room de FIL pour une room personnelle', async () => {
    // `ROOMS.feed(clé)` et `ROOMS.user(clé)` portent la MÊME clé et ne valent
    // pas la même chose : seule la seconde décide des exclusions (#20817).
    // Une socket qui n'aurait que la room de fil est donc innommable.
    const occupants = await conversationRoomOccupantKeys({
      io: ioWith([socketIn('sock-f', [ROOMS.feed('alice'), ROOMS.conversation(CONV)])]),
      conversationId: CONV,
      onError: noop,
      onSocketWithoutPersonalRoom: noop,
    });
    expect(occupants).toEqual({ kind: 'unproven', cause: 'socket-without-personal-room' });
  });
});

/**
 * #21125 — ce que cette unité NE prouve PAS, en forme EXÉCUTABLE.
 *
 * Les trois causes d'`'unproven'` épuisent ce que l'adaptateur SIGNALE, pas ce
 * qu'il peut rendre de FAUX. Deux fenêtres de `@socket.io/redis-adapter` 8.3.0
 * — `serverCount()` lu avant la publication, `msgCount` incrémenté avant la
 * validation de forme — rendent une lecture **faussement complète**, sans
 * rejet, sans échéance, sans socket orpheline : les trois causes sont aveugles
 * par construction, et aucune forme accessible à un APPELANT ne les ferme
 * (détail et mesures dans le doc-comment de `conversationRoomOccupants.ts`).
 *
 * Ces deux témoins sont donc de CARACTÉRISATION : ils gèlent la limite au lieu
 * de la laisser en prose. Un témoin dont la limite n'est pas écrite se lit
 * comme une garde complète — et une limite écrite seulement en commentaire est
 * INCAPABLE DE ROUGIR, ce que le dépôt a déjà payé ailleurs (§ « la limite
 * d'avant était écrite dans un doc-comment, donc incapable de rougir »).
 *
 * **Ils tombent le jour où quelqu'un ajoute une détection**, et c'est leur
 * raison d'être : il devra alors mettre à jour la portée annoncée dans le
 * même lot, au lieu de laisser deux affirmations se contredire. Mesuré, pour
 * ne pas annoncer plus que ce qu'ils tiennent — ce serait la faute même que
 * #21125 corrige :
 *
 * | détection ajoutée | ce qui tombe |
 * |---|---|
 * | « une liste VIDE est suspecte » (`keys.size === 0 ⇒ unproven`) | le témoin de la fenêtre (b), **et** « une room VIDE est une AFFIRMATION » — vérifié par mutation |
 * | comparer `serverCount()` avant / après | le témoin de la fenêtre (a) **structurellement** : la détection exige d'élargir `ConversationRoomIO`, que ce fichier construit (`ioWith`), donc le harnais ne compile plus tel quel |
 *
 * Le témoin de la fenêtre (a) ne tombe PAS sous la première détection : sa
 * liste n'est pas vide. Les deux ne sont donc pas interchangeables.
 */
describe('#21125 — la portée de « keys » : complète à un nœud, best-effort au-delà', () => {
  it('ne peut PAS distinguer une lecture faussement complète — fenêtre (a), un nœud qui répond trop tard', async () => {
    // Modèle de la fenêtre (a) : la grappe a DEUX nœuds, celui d'en face
    // héberge Bob, et sa réponse arrive après que `msgCount === numSub` a
    // résolu. Du point de vue de l'appelant, la promesse rend une liste
    // PARTIELLE et PARFAITEMENT BIEN FORMÉE : il n'y a rien à détecter.
    const alicePartielle = await conversationRoomOccupantKeys({
      io: ioWith([socketIn('sock-a', [ROOMS.user('alice'), ROOMS.conversation(CONV)])]),
      conversationId: CONV,
      onError: noop,
      onSocketWithoutPersonalRoom: noop,
    });

    // La VÉRITÉ de la grappe était { alice, bob }. L'unité rend « keys » —
    // c'est-à-dire une AFFIRMATION — sur la moitié de la room.
    expect(alicePartielle).toEqual({ kind: 'keys', keys: ['alice'] });

    // Et rien ne la distingue d'une room qui ne contient VRAIMENT qu'Alice :
    // les deux lectures sont le même objet. C'est la mesure de la limite.
    const aliceSeule = await conversationRoomOccupantKeys({
      io: ioWith([socketIn('sock-a', [ROOMS.user('alice'), ROOMS.conversation(CONV)])]),
      conversationId: CONV,
      onError: noop,
      onSocketWithoutPersonalRoom: noop,
    });
    expect(alicePartielle).toEqual(aliceSeule);
  });

  it('ne peut PAS distinguer une lecture faussement complète — fenêtre (b), une réponse malformée comptée', async () => {
    // Modèle de la fenêtre (b) : le nœud d'en face répond SANS tableau
    // `sockets`. L'adaptateur a déjà incrémenté `msgCount`, jette la réponse
    // et résout. L'appelant reçoit, là encore, une liste bien formée dont il
    // manque un nœud entier — ici la room paraît VIDE.
    const roomVideEnApparence = await conversationRoomOccupantKeys({
      io: ioWith([]),
      conversationId: CONV,
      onError: noop,
      onSocketWithoutPersonalRoom: noop,
    });

    // `[]` est servi comme une AFFIRMATION (« la room est vide »), ce qui est
    // le contrat voulu et juste à un nœud — et c'est exactement ce que cette
    // fenêtre fabrique à deux. L'appelant fail-closed ne s'arme donc pas : il
    // n'a aucun signal.
    expect(roomVideEnApparence).toEqual({ kind: 'keys', keys: [] });
  });
});
