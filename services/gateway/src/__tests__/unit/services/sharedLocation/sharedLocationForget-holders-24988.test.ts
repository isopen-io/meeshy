/**
 * #24988 — L'oubli d'une position connue atteint chaque DÉTENTEUR, et eux seuls (audit de #24979).
 *
 * Un détenteur est noté au site UNIQUE de tout service (`markSharedLocationSeen`) : diffusion,
 * rattrapage, `reconcile`, rejeu d'une paire. Il porte l'instant de son dernier service, et cesse
 * de l'être sept jours après, comme la trace sur son appareil. L'oubli lui donne pour `at` cet
 * instant-là, qu'il connaît déjà, jamais l'instant du geste.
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

const MINUTE = 60_000;
const DAY = 86_400_000;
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
    const servi = m.deps.now();
    await stopSharedLocation(m.deps, EMETTEUR);
    m.avancer(MINUTE);
    await forgetSharedLocationFor(oubliDe(m), { emitterId: EMETTEUR, readerIds: [AMI] });
    expect(await sharedLocationForgottenFor(oubliDe(m), AMI)).toEqual([{ userId: EMETTEUR, at: new Date(servi).toISOString() }]);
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
    await noteSharedLocationHeld(kv, EMETTEUR, [AMI], now);
    for (let day = 1; day <= 30; day += 3) {
      now += 3 * DAY;
      await noteSharedLocationHeld(kv, EMETTEUR, [PROCHE], now);
    }
    const deps = { store: kv, io: undefined, now: () => now, report: () => undefined };
    await forgetSharedLocationFor(deps, { emitterId: EMETTEUR, readerIds: [AMI, PROCHE] });
    expect(await sharedLocationForgottenFor(deps, AMI)).toEqual([]);
    expect((await sharedLocationForgottenFor(deps, PROCHE)).map((o) => o.userId)).toEqual([EMETTEUR]);
  });

  it("l'oubli d'un détenteur porte l'instant de son dernier service, jamais celui du geste", async () => {
    let now = Date.parse('2026-12-01T10:00:00Z');
    const kv = sharedLocationKvEnMemoire({ horloge: () => now });
    await noteSharedLocationHeld(kv, EMETTEUR, [AMI], now);
    now += 2 * DAY + 17 * MINUTE + 3_456;
    const deps = { store: kv, io: undefined, now: () => now, report: () => undefined };
    await forgetSharedLocationFor(deps, { emitterId: EMETTEUR, readerIds: [AMI] });
    expect(await sharedLocationForgottenFor(deps, AMI)).toEqual([{ userId: EMETTEUR, at: '2026-12-01T10:00:00.000Z' }]);
  });
});
