/**
 * #24988 — L'oubli d'une position connue atteint chaque DÉTENTEUR, et eux seuls (audit de #24979).
 *
 * Un détenteur est noté quand une position PART vers lui : diffusion, rattrapage, `reconcile`, rejeu
 * d'une paire, réponse à « Tu es où ? ». Il porte l'heure qu'il a REÇUE (arrondie au quart d'heure
 * pour un lecteur flouté), et cesse d'être détenteur sept jours après, comme la trace sur son
 * appareil. L'oubli lui donne pour `at` cette heure-là, qu'il connaît déjà : ni l'instant du geste,
 * ni une horloge plus fine que la sienne.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import {
  sharedLocationSnapshotFor,
  startSharedLocation,
  stopSharedLocation,
  updateSharedLocation,
} from '../../../../services/sharedLocation/sharedLocationRelay';
import { forgetSharedLocationFor, noteSharedLocationHeld, sharedLocationForgottenFor } from '../../../../services/sharedLocation/sharedLocationForget';
import { sharedLocationKvEnMemoire } from '../../../helpers/shared-location-kv';
import { AMI, EMETTEUR, monde, PARIS, PLUS_LOIN, PROCHE } from '../../../helpers/shared-location-relay-world';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

const MINUTE = 60_000;
const DAY = 86_400_000;
const iso = (ms: number): string => new Date(ms).toISOString();
const trace = (readerId: string, ms: number) => [{ readerId, servedAt: iso(ms) }];
const oubliDe = (m: ReturnType<typeof monde>) => ({ store: m.deps.cache, io: m.deps.io, now: m.deps.now, report: () => undefined });

const ouvertEnCours = async (m: ReturnType<typeof monde>) => {
  await m.ecrireCompte(AMI, { deactivatedAt: new Date() });
  await startSharedLocation(m.deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }], durationMinutes: 60, position: PARIS });
  await m.ecrireCompte(AMI, { deactivatedAt: null });
};

describe('#24988 — tout service note son lecteur comme détenteur', () => {
  it("un lecteur dont l'accès s'ouvre en cours de partage reçoit le point suivant, et devient détenteur", async () => {
    const m = monde();
    await ouvertEnCours(m);
    m.avancer(MINUTE);
    await updateSharedLocation(m.deps, EMETTEUR, PLUS_LOIN);
    const servi = m.vers(AMI).filter((e) => e.event === SERVER_EVENTS.SHARED_LOCATION_CHANGED).at(-1)?.data.updatedAt;
    expect(servi).toBeDefined();
    await stopSharedLocation(m.deps, EMETTEUR);
    m.avancer(MINUTE);
    await forgetSharedLocationFor(oubliDe(m), { emitterId: EMETTEUR, readerIds: [AMI] });
    expect(await sharedLocationForgottenFor(oubliDe(m), AMI)).toEqual([{ userId: EMETTEUR, at: servi }]);
  });

  it('le rattrapage qui sert une position note son lecteur comme détenteur', async () => {
    const m = monde();
    await ouvertEnCours(m);
    expect((await sharedLocationSnapshotFor(m.deps, AMI, {})).items).toHaveLength(1);
    await stopSharedLocation(m.deps, EMETTEUR);
    await forgetSharedLocationFor(oubliDe(m), { emitterId: EMETTEUR, readerIds: [AMI] });
    expect((await sharedLocationForgottenFor(oubliDe(m), AMI)).map((o) => o.userId)).toEqual([EMETTEUR]);
  });
});

describe('#24988 — un détenteur vieillit avec sa trace', () => {
  it("servi une fois au jour 0, il n'est plus détenteur au jour 30 même si l'émetteur partage avec d'autres", async () => {
    let now = Date.parse('2026-12-01T00:00:00Z');
    const kv = sharedLocationKvEnMemoire({ horloge: () => now });
    await noteSharedLocationHeld(kv, EMETTEUR, trace(AMI, now), now);
    for (let day = 1; day <= 30; day += 3) {
      now += 3 * DAY;
      await noteSharedLocationHeld(kv, EMETTEUR, trace(PROCHE, now), now);
    }
    const deps = { store: kv, io: undefined, now: () => now, report: () => undefined };
    await forgetSharedLocationFor(deps, { emitterId: EMETTEUR, readerIds: [AMI, PROCHE] });
    expect(await sharedLocationForgottenFor(deps, AMI)).toEqual([]);
    expect((await sharedLocationForgottenFor(deps, PROCHE)).map((o) => o.userId)).toEqual([EMETTEUR]);
  });

  it("l'oubli d'un détenteur porte l'instant de son dernier service, jamais celui du geste", async () => {
    let now = Date.parse('2026-12-01T10:00:00Z');
    const kv = sharedLocationKvEnMemoire({ horloge: () => now });
    await noteSharedLocationHeld(kv, EMETTEUR, trace(AMI, now), now);
    now += 2 * DAY + 17 * MINUTE + 3_456;
    const deps = { store: kv, io: undefined, now: () => now, report: () => undefined };
    await forgetSharedLocationFor(deps, { emitterId: EMETTEUR, readerIds: [AMI] });
    expect(await sharedLocationForgottenFor(deps, AMI)).toEqual([{ userId: EMETTEUR, at: '2026-12-01T10:00:00.000Z' }]);
  });
});

describe('#24988 — audit de la PR : l\'oubli ne date jamais plus finement que ce que le lecteur a reçu', () => {
  it("un lecteur flouté reçoit pour `at` l'heure arrondie qu'il a reçue, jamais l'instant exact du changement de maille", async () => {
    const m = monde();
    await startSharedLocation(m.deps, EMETTEUR, { recipients: [{ userId: PROCHE, precision: 'neighborhood' }], durationMinutes: 60, position: PARIS });
    m.avancer(7 * MINUTE + 13_457);
    await updateSharedLocation(m.deps, EMETTEUR, { latitude: 43.2965, longitude: 5.3698, accuracy: 10 });
    const recus = m.vers(PROCHE).filter((e) => e.event === SERVER_EVENTS.SHARED_LOCATION_CHANGED).map((e) => e.data.updatedAt);
    expect(recus.length).toBeGreaterThan(0);
    await stopSharedLocation(m.deps, EMETTEUR);
    await forgetSharedLocationFor(oubliDe(m), { emitterId: EMETTEUR, readerIds: [PROCHE] });
    const [oubli] = await sharedLocationForgottenFor(oubliDe(m), PROCHE);
    expect(recus).toContain(oubli?.at);
    expect(Date.parse(oubli?.at ?? '') % (15 * MINUTE)).toBe(0);
  });

  it("une note ne recule pas : un service plus ancien ne rajeunit pas la trace", async () => {
    const now = Date.parse('2026-12-01T10:00:00Z');
    const kv = sharedLocationKvEnMemoire({ horloge: () => now });
    await noteSharedLocationHeld(kv, EMETTEUR, trace(AMI, now), now);
    await noteSharedLocationHeld(kv, EMETTEUR, trace(AMI, now - DAY), now);
    const deps = { store: kv, io: undefined, now: () => now, report: () => undefined };
    await forgetSharedLocationFor(deps, { emitterId: EMETTEUR, readerIds: [AMI] });
    expect(await sharedLocationForgottenFor(deps, AMI)).toEqual([{ userId: EMETTEUR, at: iso(now) }]);
  });

  it("l'index des détenteurs ne reprend pas la clé de #24979 : un ancien ensemble simple ne le bloque pas", async () => {
    const now = Date.parse('2026-12-01T10:00:00Z');
    const kv = sharedLocationKvEnMemoire({ horloge: () => now });
    await kv.markSeen(`shared-location-held:{${EMETTEUR}}`, ['ancien'], 3600);
    await noteSharedLocationHeld(kv, EMETTEUR, trace(AMI, now), now);
    expect([...kv.zsets.keys()]).toEqual([`shared-location-holders:{${EMETTEUR}}`]);
  });
});
