import { describe, expect, test } from 'bun:test';

import { createJoinFlights, REFUS_QUI_PROUVE_LA_FIN } from './join-flights';

const JOINED = { ok: true } as const;
const REFUSED = { ok: false, code: 'CALL_ENDED' } as const;
/* La passerelle met un code à TOUTE exception de `call:join` (`parseCallHandlerError`) :
   ceux-ci ne disent RIEN de l'appel, et l'un d'eux est levé APRÈS la création de la
   participation (« Participant not found after joining », `CallEventsHandler`). */
const REFUS_SANS_PREUVE = ['RATE_LIMIT_EXCEEDED', 'INTERNAL', 'VALIDATION_ERROR', 'Participant not found after joining'] as const;
/* Ceux-là PROUVENT qu'il n'y a plus rien à quitter. */
const REFUS_QUI_PROUVE = ['CALL_ENDED', 'CALL_NOT_FOUND', 'CALL_NOT_ACTIVE'] as const;
const NO_ACK = { ok: false, code: 'NO_ACK' } as const;

describe('les jointures en vol', () => {
  test('une jointure qui n’a pas été abandonnée rend la main à son hôte', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    expect(flights.settle(ticket, JOINED, null)).toEqual({ kind: 'current', depart: null });
  });

  test('rien en vol : un raccroché n’est pas différé', () => {
    expect(createJoinFlights().abandon('call:end')).toBe(false);
  });

  test('une jointure abandonnée doit son départ une fois l’accusé positif reçu', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    expect(flights.abandon('call:end')).toBe(true);
    expect(flights.settle(ticket, JOINED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('un accusé absent vaut une admission possible : le départ part', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    flights.abandon('call:leave');
    expect(flights.settle(ticket, NO_ACK, null)).toEqual({ kind: 'abandoned', depart: 'call:leave' });
  });

  test('un refus ne crée aucune participation : aucun départ', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    flights.abandon('call:end');
    expect(flights.settle(ticket, REFUSED, null)).toEqual({ kind: 'abandoned', depart: null });
  });

  test('le même appel vivant de nouveau : l’accusé abandonné ne le quitte pas', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    flights.abandon('call:end');
    expect(flights.settle(ticket, JOINED, 'call-7')).toEqual({ kind: 'abandoned', depart: null });
  });

  test('un autre appel vivant n’efface pas le départ dû au premier', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    flights.abandon('call:end');
    expect(flights.settle(ticket, JOINED, 'call-9')).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('un départ ne se règle qu’une fois', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    flights.abandon('call:end');
    flights.settle(ticket, JOINED, null);
    expect(flights.settle(ticket, JOINED, null)).toEqual({ kind: 'abandoned', depart: null });
  });

  test('une fin PROUVÉE oublie la jointure en vol sans lui devoir de départ', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    flights.forget();
    expect(flights.abandon('call:end')).toBe(false);
    expect(flights.settle(ticket, JOINED, null)).toEqual({ kind: 'abandoned', depart: null });
  });

  test('deux jointures abandonnées du même appel : un seul départ, au règlement de la dernière', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    const second = flights.begin('call-7');
    flights.abandon('call:end');
    expect(flights.settle(first, JOINED, null)).toEqual({ kind: 'abandoned', depart: null });
    expect(flights.settle(second, JOINED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('une jointure d’un autre appel ne retient pas le départ dû', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    flights.begin('call-9');
    expect(flights.settle(first, JOINED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('accusés inversés : le départ attend le règlement de la première jointure', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    const second = flights.begin('call-7');
    flights.abandon('call:end');
    expect(flights.settle(second, JOINED, null)).toEqual({ kind: 'abandoned', depart: null });
    expect(flights.settle(first, JOINED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('une jointure admise suffit : le refus de la suivante ne retire pas le départ', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    const second = flights.begin('call-7');
    flights.abandon('call:end');
    flights.settle(first, JOINED, null);
    expect(flights.settle(second, REFUSED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('une rejointe qui aboutit annule le départ, même réglée avant l’accusé abandonné', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    const second = flights.begin('call-7');
    expect(flights.settle(second, JOINED, 'call-7')).toEqual({ kind: 'current', depart: null });
    expect(flights.settle(first, JOINED, null)).toEqual({ kind: 'abandoned', depart: null });
  });

  test('une rejointe refusée rend le départ dû par la jointure abandonnée admise', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    const second = flights.begin('call-7');
    expect(flights.settle(first, JOINED, 'call-7')).toEqual({ kind: 'abandoned', depart: null });
    expect(flights.settle(second, REFUSED, 'call-7')).toEqual({ kind: 'current', depart: 'call:end' });
  });

  test('une admission déjà comptée survit au raccroché de la rejointe suivante', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    const second = flights.begin('call-7');
    flights.settle(first, JOINED, 'call-7');
    flights.abandon('call:end');
    expect(flights.settle(second, REFUSED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('une rejointe sans accusé ne vaut pas rejointe : la participation admise est quittée', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    const second = flights.begin('call-7');
    flights.settle(first, JOINED, 'call-7');
    expect(flights.settle(second, NO_ACK, 'call-7')).toEqual({ kind: 'current', depart: 'call:end' });
  });

  test('une rejointe aboutie puis quittée n’efface pas le départ d’une jointure abandonnée ensuite', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    flights.settle(flights.begin('call-7'), JOINED, 'call-7');
    const third = flights.begin('call-7');
    flights.abandon('call:end');
    flights.settle(first, REFUSED, null);
    expect(flights.settle(third, JOINED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('une jointure oubliée par une fin prouvée ne compte pas comme admise', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    const second = flights.begin('call-7');
    flights.forget();
    flights.settle(first, REFUSED, null);
    expect(flights.settle(second, JOINED, null)).toEqual({ kind: 'abandoned', depart: null });
  });

  test('un départ réglé ne se redoit pas à la jointure suivante du même appel', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    const second = flights.begin('call-7');
    flights.abandon('call:end');
    flights.settle(first, JOINED, null);
    flights.settle(second, JOINED, null);
    const third = flights.begin('call-7');
    expect(flights.settle(third, REFUSED, null)).toEqual({ kind: 'current', depart: null });
  });
  test('une jointure courante sans accusé doit son départ : la passerelle a pu l’admettre (#22437)', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    expect(flights.settle(ticket, NO_ACK, 'call-7')).toEqual({ kind: 'current', depart: 'call:end' });
  });

  test('une jointure courante refusée ou admise ne doit aucun départ', () => {
    const flights = createJoinFlights();
    expect(flights.settle(flights.begin('call-7'), REFUSED, 'call-7')).toEqual({ kind: 'current', depart: null });
    expect(flights.settle(flights.begin('call-7'), JOINED, 'call-7')).toEqual({ kind: 'current', depart: null });
  });

  test('une jointure courante sans accusé attend le dernier accusé du même appel, puis part une fois', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    const second = flights.begin('call-7');
    expect(flights.settle(second, NO_ACK, 'call-7')).toEqual({ kind: 'current', depart: null });
    expect(flights.settle(first, REFUSED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('une jointure courante sans accusé, réglée, ne se redoit pas', () => {
    const flights = createJoinFlights();
    flights.settle(flights.begin('call-7'), NO_ACK, 'call-7');
    expect(flights.settle(flights.begin('call-7'), REFUSED, null)).toEqual({ kind: 'current', depart: null });
  });
});

describe('le départ dû d’une jointure courante perdue (#22437)', () => {
  test('il garde l’événement choisi au raccroché d’une jointure du même appel encore en vol', () => {
    const flights = createJoinFlights();
    const abandoned = flights.begin('call-7');
    flights.abandon('call:leave');
    const lost = flights.begin('call-7');
    expect(flights.settle(lost, NO_ACK, null)).toEqual({ kind: 'current', depart: null });
    expect(flights.settle(abandoned, REFUSED, null)).toEqual({ kind: 'abandoned', depart: 'call:leave' });
  });
});

/**
 * **UNE JOINTURE EN VOL DOIT SON DÉPART, SAUF PREUVE QUE L'APPEL EST FINI** (#23429).
 *
 * `admitted` ne reconnaissait que deux issues comme « la passerelle a pu admettre la
 * jointure » : un accusé positif, et l'absence d'accusé. Or la passerelle met un code à
 * TOUTE exception de `call:join` (`parseCallHandlerError`,
 * `services/gateway/src/socketio/utils/call-error-parsing.ts`) — `RATE_LIMIT_EXCEEDED`,
 * `INTERNAL`, `VALIDATION_ERROR`, et « Participant not found after joining », levé APRÈS
 * que `joinCall` a créé la participation. Raccroché pendant l'attente, puis l'un de ces
 * refus : aucun `call:end` ne partait. L'appelant sonnait jusqu'au délai, le journal
 * disait « manqué », et une participation fantôme restait jusqu'au balayage des
 * battements (~120 s).
 *
 * Le défaut n'est donc pas une liste trop courte : c'est le SENS du défaut. On renonce au
 * départ dû seulement quand la passerelle a PROUVÉ qu'il n'y a plus rien à quitter.
 */
describe('le départ dû d’une jointure abandonnée, face au refus de la passerelle', () => {
  for (const code of REFUS_SANS_PREUVE)
    test(`« ${code} » ne prouve rien de l’appel : le départ dû part`, () => {
      const flights = createJoinFlights();
      const ticket = flights.begin('call-7');
      flights.abandon('call:end');
      expect(flights.settle(ticket, { ok: false, code }, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
    });

  for (const code of REFUS_QUI_PROUVE)
    test(`« ${code} » prouve qu’il n’y a plus rien à quitter : aucun départ`, () => {
      const flights = createJoinFlights();
      const ticket = flights.begin('call-7');
      flights.abandon('call:end');
      expect(flights.settle(ticket, { ok: false, code }, null)).toEqual({ kind: 'abandoned', depart: null });
    });

  test('un refus sans preuve sur une jointure JAMAIS abandonnée ne doit aucun départ — rien n’a été quitté', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    expect(flights.settle(ticket, { ok: false, code: 'INTERNAL' }, null)).toEqual({ kind: 'current', depart: null });
  });
});

/**
 * **LE SENS DANGEREUX DU JEU DE PREUVE** (audit adversarial de #23429).
 *
 * Les témoins ci-dessus nomment quatre codes qui ne prouvent rien et trois qui
 * prouvent. Aucun ne tombait quand on ÉLARGISSAIT le jeu de preuve — mesuré : y
 * ajouter `MAX_PARTICIPANTS_REACHED`, `NOT_A_PARTICIPANT` et
 * `CALL_STATE_CONFLICT`, trois codes que `call:join` rend RÉELLEMENT, laissait
 * 28 verts et 0 rouge. Le seul garde-fou était une liste littérale recopiée de
 * la production : un témoin qui recopie la constante qu'il juge.
 *
 * Celui-ci garde l'autre sens. Il énumère les codes que la passerelle peut
 * rendre à `call:join` — relevés sur `CallEventsHandler` et `CallService` — et
 * exige que CHACUN, hors des trois preuves, doive son départ. Élargir le jeu de
 * preuve le fait tomber, et c'est le but : l'élargissement rouvre le fantôme, il
 * ne se fait pas sans instruire le code qu'on déplace.
 */
const CODES_DE_LA_PASSERELLE = [
  'NOT_AUTHENTICATED',
  'PERMISSION_DENIED',
  'RATE_LIMIT_EXCEEDED',
  'VALIDATION_ERROR',
  'NOT_A_PARTICIPANT',
  'MAX_PARTICIPANTS_REACHED',
  'CALL_STATE_CONFLICT',
  'Participant not found after joining',
  'NO_ACK',
  'UNKNOWN',
] as const;

describe('élargir le jeu de preuve rouvre le fantôme — le sens dangereux est gardé', () => {
  for (const code of CODES_DE_LA_PASSERELLE)
    test(`« ${code} » n'est PAS une preuve : le départ dû part`, () => {
      const flights = createJoinFlights();
      const ticket = flights.begin('call-7');
      flights.abandon('call:end');
      expect(flights.settle(ticket, { ok: false, code }, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
    });

  test('le jeu de preuve compte EXACTEMENT trois codes — en ajouter un se décide, ne se glisse pas', () => {
    expect([...REFUS_QUI_PROUVE_LA_FIN].sort()).toEqual(['CALL_ENDED', 'CALL_NOT_ACTIVE', 'CALL_NOT_FOUND']);
  });
});

/**
 * **`forget()` NE JETTE PAS UNE DETTE DÉJÀ INSCRITE** (audit adversarial).
 *
 * Elle ne remet que `current` à `null` ; `dues` et `pending` survivent. C'est ce
 * qui rend `resetToIdle` sûr — le moteur l'appelle au démarrage de l'appel
 * SUIVANT, et la dette du précédent doit encore partir à l'arrivée de son accusé
 * tardif. Aucun témoin ne le disait : une mutation qui faisait aussi vider
 * `dues` passait au VERT, et #23443 revenait en silence.
 */
describe('la dette survit à la remise à zéro du moteur', () => {
  test('une dette inscrite par abandon part encore après un forget()', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    expect(flights.abandon('call:end')).toBe(true);

    flights.forget();

    expect(flights.settle(ticket, JOINED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('un forget() sur une jointure SANS dette ne lui en crée pas', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');

    flights.forget();

    expect(flights.settle(ticket, JOINED, null)).toEqual({ kind: 'abandoned', depart: null });
  });
});
