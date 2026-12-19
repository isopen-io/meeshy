import { describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import type { CallTransport } from './call-transport';
import { deliverDescription, SIGNAL_ACK_TIMEOUT_MS } from './signal-delivery';

/**
 * L'ACCUSÉ D'UNE DESCRIPTION SDP (#24461) — miroir de `emitCallSignalWithAck`
 * (`MessageSocketManager+CallSignaling.swift`) : seul `success: true` dans les
 * 3 s vaut livraison. Un refus net (`TARGET_NOT_FOUND` quand le pair n'a plus
 * de socket : la passerelle met le signal en tampon ET répond `success: false`
 * pour que l'émetteur renvoie), un délai dépassé ou une connexion absente
 * rendent `lost`, et le lien renvoie à cadence bornée.
 */

const PAYLOAD = { callId: 'call-1', signal: { type: 'offer', sdp: 'v=0', negotiationId: 1, from: 'me', to: 'peer' } };

function transport(answer: (event: string, payload: unknown, timeoutMs: number) => Promise<unknown>) {
  const calls: Array<readonly [string, unknown, number]> = [];
  const port: CallTransport = {
    connected: () => true,
    emit: () => undefined,
    request: (event, payload, timeoutMs) => {
      calls.push([event, payload, timeoutMs]);
      return answer(event, payload, timeoutMs);
    },
  };
  return { port, calls };
}

describe('accusé d’une description (#24461)', () => {
  test('success: true ⇒ acquittée, émise sur call:signal avec 3 s d’attente', async () => {
    const { port, calls } = transport(async () => ({ success: true }));
    expect(await deliverDescription(port, PAYLOAD)).toBe('acked');
    expect(calls).toEqual([[CLIENT_EVENTS.CALL_SIGNAL, PAYLOAD, SIGNAL_ACK_TIMEOUT_MS]]);
    expect(SIGNAL_ACK_TIMEOUT_MS).toBe(3_000);
  });

  test('refus net de la passerelle (pair sans socket, signal mis en tampon) ⇒ perdue, comme iOS', async () => {
    const { port } = transport(async () => ({ success: false, error: { code: 'TARGET_NOT_FOUND', message: 'Target participant has no active connection' } }));
    expect(await deliverDescription(port, PAYLOAD)).toBe('lost');
  });

  test('aucun accusé dans le délai (ancienne passerelle, réseau lent) ⇒ perdue', async () => {
    const { port } = transport(async () => {
      throw new Error('operation has timed out');
    });
    expect(await deliverDescription(port, PAYLOAD)).toBe('lost');
  });

  test('accusé illisible ⇒ perdue', async () => {
    const { port } = transport(async () => undefined);
    expect(await deliverDescription(port, PAYLOAD)).toBe('lost');
  });

  test('aucune connexion ⇒ perdue, sans rien émettre', async () => {
    expect(await deliverDescription(null, PAYLOAD)).toBe('lost');
  });
});
