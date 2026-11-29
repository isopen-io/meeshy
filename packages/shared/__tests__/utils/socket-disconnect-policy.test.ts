/**
 * #20823 — la loi « qui a fermé, et faut-il rouvrir ? », à UN endroit.
 *
 * Les deux miroirs natifs portaient la PREMIÈRE moitié (le motif) ; le web n'en
 * portait aucune, donc il ne rouvrait jamais. La SECONDE moitié (le code)
 * n'était exprimée par AUCUNE des trois plateformes — mesuré, contre ce que
 * l'issue affirmait.
 */
import { describe, it, expect } from 'vitest';

import {
  RECONNECT_FORBIDDING_ERROR_CODES,
  SERVER_CLOSED_DISCONNECT_REASONS,
  reconnectForbiddenByCode,
  serverClosedTheSocket,
  socketShouldRearm,
} from '../../utils/socket-disconnect-policy.js';

describe('le motif dit QUI a fermé', () => {
  it('les trois orthographes des deux bibliothèques réarment', () => {
    for (const reason of ['io server disconnect', 'Got Disconnect', 'Reconnect Failed']) {
      expect(serverClosedTheSocket(reason)).toBe(true);
    }
  });

  it('une coupure de TRANSPORT ne réarme pas — la bibliothèque la rattrape elle-même', () => {
    for (const reason of ['transport close', 'transport error', 'ping timeout']) {
      expect(serverClosedTheSocket(reason)).toBe(false);
    }
  });

  it('une coupure décidée par l’APP ne réarme jamais — ce serait rouvrir ce qu’elle ferme exprès', () => {
    for (const reason of ['io client disconnect', 'Namespace leave', 'Disconnect']) {
      expect(serverClosedTheSocket(reason)).toBe(false);
    }
  });

  it('un motif ABSENT ne réarme pas', () => {
    expect(serverClosedTheSocket(undefined)).toBe(false);
    expect(serverClosedTheSocket(null)).toBe(false);
  });
});

describe('le code dit S’IL FAUT rouvrir', () => {
  it('les cinq refus définitifs interdisent de réarmer', () => {
    for (const code of ['UPGRADE_REQUIRED', 'ACCOUNT_DELETED', 'SESSION_REVOKED', 'SHARE_LINK_EXPIRED', 'GUEST_ACCESS_REVOKED']) {
      expect(reconnectForbiddenByCode(code)).toBe(true);
    }
  });

  /**
   * Le sens de DÉFAUT, et c'est l'arbitrage du lot : un refus passager qu'on ne
   * rattrape pas laisse un onglet muet POUR TOUJOURS ; un refus définitif qu'on
   * rattrape coûte une boucle que le backoff borne à une tentative toutes les
   * 16 s. On choisit la boucle bornée.
   */
  it('un code INCONNU est tenu pour passager — on réarme', () => {
    for (const code of ['ROOMS_UNAVAILABLE', 'RATE_LIMIT_EXCEEDED', 'QUELQUE_CHOSE_DE_NEUF', undefined, null]) {
      expect(reconnectForbiddenByCode(code)).toBe(false);
    }
  });
});

describe('le verdict complet', () => {
  it('coupure serveur sans code ⇒ on réarme', () => {
    expect(socketShouldRearm({ reason: 'io server disconnect' })).toBe(true);
  });

  it('coupure serveur après un refus PASSAGER ⇒ on réarme', () => {
    expect(socketShouldRearm({ reason: 'io server disconnect', lastErrorCode: 'ROOMS_UNAVAILABLE' })).toBe(true);
  });

  it('coupure serveur après un refus DÉFINITIF ⇒ on ne réarme pas', () => {
    expect(socketShouldRearm({ reason: 'io server disconnect', lastErrorCode: 'UPGRADE_REQUIRED' })).toBe(false);
  });

  /**
   * L'ordre des deux moitiés compte : un code définitif n'a pas à transformer
   * une coupure d'APP en quoi que ce soit — elle ne réarmait déjà pas.
   */
  it('coupure d’APP, quel que soit le code ⇒ on ne réarme pas', () => {
    expect(socketShouldRearm({ reason: 'io client disconnect', lastErrorCode: 'ROOMS_UNAVAILABLE' })).toBe(false);
  });

  it('les deux tables ne se recouvrent pas — un motif n’est pas un code', () => {
    for (const reason of SERVER_CLOSED_DISCONNECT_REASONS) {
      expect(RECONNECT_FORBIDDING_ERROR_CODES).not.toContain(reason);
    }
  });
});
