// Témoins de la lecture de la paire élue d'un appel forcé en relais (#19249, #12235).
//   node --test infrastructure/scripts/turn-relay-call/pair.test.mjs

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

import { electedPair, iceServersFor, judge, mintCredential, SECRET_FORM } from './pair.mjs';

const stats = ({ localType = 'relay', remoteType = 'relay', protocol = 'udp', state = 'succeeded', selected = true } = {}) => [
  { type: 'transport', id: 'T', selectedCandidatePairId: selected ? 'P' : undefined },
  { type: 'candidate-pair', id: 'P', state, nominated: true, localCandidateId: 'L', remoteCandidateId: 'R', currentRoundTripTime: 0.04 },
  { type: 'local-candidate', id: 'L', candidateType: localType, relayProtocol: protocol, protocol: 'udp' },
  { type: 'remote-candidate', id: 'R', candidateType: remoteType },
];

describe('electedPair', () => {
  it('lit la paire désignée par le transport, avec le type et le protocole de relais', () => {
    assert.deepEqual(electedPair(stats({ protocol: 'tls' })), { local: 'relay', remote: 'relay', relayProtocol: 'tls', state: 'succeeded', rttMs: 40 });
  });
  it('retombe sur la paire nominée réussie quand le transport ne désigne rien', () => {
    assert.equal(electedPair(stats({ selected: false }))?.local, 'relay');
  });
  it('rend null sans paire élue', () => {
    assert.equal(electedPair([]), null);
    assert.equal(electedPair(stats({ state: 'failed', selected: false })), null);
  });
});

describe('judge', () => {
  it('accepte un appel dont les deux côtés sont en relais', () => {
    assert.equal(judge(stats()).ok, true);
  });
  it('refuse un côté direct : le relais n a pas été exercé', () => {
    const verdict = judge(stats({ localType: 'host' }));
    assert.equal(verdict.ok, false);
    assert.match(verdict.reason, /local=host/);
  });
  it('refuse l absence de paire, et le dit', () => {
    assert.match(judge([]).reason, /aucune paire/);
  });
  it('refuse un protocole de relais autre que celui demandé', () => {
    assert.equal(judge(stats({ protocol: 'udp' }), { relayProtocol: 'tls' }).ok, false);
    assert.equal(judge(stats({ protocol: 'tls' }), { relayProtocol: 'tls' }).ok, true);
  });
});

describe('mintCredential', () => {
  const secret = 'a'.repeat(64);
  it('reproduit le format du service de la passerelle : « échéance:id » signé HMAC-SHA1 base64', () => {
    const { username, credential } = mintCredential({ secret, userId: '000000000000000000000000', ttlSeconds: 600, nowMs: 1_000_000 });
    assert.equal(username, '1600:000000000000000000000000');
    assert.equal(credential, createHmac('sha1', secret).update(username).digest('base64'));
  });
  it('refuse tout secret qui n est pas 64 hexadécimaux minuscules', () => {
    for (const bad of ['', 'CHANGEME', 'A'.repeat(64), 'a'.repeat(63)]) {
      assert.throws(() => mintCredential({ secret: bad, userId: 'u', ttlSeconds: 60, nowMs: 0 }), /64/);
    }
    assert.ok(SECRET_FORM.test('a'.repeat(64)));
  });
});

describe('iceServersFor', () => {
  const auth = { username: 'u', credential: 'c' };
  it('sert une entrée par transport demandé, avec les mêmes identifiants', () => {
    assert.deepEqual(iceServersFor({ host: 'turn.staging.meeshy.me', port: 3480, protocol: 'udp', ...auth }), [{ urls: 'turn:turn.staging.meeshy.me:3480?transport=udp', ...auth }]);
    assert.deepEqual(iceServersFor({ host: 'turn.staging.meeshy.me', port: 443, protocol: 'tls', ...auth }), [{ urls: 'turns:turn.staging.meeshy.me:443?transport=tcp', ...auth }]);
    assert.equal(iceServersFor({ host: 'h', port: 3480, protocol: 'tcp', ...auth })[0].urls, 'turn:h:3480?transport=tcp');
  });
  it('refuse un protocole inconnu et un nom d hôte douteux', () => {
    assert.throws(() => iceServersFor({ host: 'h', port: 1, protocol: 'sctp', ...auth }));
    assert.throws(() => iceServersFor({ host: 'h?x=1', port: 1, protocol: 'udp', ...auth }));
  });
});
