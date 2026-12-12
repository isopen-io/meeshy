import { afterEach, describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, flush, harness, stream, track } from '@/test-support/call-engine-harness';

import { resetCallTransportForTests } from './call-transport';

/**
 * **UNE JOINTURE NON ABANDONNÉE REFUSÉE APRÈS L'ÉCRITURE DOIT SON DÉPART** (#23458).
 *
 * #23429 a fermé le cas du RACCROCHÉ pendant l'attente de l'accusé : la dette inscrite
 * par `abandon()` part à l'arrivée de l'accusé. Le cas NOMINAL — **ne pas raccrocher** —
 * restait ouvert, et c'est le plus discret des deux : `settle` a déjà remis `current` à
 * `null`, donc l'`abandon` de `finish` rend `false` et AUCUN `call:end` ne part.
 *
 * Or « Participant not found after joining » est levé APRÈS que `joinCall` a créé la
 * participation ET que la socket a rejoint la room (`CallEventsHandler`, juste après
 * `socket.join(ROOMS.call(...))`). La ligne existe, les autres la voient, l'écran local
 * dit « échec » — et aucun des quatre niveaux de `CallCleanupService` ne la balaie tant
 * que la session vit : ils terminent une SESSION, aucun ne balaie par PARTICIPANT. Pire,
 * une ligne qui ne BAT jamais sort du relevé de `getStaleHeartbeats`, donc le niveau 4 ne
 * peut plus juger la session : **le fantôme la tient ouverte** (#23535).
 *
 * La loi qui décide est partagée : `classerRefusDeJointure`
 * (`packages/shared/types/call-join-refusal.ts`). Son défaut est `sans-preuve`, et c'est
 * ce qui fait tenir ce témoin au-delà du seul code nommé ci-dessus : les refus
 * post-écriture n'ont PAS de code à eux — la passerelle les attrape et leur code est le
 * premier segment du MESSAGE de l'erreur.
 */

afterEach(() => resetCallTransportForTests());

const departures = (requested: ReadonlyArray<readonly [string, unknown]>) =>
  requested.filter(([event]) => event === CLIENT_EVENTS.CALL_END || event === CLIENT_EVENTS.CALL_LEAVE);

const refus = (code: string) => ({ [CLIENT_EVENTS.CALL_JOIN]: { success: false, error: { code, message: code } } });

/** Relevés sur `CallEventsHandler` § `CALL_EVENTS.JOIN` : les quatre refus de PORTE, opposés avant toute lecture de l'appel. */
const REFUS_D_ENTREE = ['NOT_AUTHENTICATED', 'PERMISSION_DENIED', 'RATE_LIMIT_EXCEEDED', 'VALIDATION_ERROR'] as const;
/** Ceux qui PROUVENT qu'aucune ligne n'a été écrite, ou qu'il n'y a plus rien à quitter. */
const REFUS_QUI_PROUVENT = ['CALL_ENDED', 'CALL_NOT_FOUND', 'CALL_NOT_ACTIVE', 'NOT_A_PARTICIPANT', 'MAX_PARTICIPANTS_REACHED', 'CALL_STATE_CONFLICT'] as const;
/** Ceux qui peuvent SUIVRE l'écriture — le nommé, et la forme que prend toute levée du bloc post-écriture. */
const REFUS_SANS_PREUVE = ['Participant not found after joining', 'Failed to join call', 'adapter timeout'] as const;

describe('une jointure refusée après l’écriture quitte la participation qu’elle a peut-être créée (#23458)', () => {
  for (const code of REFUS_SANS_PREUVE)
    test(`« ${code} » : exactement un call:end part, nommant l’appel`, async () => {
      const h = harness({ acks: refus(code) });
      await h.engine.join({ ...DIRECT, callId: 'call-7' });
      await flush();

      expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
      expect(h.call()?.phase.kind).toBe('ended');
    });

  for (const code of REFUS_D_ENTREE)
    test(`« ${code} » est opposé à la PORTE : aucun départ`, async () => {
      const h = harness({ acks: refus(code) });
      await h.engine.join({ ...DIRECT, callId: 'call-7' });
      await flush();

      expect(departures(h.requested)).toHaveLength(0);
    });

  for (const code of REFUS_QUI_PROUVENT)
    test(`« ${code} » prouve qu’il n’y a rien à quitter : aucun départ`, async () => {
      const h = harness({ acks: refus(code) });
      await h.engine.join({ ...DIRECT, callId: 'call-7' });
      await flush();

      expect(departures(h.requested)).toHaveLength(0);
    });

  /**
   * **UN SEUL DÉPART PAR APPEL** (#22438) — la dette d'un refus post-écriture est la
   * MÊME que celle d'un abandon : elle ne s'ajoute pas à un départ déjà réglé.
   */
  test('la jointure est d’abord refusée, puis une seconde jointure est refusée à son tour : un départ chacun, jamais deux pour un', async () => {
    const h = harness({ acks: refus('Participant not found after joining') });
    await h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();
    h.engine.dismiss();
    await h.engine.join({ ...DIRECT, callId: 'call-9' });
    await flush();

    expect(departures(h.requested)).toEqual([
      [CLIENT_EVENTS.CALL_END, { callId: 'call-7' }],
      [CLIENT_EVENTS.CALL_END, { callId: 'call-9' }],
    ]);
  });

  /**
   * **UNE RÉAUTHENTIFICATION PENDANT L'ACCUSÉ NE FAIT PAS DISPARAÎTRE LA DETTE** (audit
   * adversarial de #23458).
   *
   * Le rappel de `listenCallEvents` part à CHAQUE `authenticated()` — rafraîchissement de
   * jeton, blip réseau — et sa garde (`isCallLive`, donc `phase !== 'ended'`) passe en
   * phase `connecting`, c'est-à-dire pendant que `joinExisting` attend son accusé. Le vol
   * de la jointure est alors SUPPLANTÉ : il reste dans `pending`, non abandonné et sans
   * dette. Le premier jet du lot ne payait donc RIEN dans cet entrelacement, alors que le
   * même refus sur un vol unique payait — la propriété ne tenait que sur le cas simple.
   */
  test('une réauthentification pendant l’accusé : le refus post-écriture paie quand même, une fois', async () => {
    const acks = [] as Array<(value: unknown) => void>;
    const thenable = { then: (resolve: (value: unknown) => void) => void acks.push(resolve) };
    const microphone = track('audio');
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: thenable }, acquireMedia: async () => stream([microphone]) });

    const joined = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();
    h.binding.authenticated();
    await flush();
    expect(acks).toHaveLength(2);
    expect(departures(h.requested)).toHaveLength(0);

    acks[0]?.({ success: false, error: { code: 'Participant not found after joining', message: 'x' } });
    acks[1]?.({ success: false, error: { code: 'Failed to join call', message: 'x' } });
    await joined;
    await flush();

    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
  });

  test('une réauthentification pendant l’accusé dont la REJOINTE aboutit : aucun départ, le lecteur est dans l’appel', async () => {
    const acks = [] as Array<(value: unknown) => void>;
    const thenable = { then: (resolve: (value: unknown) => void) => void acks.push(resolve) };
    const microphone = track('audio');
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: thenable }, acquireMedia: async () => stream([microphone]) });

    const joined = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();
    h.binding.authenticated();
    await flush();

    acks[1]?.({ success: true, data: { callSession: { participants: [] }, iceServers: [] } });
    await flush();
    acks[0]?.({ success: false, error: { code: 'Participant not found after joining', message: 'x' } });
    await joined;
    await flush();

    expect(departures(h.requested)).toHaveLength(0);
    expect(h.call()?.phase.kind).not.toBe('ended');
  });

  /**
   * **LE DÉPART PART APRÈS L'ACCUSÉ, JAMAIS AVANT** — avant, il croiserait la
   * participation que la passerelle est en train de créer (#22196).
   */
  test('aucun départ pendant l’attente de l’accusé', async () => {
    let settle: (value: unknown) => void = () => undefined;
    const ack = new Promise<unknown>((resolve) => (settle = resolve));
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: ack } });
    const joined = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();
    expect(departures(h.requested)).toHaveLength(0);

    settle({ success: false, error: { code: 'Participant not found after joining', message: 'x' } });
    await joined;

    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
  });
});
