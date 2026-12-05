/**
 * @jest-environment node
 *
 * UN REFUS DE DÉBIT À L'ENVOI DIT « ATTENDS N SECONDES » (#21944).
 *
 * `message-ack-shaping.ts` se déclare « the single source of truth » de l'ACK
 * d'envoi, et `buildMessageFailureAck` y existe pour la raison écrite sur
 * place : le `code` et le décompte se perdaient au dernier mètre, et **le
 * client ne pouvait pas distinguer « pas encore » de « jamais »**.
 *
 * Les quatre sorties de débit du chemin d'envoi n'y passaient pas. Elles
 * construisaient `{ success: false, error: 'Rate limit exceeded' }` en ligne,
 * sans code ni décompte, et l'événement `error` qui les double ne portait
 * qu'un `{ message }`. Le serveur CONNAISSAIT `info.resetIn` — il le mettait
 * dans la phrase anglaise — et ne le posait dans aucun champ lisible par une
 * machine. Côté iOS, `SocketAck.sendMessageAck(from:)` écrase tout refus en
 * `nil`, que l'appelant requalifie en « pas d'ACK » et déporte sur REST, où
 * aucun plafond par compte n'existe (`services/gateway/CLAUDE.md` § Rate
 * Limiting, dernière ligne).
 *
 * POURQUOI AUCUN TÉMOIN NE TOMBAIT. Les six assertions de
 * `MessageHandler.test.ts` emploient `expect.objectContaining({ success,
 * error })`, qui n'interdit AUCUNE clé : elles sont compatibles avec le défaut
 * ET avec sa réparation. `ack-exit-sweep.ts` garde qu'une sortie APPELLE le
 * façonneur — ces quatre l'appelaient. Aucun témoin du dépôt ne portait sur le
 * CONTENU d'un ACK de refus.
 *
 * L'UNITÉ EST LE PIÈGE DE CE LOT. `retryAfter` est alimenté ailleurs par
 * `retryAfterSeconds` (`MessagingService.ts:313`), donc il est en SECONDES ;
 * `resetIn` est en MILLISECONDES. Le nom du champ d'arrivée ne dit pas son
 * unité, et recopier la source donnait un décompte 1000× trop grand — la
 * leçon « un nom de champ annonce l'unité de sa DESTINATION, jamais celle de
 * sa SOURCE ». Le chemin des APPELS le fait déjà juste
 * (`socket-rate-limiter.ts:528`), c'est l'envoi qui ne le faisait pas.
 */
import { describe, it, expect } from '@jest/globals';

import { messageRateLimitRefusal, messageRefusalEvent } from '../message-ack-shaping';

describe("le refus de débit d'un envoi", () => {
  it('porte un code, pour que « pas encore » se distingue de « jamais »', () => {
    expect(messageRateLimitRefusal({ scope: 'account', resetInMs: 15_000 }).ack).toMatchObject({
      success: false,
      error: 'Rate limit exceeded',
      code: 'MESSAGE_RATE_LIMITED',
    });
  });

  it('porte son décompte en SECONDES, jamais les millisecondes de `resetIn`', () => {
    expect(messageRateLimitRefusal({ scope: 'account', resetInMs: 15_000 }).ack.retryAfter).toBe(15);
  });

  it('arrondit au-dessus : une attente de 14,2 s ne se rend pas pour 14', () => {
    expect(messageRateLimitRefusal({ scope: 'account', resetInMs: 14_200 }).ack.retryAfter).toBe(15);
  });

  it("ne promet jamais 0 seconde d'attente sur un refus", () => {
    expect(messageRateLimitRefusal({ scope: 'account', resetInMs: 0 }).ack.retryAfter).toBe(1);
  });

  it('nomme la conversation quand c’est la rafale de CE fil qui refuse', () => {
    const { event } = messageRateLimitRefusal({ scope: 'conversation', resetInMs: 3_000 });
    expect(event).toEqual({
      message: 'Too many messages in this conversation. Please wait 3 seconds.',
      code: 'MESSAGE_RATE_LIMITED',
      retryAfter: 3,
    });
  });

  it('garde la phrase du budget de COMPTE, mot pour mot', () => {
    expect(messageRateLimitRefusal({ scope: 'account', resetInMs: 3_000 }).event.message).toBe(
      'Rate limit exceeded. Please wait 3 seconds.',
    );
  });

  // Le registre des refus TEMPORAIRES ne contenait que `NEWCOMER_SLOW_MODE` :
  // le refus temporaire le plus FRÉQUENT de ce chemin était le seul à n'y pas
  // figurer, donc le seul dont `messageRefusalEvent` rendait `null`.
  it('est reconnu TEMPORAIRE par le registre partagé', () => {
    expect(messageRefusalEvent({ error: 'Rate limit exceeded', code: 'MESSAGE_RATE_LIMITED', retryAfter: 9 })).toEqual({
      message: 'Rate limit exceeded',
      code: 'MESSAGE_RATE_LIMITED',
      retryAfter: 9,
    });
  });
});
