import { afterEach, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { PEER, flush, harness } from '@/test-support/call-engine-harness';

import { resetCallTransportForTests } from './call-transport';

/**
 * **COUPER LE MICRO SUR UNE SONNERIE RANGÉE TIENT JUSQU'AU DÉCROCHÉ** (#25889) — la pastille de la sonnerie
 * rangée offre le micro ; tant que l'appel sonne, le choix n'est qu'un CHOIX : rien n'est émis (l'appelé n'a
 * pas rejoint), et le décroché le retient, que la réponse vienne de la pastille (aucune option) ou de la
 * bannière rouverte (le choix qu'elle affiche, nourri de celui-là).
 */

afterEach(() => resetCallTransportForTests());

const initiated = { callId: 'call-ring', conversationId: 'c-1', mode: 'p2p', type: 'audio', initiator: { userId: PEER, username: 'amina', displayName: 'Amina', avatar: null }, participants: [] };

const audioToggles = (emitted: ReadonlyArray<readonly [string, unknown]>) => emitted.filter(([event]) => event === CLIENT_EVENTS.CALL_TOGGLE_AUDIO);

test('couper le micro d’une sonnerie ne le dit à personne : aucun call:toggle-audio avant la jointure', async () => {
  const h = harness();
  h.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
  h.engine.toggleMic();
  await flush();
  expect(h.call()?.phase.kind).toBe('incoming');
  expect(h.call()?.micMuted).toBe(true);
  expect(audioToggles(h.emitted)).toEqual([]);
  expect(audioToggles(h.requested)).toEqual([]);
});

test('le micro se rouvre sur la sonnerie, toujours en silence', () => {
  const h = harness();
  h.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
  h.engine.toggleMic();
  h.engine.toggleMic();
  expect(h.call()?.micMuted).toBe(false);
  expect(audioToggles(h.emitted)).toEqual([]);
});

test('micro coupé sur la pastille, décroché sans option : on rejoint muet', async () => {
  const h = harness();
  h.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
  h.engine.toggleMic();
  await h.engine.accept();
  expect(h.requested[0]?.[1]).toMatchObject({ settings: { audioEnabled: false } });
  expect(h.call()?.micMuted).toBe(true);
});

test('micro coupé sur la pastille, bannière rouverte qui répond avec le choix qu’elle affiche : muet aussi', async () => {
  const h = harness();
  h.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
  h.engine.toggleMic();
  await h.engine.accept({ micMuted: true });
  expect(h.requested[0]?.[1]).toMatchObject({ settings: { audioEnabled: false } });
  expect(h.call()?.micMuted).toBe(true);
});

test('un micro non coupé reste ouvert au décroché', async () => {
  const h = harness();
  h.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
  await h.engine.accept();
  expect(h.requested[0]?.[1]).toMatchObject({ settings: { audioEnabled: true } });
});
