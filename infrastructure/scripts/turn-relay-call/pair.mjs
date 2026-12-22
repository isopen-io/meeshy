import { createHmac } from 'node:crypto';

export const SECRET_FORM = /^[0-9a-f]{64}$/;

const TRANSPORTS = {
  udp: { scheme: 'turn', transport: 'udp' },
  tcp: { scheme: 'turn', transport: 'tcp' },
  tls: { scheme: 'turns', transport: 'tcp' },
};

const HOST_FORM = /^[A-Za-z0-9.-]+$/;

export const mintCredential = ({ secret, userId, ttlSeconds, nowMs }) => {
  if (!SECRET_FORM.test(secret ?? '')) throw new Error('TURN_SECRET doit être 64 caractères hexadécimaux minuscules (openssl rand -hex 32).');
  const username = `${Math.floor(nowMs / 1000) + ttlSeconds}:${userId}`;
  return { username, credential: createHmac('sha1', secret).update(username).digest('base64') };
};

export const iceServersFor = ({ host, port, protocol, username, credential }) => {
  const form = TRANSPORTS[protocol];
  if (form === undefined) throw new Error(`protocole inconnu : ${protocol}`);
  if (!HOST_FORM.test(host)) throw new Error(`hôte refusé : ${host}`);
  return [{ urls: `${form.scheme}:${host}:${port}?transport=${form.transport}`, username, credential }];
};

const byId = (entries, type, id) => entries.find((entry) => entry.type === type && entry.id === id);

export const electedPair = (entries) => {
  const transport = entries.find((entry) => entry.type === 'transport' && entry.selectedCandidatePairId !== undefined);
  const pair = (transport && byId(entries, 'candidate-pair', transport.selectedCandidatePairId))
    ?? entries.find((entry) => entry.type === 'candidate-pair' && entry.nominated === true && entry.state === 'succeeded');
  if (pair === undefined) return null;
  const local = byId(entries, 'local-candidate', pair.localCandidateId);
  const remote = byId(entries, 'remote-candidate', pair.remoteCandidateId);
  return {
    local: local?.candidateType ?? null,
    remote: remote?.candidateType ?? null,
    relayProtocol: local?.relayProtocol ?? null,
    state: pair.state ?? null,
    rttMs: typeof pair.currentRoundTripTime === 'number' ? Math.round(pair.currentRoundTripTime * 1000) : null,
  };
};

export const judge = (entries, { relayProtocol } = {}) => {
  const pair = electedPair(entries);
  if (pair === null) return { ok: false, pair, reason: 'aucune paire élue' };
  if (pair.state !== 'succeeded') return { ok: false, pair, reason: `paire non réussie (${pair.state})` };
  if (pair.local !== 'relay' || pair.remote !== 'relay') return { ok: false, pair, reason: `le relais n'a pas été exercé : local=${pair.local} remote=${pair.remote}` };
  if (relayProtocol !== undefined && pair.relayProtocol !== relayProtocol) return { ok: false, pair, reason: `relais ${pair.relayProtocol} au lieu de ${relayProtocol}` };
  return { ok: true, pair, reason: 'paire élue de type relay des deux côtés' };
};
