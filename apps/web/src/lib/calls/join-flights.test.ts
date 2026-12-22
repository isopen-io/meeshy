import { describe, expect, test } from 'bun:test';

import { CALL_JOIN_REFUSAL_BY_CODE, type CallJoinRefusalProof } from '@meeshy/shared/types/call-join-refusal';

import { createJoinFlights, type JoinAckOutcome } from './join-flights';

/** Les codes d'une classe, DÉRIVÉS de la table partagée — jamais recopiés ici. */
const codesDe = (proof: CallJoinRefusalProof): ReadonlyArray<string> =>
  Object.entries(CALL_JOIN_REFUSAL_BY_CODE).filter(([, classe]) => classe === proof).map(([code]) => code);

const JOINED = { ok: true } as const;
const REFUSED = { ok: false, code: 'CALL_ENDED' } as const;
/* La passerelle met un code à TOUTE exception de `call:join` (`parseCallHandlerError`) :
   ceux-ci ne disent RIEN de l'appel, et l'un d'eux est levé APRÈS la création de la
   participation (« Participant not found after joining », `CallEventsHandler`). */
const REFUS_SANS_PREUVE = ['INTERNAL', 'Failed to join call', 'Participant not found after joining'] as const;
/* Ceux-là PROUVENT qu'il n'y a plus rien à quitter (#23429), qu'aucune ligne n'a été
   écrite (#23460), ou qu'ils ont été opposés à la PORTE avant tout (#23524). */
const REFUS_QUI_PROUVE = [
  'CALL_ENDED',
  'CALL_NOT_FOUND',
  'CALL_NOT_ACTIVE',
  'NOT_A_PARTICIPANT',
  'MAX_PARTICIPANTS_REACHED',
  'CALL_STATE_CONFLICT',
  'NOT_AUTHENTICATED',
  'PERMISSION_DENIED',
  'RATE_LIMIT_EXCEEDED',
  'VALIDATION_ERROR',
] as const;
const NO_ACK = { ok: false, code: 'NO_ACK' } as const;

describe('les jointures en vol', () => {
  test('une jointure qui n’a pas été abandonnée rend la main à son hôte', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7', 'ferme-l-appel');
    expect(flights.settle(ticket, JOINED, null)).toEqual({ kind: 'current', depart: null });
  });

  test('rien en vol : un raccroché n’est pas différé', () => {
    expect(createJoinFlights().abandon('call:end')).toBe(false);
  });

  test('une jointure abandonnée doit son départ une fois l’accusé positif reçu', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7', 'ferme-l-appel');
    expect(flights.abandon('call:end')).toBe(true);
    expect(flights.settle(ticket, JOINED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('un accusé absent vaut une admission possible : le départ part', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:leave');
    expect(flights.settle(ticket, NO_ACK, null)).toEqual({ kind: 'abandoned', depart: 'call:leave' });
  });

  test('un refus ne crée aucune participation : aucun départ', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    expect(flights.settle(ticket, REFUSED, null)).toEqual({ kind: 'abandoned', depart: null });
  });

  test('le même appel vivant de nouveau : l’accusé abandonné ne le quitte pas', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    expect(flights.settle(ticket, JOINED, 'call-7')).toEqual({ kind: 'abandoned', depart: null });
  });

  test('un autre appel vivant n’efface pas le départ dû au premier', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    expect(flights.settle(ticket, JOINED, 'call-9')).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('un départ ne se règle qu’une fois', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    flights.settle(ticket, JOINED, null);
    expect(flights.settle(ticket, JOINED, null)).toEqual({ kind: 'abandoned', depart: null });
  });

  test('une fin PROUVÉE oublie la jointure en vol sans lui devoir de départ', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7', 'ferme-l-appel');
    flights.forget();
    expect(flights.abandon('call:end')).toBe(false);
    expect(flights.settle(ticket, JOINED, null)).toEqual({ kind: 'abandoned', depart: null });
  });

  test('deux jointures abandonnées du même appel : un seul départ, au règlement de la dernière', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    const second = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    expect(flights.settle(first, JOINED, null)).toEqual({ kind: 'abandoned', depart: null });
    expect(flights.settle(second, JOINED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('une jointure d’un autre appel ne retient pas le départ dû', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    flights.begin('call-9', 'ferme-l-appel');
    expect(flights.settle(first, JOINED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('accusés inversés : le départ attend le règlement de la première jointure', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    const second = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    expect(flights.settle(second, JOINED, null)).toEqual({ kind: 'abandoned', depart: null });
    expect(flights.settle(first, JOINED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('une jointure admise suffit : le refus de la suivante ne retire pas le départ', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    const second = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    flights.settle(first, JOINED, null);
    expect(flights.settle(second, REFUSED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('une rejointe qui aboutit annule le départ, même réglée avant l’accusé abandonné', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    const second = flights.begin('call-7', 'ferme-l-appel');
    expect(flights.settle(second, JOINED, 'call-7')).toEqual({ kind: 'current', depart: null });
    expect(flights.settle(first, JOINED, null)).toEqual({ kind: 'abandoned', depart: null });
  });

  test('une rejointe refusée rend le départ dû par la jointure abandonnée admise', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    const second = flights.begin('call-7', 'ferme-l-appel');
    expect(flights.settle(first, JOINED, 'call-7')).toEqual({ kind: 'abandoned', depart: null });
    expect(flights.settle(second, REFUSED, 'call-7')).toEqual({ kind: 'current', depart: 'call:end' });
  });

  test('une admission déjà comptée survit au raccroché de la rejointe suivante', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    const second = flights.begin('call-7', 'ferme-l-appel');
    flights.settle(first, JOINED, 'call-7');
    flights.abandon('call:end');
    expect(flights.settle(second, REFUSED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('une rejointe sans accusé ne vaut pas rejointe : la participation admise est quittée', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    const second = flights.begin('call-7', 'ferme-l-appel');
    flights.settle(first, JOINED, 'call-7');
    expect(flights.settle(second, NO_ACK, 'call-7')).toEqual({ kind: 'current', depart: 'call:end' });
  });

  test('une rejointe aboutie puis quittée n’efface pas le départ d’une jointure abandonnée ensuite', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    flights.settle(flights.begin('call-7', 'ferme-l-appel'), JOINED, 'call-7');
    const third = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    flights.settle(first, REFUSED, null);
    expect(flights.settle(third, JOINED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('une jointure oubliée par une fin prouvée ne compte pas comme admise', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    const second = flights.begin('call-7', 'ferme-l-appel');
    flights.forget();
    flights.settle(first, REFUSED, null);
    expect(flights.settle(second, JOINED, null)).toEqual({ kind: 'abandoned', depart: null });
  });

  test('un départ réglé ne se redoit pas à la jointure suivante du même appel', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    const second = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    flights.settle(first, JOINED, null);
    flights.settle(second, JOINED, null);
    const third = flights.begin('call-7', 'ferme-l-appel');
    expect(flights.settle(third, REFUSED, null)).toEqual({ kind: 'current', depart: null });
  });
  test('une jointure courante sans accusé doit son départ : la passerelle a pu l’admettre (#22437)', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7', 'ferme-l-appel');
    expect(flights.settle(ticket, NO_ACK, 'call-7')).toEqual({ kind: 'current', depart: 'call:end' });
  });

  test('une jointure courante refusée ou admise ne doit aucun départ', () => {
    const flights = createJoinFlights();
    expect(flights.settle(flights.begin('call-7', 'ferme-l-appel'), REFUSED, 'call-7')).toEqual({ kind: 'current', depart: null });
    expect(flights.settle(flights.begin('call-7', 'ferme-l-appel'), JOINED, 'call-7')).toEqual({ kind: 'current', depart: null });
  });

  test('une jointure courante sans accusé attend le dernier accusé du même appel, puis part une fois', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    const second = flights.begin('call-7', 'ferme-l-appel');
    expect(flights.settle(second, NO_ACK, 'call-7')).toEqual({ kind: 'current', depart: null });
    expect(flights.settle(first, REFUSED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('une jointure courante sans accusé, réglée, ne se redoit pas', () => {
    const flights = createJoinFlights();
    flights.settle(flights.begin('call-7', 'ferme-l-appel'), NO_ACK, 'call-7');
    expect(flights.settle(flights.begin('call-7', 'ferme-l-appel'), REFUSED, null)).toEqual({ kind: 'current', depart: null });
  });
});

describe('le départ dû d’une jointure courante perdue (#22437)', () => {
  test('il garde l’événement choisi au raccroché d’une jointure du même appel encore en vol', () => {
    const flights = createJoinFlights();
    const abandoned = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:leave');
    const lost = flights.begin('call-7', 'ferme-l-appel');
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
      const ticket = flights.begin('call-7', 'ferme-l-appel');
      flights.abandon('call:end');
      expect(flights.settle(ticket, { ok: false, code }, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
    });

  for (const code of REFUS_QUI_PROUVE)
    test(`« ${code} » prouve qu’il n’y a plus rien à quitter : aucun départ`, () => {
      const flights = createJoinFlights();
      const ticket = flights.begin('call-7', 'ferme-l-appel');
      flights.abandon('call:end');
      expect(flights.settle(ticket, { ok: false, code }, null)).toEqual({ kind: 'abandoned', depart: null });
    });

  /**
   * **CE TÉMOIN GELAIT LE DÉFAUT DE #23458, ET IL A CHANGÉ DE VERDICT.** Il affirmait
   * « rien n'a été quitté » d'un refus que RIEN ne prouve pré-écriture : « INTERNAL »
   * n'est pas un code de la passerelle, c'est la forme que prend toute levée attrapée
   * par son `catch` — y compris celles du bloc POST-écriture. Un vol courant refusé
   * ainsi doit donc son départ ; le cas où il ne doit rien est celui d'une preuve, et il
   * est gardé par le `describe` « le départ dû d'une jointure COURANTE refusée ».
   */
  test('un refus sans preuve sur une jointure JAMAIS abandonnée doit son départ — la ligne a peut-être été écrite', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7', 'ferme-l-appel');
    expect(flights.settle(ticket, { ok: false, code: 'INTERNAL' }, null)).toEqual({ kind: 'current', depart: 'call:end' });
  });
});

/**
 * **LE SENS DANGEREUX DU JEU DE PREUVE** (audit adversarial de #23429).
 *
 * Les témoins ci-dessus nomment des codes qui ne prouvent rien et d'autres qui prouvent.
 * Aucun ne tombait quand on ÉLARGISSAIT le jeu de preuve — mesuré : y ajouter
 * `MAX_PARTICIPANTS_REACHED`, `NOT_A_PARTICIPANT` et `CALL_STATE_CONFLICT` laissait 28
 * verts et 0 rouge. Le seul garde-fou était une liste littérale recopiée de la
 * production : un témoin qui recopie la constante qu'il juge.
 *
 * Celui-ci garde l'autre sens. Il énumère les codes que la passerelle peut rendre à
 * `call:join` HORS du jeu de preuve — relevés sur `CallEventsHandler` et `CallService` —
 * et exige que CHACUN doive son départ. Élargir le jeu le fait tomber, et c'est le but :
 * l'élargissement rouvre le fantôme, il ne se fait pas sans instruire le code qu'on
 * déplace.
 *
 * **Les trois codes que #23460 a instruits y étaient, et ils en sont sortis** : leur
 * preuve est écrite site par site dans `packages/shared/types/call-join-refusal.ts`, et
 * ils ont rejoint la table du haut. Les quatre refus de PORTE restent ici bien qu'ils
 * prouvent aussi l'absence de ligne — leur entrée est #23524, et ce témoin est ce qui
 * l'obligera à s'instruire.
 */
const CODES_DE_LA_PASSERELLE_SANS_PREUVE = [
  'Participant not found after joining',
  'Failed to join call',
  'NO_ACK',
  'UNKNOWN',
] as const;

describe('élargir le jeu de preuve rouvre le fantôme — le sens dangereux est gardé', () => {
  for (const code of CODES_DE_LA_PASSERELLE_SANS_PREUVE)
    test(`« ${code} » n'est PAS une preuve : le départ dû part`, () => {
      const flights = createJoinFlights();
      const ticket = flights.begin('call-7', 'ferme-l-appel');
      flights.abandon('call:end');
      expect(flights.settle(ticket, { ok: false, code }, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
    });

  test('le jeu de preuve compte EXACTEMENT dix codes — en ajouter un se décide, ne se glisse pas', () => {
    expect([...codesDe('rien-a-quitter'), ...codesDe('aucune-ligne')].sort()).toEqual(
      [
        'CALL_ENDED',
        'CALL_NOT_ACTIVE',
        'CALL_NOT_FOUND',
        'CALL_STATE_CONFLICT',
        'MAX_PARTICIPANTS_REACHED',
        'NOT_AUTHENTICATED',
        'NOT_A_PARTICIPANT',
        'PERMISSION_DENIED',
        'RATE_LIMIT_EXCEEDED',
        'VALIDATION_ERROR',
      ].sort(),
    );
  });
});

/**
 * **UNE JOINTURE JAMAIS ABANDONNÉE DOIT SON DÉPART SI LE REFUS N'A RIEN PROUVÉ**
 * (#23458). Le défaut de cette question est l'INVERSE de celui d'au-dessus, et c'est ce
 * qui le rend sûr : un refus post-écriture n'a pas de code à lui, donc une loi qui
 * n'énumérerait que des codes connus laisserait passer exactement la famille qui crée
 * des fantômes.
 */
describe('le départ dû d’une jointure COURANTE refusée', () => {
  for (const code of ['Participant not found after joining', 'Failed to join call', 'adapter timeout', 'NO_ACK'] as const)
    test(`« ${code} » n'a rien prouvé : la ligne peut-être écrite est quittée`, () => {
      const flights = createJoinFlights();
      const ticket = flights.begin('call-7', 'ferme-l-appel');
      expect(flights.settle(ticket, { ok: false, code }, null)).toEqual({ kind: 'current', depart: 'call:end' });
    });

  for (const code of [...codesDe('rien-a-quitter'), ...codesDe('aucune-ligne')])
    test(`« ${code} » prouve qu'aucune ligne n'a été laissée : aucun départ`, () => {
      const flights = createJoinFlights();
      const ticket = flights.begin('call-7', 'ferme-l-appel');
      expect(flights.settle(ticket, { ok: false, code }, null)).toEqual({ kind: 'current', depart: null });
    });

  /**
   * **LA DÉCLARATION DE L'APPELANT DÉCIDE, ET SON ABSENCE N'EST PAS UNE OPTION**
   * (#23458). La rejointe de RECONNEXION est le seul chemin dont un refus laisse l'appel
   * vivant : son rappel ne traite que `CALL_ENDED` et ignore tout autre code, par
   * décision — la personne EST dans l'appel. Lui faire contracter la dette enverrait
   * `call:end` pour un appel EN COURS, c'est-à-dire pire que le fantôme qu'on corrige.
   */
  for (const code of ['Participant not found after joining', 'Failed to join call', 'NO_ACK'] as const)
    test(`« ${code} » sur un chemin dont le refus LAISSE l'appel vivant : aucun départ`, () => {
      const flights = createJoinFlights();
      const ticket = flights.begin('call-7', 'laisse-l-appel-vivant');
      expect(flights.settle(ticket, { ok: false, code }, 'call-7')).toEqual({ kind: 'current', depart: null });
    });

  test('la déclaration ne dispense PAS un vol abandonné de sa dette — le raccroché l’a inscrite', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7', 'laisse-l-appel-vivant');
    expect(flights.abandon('call:end')).toBe(true);
    expect(flights.settle(ticket, { ok: false, code: 'Participant not found after joining' }, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  /**
   * **UN VOL SUPPLANTÉ DOIT SA DETTE, ET ELLE ATTEND LE DERNIER ACCUSÉ** (audit
   * adversarial de #23458). `begin()` écrase `current` sans régler le vol qu'il
   * remplace : celui-ci reste dans `pending`, non abandonné et sans dette. Le premier
   * jet exigeait `isCurrent`, donc il ne payait RIEN — alors qu'un vol unique payait.
   *
   * Atteignable : le rappel de `listenCallEvents` part à CHAQUE réauthentification, et
   * sa garde passe en phase `connecting`, c'est-à-dire pendant que `joinExisting`,
   * `joinLive` ou `accept` attendent leur accusé.
   */
  test('un vol SUPPLANTÉ par un vol qui laisse l’appel vivant : la dette attend, puis part UNE fois', () => {
    const flights = createJoinFlights();
    const supplante = flights.begin('call-7', 'ferme-l-appel');
    const suivant = flights.begin('call-7', 'laisse-l-appel-vivant');

    expect(flights.settle(supplante, { ok: false, code: 'Participant not found after joining' }, null)).toEqual({ kind: 'abandoned', depart: null });
    expect(flights.settle(suivant, { ok: false, code: 'Failed to join call' }, null)).toEqual({ kind: 'current', depart: 'call:end' });
  });

  test('un vol SUPPLANTÉ dont le successeur REJOINT l’appel ne le quitte pas : le lecteur y est', () => {
    const flights = createJoinFlights();
    const supplante = flights.begin('call-7', 'ferme-l-appel');
    const suivant = flights.begin('call-7', 'laisse-l-appel-vivant');

    expect(flights.settle(suivant, JOINED, 'call-7')).toEqual({ kind: 'current', depart: null });
    expect(flights.settle(supplante, { ok: false, code: 'Participant not found after joining' }, 'call-7')).toEqual({ kind: 'abandoned', depart: null });
  });

  test('l’accusé du supplanté arrive LE DERNIER : son successeur a rejoint, donc aucun départ', () => {
    const flights = createJoinFlights();
    const supplante = flights.begin('call-7', 'ferme-l-appel');
    const suivant = flights.begin('call-7', 'laisse-l-appel-vivant');

    expect(flights.settle(supplante, { ok: false, code: 'Participant not found after joining' }, 'call-7')).toEqual({ kind: 'abandoned', depart: null });
    expect(flights.settle(suivant, JOINED, 'call-7')).toEqual({ kind: 'current', depart: null });
  });

  /**
   * **`forget()` NE DOIT PAS NON PLUS EFFACER LA DETTE D'UN VOL EN COURS** (même audit).
   * Son doc-comment affirme « toute FIN passe par `abandon`, qui garde la dette » : c'est
   * faux de `retry`, `dispose` et `decline`, qui atteignent `resetToIdle` sans garde de
   * phase. Un vol oublié n'est ni courant ni abandonné — il ne payait rien.
   */
  test('un vol OUBLIÉ par forget() doit encore son départ', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7', 'ferme-l-appel');
    flights.forget();
    expect(flights.settle(ticket, { ok: false, code: 'Participant not found after joining' }, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('un accusé POSITIF ne doit évidemment rien', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7', 'ferme-l-appel');
    expect(flights.settle(ticket, JOINED, null)).toEqual({ kind: 'current', depart: null });
  });

  test('une autre jointure du même appel est encore en vol : le départ attend le DERNIER accusé', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    const second = flights.begin('call-7', 'ferme-l-appel');
    expect(flights.settle(second, { ok: false, code: 'Participant not found after joining' }, null)).toEqual({ kind: 'current', depart: null });
    expect(flights.settle(first, JOINED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('la dette d’un refus courant reprend l’événement de celle qu’un abandon avait inscrite', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:leave');
    flights.settle(first, JOINED, null);
    const second = flights.begin('call-7', 'ferme-l-appel');
    expect(flights.settle(second, { ok: false, code: 'Participant not found after joining' }, null)).toEqual({ kind: 'current', depart: 'call:end' });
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
    const ticket = flights.begin('call-7', 'ferme-l-appel');
    expect(flights.abandon('call:end')).toBe(true);

    flights.forget();

    expect(flights.settle(ticket, JOINED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('un forget() sur une jointure SANS dette ne lui en crée pas', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7', 'ferme-l-appel');

    flights.forget();

    expect(flights.settle(ticket, JOINED, null)).toEqual({ kind: 'abandoned', depart: null });
  });
});

/**
 * **UN APPEL VIVANT SANS VOL EN COURS NE PROUVE PAS QUE LE LECTEUR Y EST** (#23393,
 * réserve 2 de la QA du lot #22438).
 *
 * `settle` renonçait à la dette dès que `liveCallId` nommait l'appel. Mais `liveCallId`
 * dit que l'appel est vivant LOCALEMENT, pas qu'une jointure a abouti — et la seule
 * preuve qu'une jointure a abouti est `rejoined`, posé par un accusé POSITIF.
 *
 * Les deux cas légitimes étaient déjà couverts sans ce terme :
 *   - une autre jointure du même appel ENCORE EN VOL fait ATTENDRE la dette
 *     (`pending.some`) — témoin « une rejointe refusée rend le départ dû » ;
 *   - une jointure qui a ABOUTI la fait RENONCER (`rejoined`) — témoin « une rejointe
 *     qui aboutit annule le départ ».
 *
 * Reste la fenêtre que ce `describe` garde : l'appel est vivant et sa rejointe **n'a pas
 * encore commencé** (micro en cours d'acquisition), donc il n'y a ni vol en vol ni
 * jointure aboutie. La dette y était SOLDÉE sans départ, et si la rejointe était ensuite
 * refusée, la participation admise par le vol abandonné restait ouverte côté serveur —
 * et un fantôme qui ne BAT jamais tient la session ouverte jusqu'au plafond horaire
 * (#23535). Elle ATTEND désormais le verdict de la rejointe.
 *
 * L'asymétrie qui rend « attendre » sûr : une dette tenue ne peut PAS raccrocher un appel
 * vivant — au pire elle n'est jamais payée, ce qui est l'état d'avant ce lot. La renoncer
 * sur une présomption, si.
 */
describe('un appel vivant sans vol en cours ne prouve pas que le lecteur y est (#23393)', () => {
  test('rejointe pas encore commencée puis REFUSÉE : exactement un départ, après le refus', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');

    // L'appel est de nouveau vivant, mais sa rejointe n'a pas commencé : aucun vol.
    expect(flights.settle(first, JOINED, 'call-7')).toEqual({ kind: 'abandoned', depart: null });

    // Puis elle commence, et la passerelle la refuse.
    const second = flights.begin('call-7', 'ferme-l-appel');
    expect(flights.settle(second, REFUSED, 'call-7')).toEqual({ kind: 'current', depart: 'call:end' });
  });

  test('rejointe pas encore commencée puis ABOUTIE : toujours aucun départ', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');

    expect(flights.settle(first, JOINED, 'call-7')).toEqual({ kind: 'abandoned', depart: null });

    const second = flights.begin('call-7', 'ferme-l-appel');
    expect(flights.settle(second, JOINED, 'call-7')).toEqual({ kind: 'current', depart: null });
  });

  /**
   * **EXACTEMENT UN `call:end`** — le critère de l'issue. La dette tenue se paie au refus
   * de la rejointe, et une tentative SUIVANTE refusée de la même façon ne la repaie pas :
   * elle a été éteinte par son paiement.
   *
   * Le troisième vol ne doit rien par lui-même, et c'est la loi du refus qui le dit :
   * `CALL_ENDED` est classé `rien-a-quitter`
   * (`@meeshy/shared/types/call-join-refusal`), donc il PROUVE qu'aucune ligne n'a été
   * écrite. Le premier jet de ce témoin attendait `call:end` une seconde fois — c'était
   * le témoin qui avait tort, pas le registre.
   */
  test('la dette tenue se paie une fois, et une tentative suivante ne la repaie pas', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    flights.settle(first, JOINED, 'call-7');

    const second = flights.begin('call-7', 'ferme-l-appel');
    expect(flights.settle(second, REFUSED, 'call-7')).toEqual({ kind: 'current', depart: 'call:end' });

    const third = flights.begin('call-7', 'ferme-l-appel');
    expect(flights.settle(third, REFUSED, 'call-7')).toEqual({ kind: 'current', depart: null });
  });

  /**
   * LA BORNE QUI PROTÈGE UN APPEL VIVANT : une dette tenue ne doit jamais raccrocher
   * quelqu'un qui est DANS l'appel. Une jointure aboutie efface la dette pour de bon,
   * donc un accusé abandonné qui arrive APRÈS ne ressuscite rien.
   */
  test('une jointure aboutie éteint la dette tenue pour de bon', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    flights.settle(first, JOINED, 'call-7');

    const second = flights.begin('call-7', 'ferme-l-appel');
    flights.settle(second, JOINED, 'call-7');

    const third = flights.begin('call-7', 'ferme-l-appel');
    expect(flights.settle(third, REFUSED, 'call-7')).toEqual({ kind: 'current', depart: null });
  });
});

/**
 * CÉDER L'APPEL À UN AUTRE APPAREIL DU COMPTE (#25701, `call:already-answered`). La passerelle
 * clôt la participation PAR UTILISATEUR : un départ de cet onglet terminerait l'appel que le
 * téléphone tient. Les vols cédés ne doivent donc rien, et ne doivent pas non plus tenir la dette
 * d'une jointure ULTÉRIEURE du même appel — un vol cédé n'est plus une « autre jointure en vol ».
 */
describe('céder l’appel à un autre appareil du compte', () => {
  const UNPROVEN: ReadonlyArray<readonly [string, JoinAckOutcome]> = [
    ['accusé perdu', NO_ACK],
    ['refus sans preuve', { ok: false, code: 'INTERNAL' }],
  ];
  UNPROVEN.forEach(([name, ack]) =>
    test(`le vol cédé ne doit aucun départ à son accusé tardif (${name})`, () => {
      const flights = createJoinFlights();
      const ticket = flights.begin('call-7', 'ferme-l-appel');
      flights.renounce('call-7');
      expect(flights.settle(ticket, ack, null)).toEqual({ kind: 'abandoned', depart: null });
    }),
  );

  test('une dette déjà inscrite pour cet appel tombe avec lui', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7', 'ferme-l-appel');
    flights.abandon('call:end');
    flights.renounce('call-7');
    expect(flights.settle(ticket, JOINED, null)).toEqual({ kind: 'abandoned', depart: null });
  });

  test('un vol cédé ne retient pas la dette d’une jointure ultérieure du même appel', () => {
    const flights = createJoinFlights();
    const ceded = flights.begin('call-7', 'ferme-l-appel');
    flights.renounce('call-7');

    const again = flights.begin('call-7', 'ferme-l-appel');
    expect(flights.settle(again, NO_ACK, null)).toEqual({ kind: 'current', depart: 'call:end' });
    expect(flights.settle(ceded, NO_ACK, null)).toEqual({ kind: 'abandoned', depart: null });
  });

  test('les vols et les dettes d’un AUTRE appel restent dus', () => {
    const flights = createJoinFlights();
    const other = flights.begin('call-8', 'ferme-l-appel');
    flights.abandon('call:end');
    flights.begin('call-7', 'ferme-l-appel');
    flights.renounce('call-7');
    expect(flights.settle(other, JOINED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });
});
