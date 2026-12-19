import { describe, expect, test } from 'bun:test';

import type { EngineDepartures } from './engine-departures';
import { lazyDepartures } from './engine-departures-lazy';

/**
 * LES DÉPARTS DUS, CHARGÉS À LA DEMANDE (#24776) — le registre des dettes a
 * quitté le chunk du moteur d'appel. Ce qui se mesure ici n'est pas qu'il se
 * charge, mais que l'attente ne PERDE rien : une dette posée avant l'arrivée
 * du chunk arrive quand même, dans l'ordre, et un chunk qui tombe laisse la
 * dette à payer plus tard plutôt que de la jeter.
 */

const flush = async (): Promise<void> => {
  for (let turn = 0; turn < 4; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

const recorder = (): { readonly port: EngineDepartures; readonly paid: Array<readonly [string, string]>; readonly replays: () => number } => {
  const paid: Array<readonly [string, string]> = [];
  let replays = 0;
  return {
    port: { pay: async (callId, event) => void paid.push([callId, event]), replay: () => void (replays += 1) },
    paid,
    replays: () => replays,
  };
};

describe('les départs dus chargés à la demande', () => {
  test('une dette posée AVANT le chunk arrive quand même, dans l’ordre', async () => {
    const { port, paid } = recorder();
    const departures = lazyDepartures(async () => null, async () => ({ createEngineDepartures: () => port }));

    void departures.pay('call-1', 'call:end');
    void departures.pay('call-2', 'call:end');
    await flush();

    expect(paid).toEqual([
      ['call-1', 'call:end'],
      ['call-2', 'call:end'],
    ]);
  });

  test('le registre est construit UNE fois, avec l’émetteur du moteur', async () => {
    const sent: string[] = [];
    let builds = 0;
    const departures = lazyDepartures(
      async (event) => void sent.push(event),
      async () => ({
        createEngineDepartures: (send) => {
          builds += 1;
          return { pay: async (callId, event) => void (await send(event, { callId })), replay: () => undefined };
        },
      }),
    );

    await departures.pay('call-1', 'call:end');
    await departures.pay('call-1', 'call:end');

    expect(builds).toBe(1);
    expect(sent).toEqual(['call:end', 'call:end']);
  });

  test('un chunk qui tombe ne jette pas la dette : le `replay` suivant la rejoue et retente le chargement', async () => {
    const { port, replays } = recorder();
    let attempts = 0;
    const departures = lazyDepartures(async () => null, async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('réseau');
      return { createEngineDepartures: () => port };
    });

    departures.replay();
    await flush();
    expect(replays()).toBe(0);

    departures.replay();
    await flush();
    expect(replays()).toBe(1);
    expect(attempts).toBe(2);
  });
});
