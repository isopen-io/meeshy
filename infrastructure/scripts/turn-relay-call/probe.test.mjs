// Témoins de la ligne de commande de la sonde d'appel en relais : les refus
// d'entrée rendent 2 (lecture impossible) sans lancer de navigateur, et sans
// jamais imprimer un identifiant.
//   node --test infrastructure/scripts/turn-relay-call/probe.test.mjs

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { main } from '../turn-relay-call-probe.mjs';

const sink = () => { const lines = []; return { lines, log: (l) => lines.push(l), error: (l) => lines.push(l) }; };

describe('turn-relay-call-probe main', () => {
  it('rend 2 sans argument', async () => {
    const out = sink();
    assert.equal(await main([], {}, out), 2);
    assert.match(out.lines.join('\n'), /usage/);
  });
  it('rend 2 sans identifiant ni secret, et sans fuiter le secret refusé', async () => {
    const out = sink();
    assert.equal(await main(['turn.staging.meeshy.me', '3480', 'udp'], { TURN_SECRET: 'CHANGEME' }, out), 2);
    assert.doesNotMatch(out.lines.join('\n'), /CHANGEME/);
  });
  it('rend 2 pour un protocole inconnu', async () => {
    const out = sink();
    assert.equal(await main(['h', '3480', 'sctp'], { TURN_PROBE_USERNAME: 'u', TURN_PROBE_CREDENTIAL: 'c' }, out), 2);
  });
});
