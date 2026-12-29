/**
 * Une tâche vocale longue attend sa réponse jusqu'à quinze minutes, et ne se renvoie jamais : une fois partie, son
 * audio ne doit plus rien tenir en mémoire. Le ramasse-miettes le dit, pas la lecture du code.
 *
 * @jest-environment node
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';

jest.mock('../../../utils/logger-enhanced', () => {
  const quiet = { info: () => undefined, debug: () => undefined, warn: () => undefined, error: () => undefined };
  return { enhancedLogger: { ...quiet, child: () => quiet } };
});

import { ZmqTranslationClient } from '../ZmqTranslationClient';
import type { VoiceAPIRequest } from '../types';

setFlagsFromString('--expose_gc');
const collectGarbage = runInNewContext('gc') as () => void;

const clients: ZmqTranslationClient[] = [];
afterEach(async () => { await Promise.all(clients.splice(0).map((client) => client.close())); });

/** Un fil qui compte les envois sans rien en garder. */
function clientOnSilentWire() {
  const client = new ZmqTranslationClient();
  clients.push(client);
  const wire = { sends: 0, send: async () => { wire.sends += 1; }, close: async () => undefined };
  Object.assign(client, { connectionManager: wire });
  Object.assign((client as unknown as { requestSender: object }).requestSender, { connectionManager: wire });
  return { client, wire };
}

async function audioLeftAfterSending(type: 'voice_translate' | 'voice_translate_async') {
  const { client, wire } = clientOnSilentWire();
  const send = async (): Promise<WeakRef<object>> => {
    const audio = { audioBase64: 'son'.repeat(1_000) };
    const request = Object.assign(audio, { type, taskId: `tache-${type}`, userId: 'u1' }) as unknown as VoiceAPIRequest;
    await client.sendVoiceAPIRequest(request);
    return new WeakRef(request);
  };
  const request = await send();
  await new Promise((resolve) => setTimeout(resolve, 10));
  collectGarbage();
  return { retained: request.deref(), sends: wire.sends, pending: client.getPendingRequestsCount() };
}

describe('une tâche vocale longue en attente de réponse', () => {
  it.each(['voice_translate', 'voice_translate_async'] as const)('« %s » ne garde pas son audio', async (type) => {
    expect(await audioLeftAfterSending(type)).toEqual({ retained: undefined, sends: 1, pending: 1 });
  });
});
