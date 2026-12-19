import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import {
  forgetSharedLocationBetween,
  forgetSharedLocationFor,
  noteSharedLocationHeld,
  sharedLocationForgottenFor,
  type SharedLocationForgetDeps,
} from '../../../../services/sharedLocation/sharedLocationForget';
import { sharedLocationKvEnMemoire } from '../../../helpers/shared-location-kv';

const AMI = '64a000000000000000000001';
const PROCHE = '64a000000000000000000002';
const TIERS = '64a000000000000000000003';
const EMETTEUR = '64a000000000000000000009';
const T0 = Date.parse('2026-12-19T10:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const AT0 = '2026-12-19T10:00:00.000Z';

type Emitted = { readonly room: string; readonly event: string; readonly data: unknown };

function makeWorld() {
  let clock = T0;
  const kv = sharedLocationKvEnMemoire();
  const emitted: Emitted[] = [];
  const ttls: number[] = [];
  const reported: unknown[] = [];
  const store = {
    ...kv,
    markSeen: async (key: string, members: readonly string[], ttl: number) => {
      if (key.startsWith('shared-location-forgotten:')) ttls.push(ttl);
      await kv.markSeen(key, members, ttl);
    },
  };
  const deps: SharedLocationForgetDeps = {
    store,
    io: { to: (room: string) => ({ emit: (event: string, data: unknown) => emitted.push({ room, event, data }) }) } as never,
    now: () => clock,
    report: (error) => reported.push(error),
  };
  const held = (emitterId: string, ...readers: string[]) => noteSharedLocationHeld(store, emitterId, readers.map((readerId) => ({ readerId, servedAt: new Date(clock).toISOString() })), clock);
  return { kv, deps, emitted, ttls, reported, held, advance: (ms: number) => (clock += ms) };
}

const forgottenSet = (world: ReturnType<typeof makeWorld>, readerId: string) => world.kv.sets.get(`shared-location-forgotten:{${readerId}}`);

describe("l'oubli d'une position connue (#24979)", () => {
  it("sans `live`, rien ne part vers la room de qui subit le geste : l'oubli se lit au rattrapage", async () => {
    const world = makeWorld();
    await world.held(EMETTEUR, AMI, PROCHE);
    await forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI, PROCHE] });
    expect(world.emitted).toEqual([]);
    expect(await sharedLocationForgottenFor(world.deps, PROCHE)).toEqual([{ userId: EMETTEUR, at: AT0 }]);
  });

  it("seul celui qui DÉTIENT une trace l'oublie : un ami à qui rien n'a été servi n'apprend rien (#13937)", async () => {
    const world = makeWorld();
    await world.held(EMETTEUR, AMI);
    await forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI, TIERS] });
    expect(await sharedLocationForgottenFor(world.deps, AMI)).toEqual([{ userId: EMETTEUR, at: AT0 }]);
    expect(await sharedLocationForgottenFor(world.deps, TIERS)).toEqual([]);
  });

  it("un fantôme répété ne se relit pas : l'oubli retire le lecteur des détenteurs jusqu'au prochain partage servi", async () => {
    const world = makeWorld();
    await world.held(EMETTEUR, AMI);
    await forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI] });
    world.advance(DAY);
    await forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI] });
    expect(await sharedLocationForgottenFor(world.deps, AMI)).toEqual([{ userId: EMETTEUR, at: AT0 }]);
    await world.held(EMETTEUR, AMI);
    await forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI] });
    expect(await sharedLocationForgottenFor(world.deps, AMI)).toEqual([{ userId: EMETTEUR, at: '2026-12-20T10:00:00.000Z' }]);
  });

  it('avec `live`, le lecteur reçoit `location:share-forgotten` avec qui et quand, rien de plus, même sans trace', async () => {
    const world = makeWorld();
    await forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI, PROCHE], live: true });
    expect(world.emitted).toEqual([
      { room: `user:${AMI}`, event: SERVER_EVENTS.SHARED_LOCATION_FORGOTTEN, data: { userId: EMETTEUR, at: AT0 } },
      { room: `user:${PROCHE}`, event: SERVER_EVENTS.SHARED_LOCATION_FORGOTTEN, data: { userId: EMETTEUR, at: AT0 } },
    ]);
  });

  it("l'émetteur ne s'oublie pas lui-même, et un lecteur nommé deux fois n'est prévenu qu'une fois", async () => {
    const world = makeWorld();
    await forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI, AMI.toUpperCase(), EMETTEUR], live: true });
    expect(world.emitted.map((e) => e.room)).toEqual([`user:${AMI}`]);
  });

  it("l'oubli se range chez le lecteur sept jours, pour l'appareil hors ligne au moment du geste", async () => {
    const world = makeWorld();
    await world.held(EMETTEUR, AMI);
    await forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI] });
    expect(world.ttls).toEqual([7 * 24 * 60 * 60]);
    expect(forgottenSet(world, AMI)?.size).toBe(1);
    world.advance(6 * DAY);
    expect(await sharedLocationForgottenFor(world.deps, AMI)).toEqual([{ userId: EMETTEUR, at: AT0 }]);
    expect(await sharedLocationForgottenFor(world.deps, PROCHE)).toEqual([]);
  });

  it("au-delà de sept jours l'oubli ne se sert plus, et sort de l'ensemble", async () => {
    const world = makeWorld();
    await world.held(EMETTEUR, AMI);
    await forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI] });
    world.advance(7 * DAY);
    expect(await sharedLocationForgottenFor(world.deps, AMI)).toEqual([]);
    expect(forgottenSet(world, AMI)).toBeUndefined();
  });

  it('un second oubli du même émetteur remplace la date, et les autres émetteurs restent (chaque date = le dernier service, #24988)', async () => {
    const world = makeWorld();
    await world.held(EMETTEUR, AMI);
    await world.held(PROCHE, AMI);
    await forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI] });
    world.advance(DAY);
    await forgetSharedLocationFor(world.deps, { emitterId: PROCHE, readerIds: [AMI] });
    world.advance(DAY);
    await world.held(EMETTEUR, AMI);
    await forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI] });
    expect(await sharedLocationForgottenFor(world.deps, AMI)).toEqual([
      { userId: PROCHE, at: AT0 },
      { userId: EMETTEUR, at: '2026-12-21T10:00:00.000Z' },
    ]);
    expect(forgottenSet(world, AMI)?.size).toBe(2);
  });

  it("deux oublis SIMULTANÉS pour un même lecteur se gardent tous deux : aucune écriture ne remplace l'autre", async () => {
    const world = makeWorld();
    await world.held(EMETTEUR, AMI);
    await world.held(PROCHE, AMI);
    await Promise.all([
      forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI] }),
      forgetSharedLocationFor(world.deps, { emitterId: PROCHE, readerIds: [AMI] }),
    ]);
    expect(await sharedLocationForgottenFor(world.deps, AMI)).toEqual([
      { userId: PROCHE, at: AT0 },
      { userId: EMETTEUR, at: AT0 },
    ]);
  });

  it("le blocage et la baisse : l'auteur oublie l'autre en direct ; l'autre n'oublie l'auteur que s'il en détenait une trace (RG-07)", async () => {
    const world = makeWorld();
    await forgetSharedLocationBetween(world.deps, { actorId: AMI, otherId: PROCHE });
    expect(world.emitted.map((e) => [e.room, (e.data as { userId: string }).userId])).toEqual([[`user:${AMI}`, PROCHE]]);
    expect(await sharedLocationForgottenFor(world.deps, AMI)).toEqual([{ userId: PROCHE, at: AT0 }]);
    expect(await sharedLocationForgottenFor(world.deps, PROCHE)).toEqual([]);
    await world.held(AMI, PROCHE);
    await forgetSharedLocationBetween(world.deps, { actorId: AMI, otherId: PROCHE });
    expect(await sharedLocationForgottenFor(world.deps, PROCHE)).toEqual([{ userId: AMI, at: AT0 }]);
  });

  it("une panne du magasin est rapportée, n'empêche pas l'envoi direct, et ne se replie dans aucune mémoire", async () => {
    const world = makeWorld();
    world.kv.panne(true);
    await expect(forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI], live: true })).resolves.toBeUndefined();
    expect(world.emitted).toHaveLength(1);
    expect(world.reported).toHaveLength(1);
    await expect(forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI] })).resolves.toBeUndefined();
    expect(world.reported).toHaveLength(2);
    await expect(sharedLocationForgottenFor(world.deps, AMI)).rejects.toThrow();
  });

  it("un membre illisible est rapporté et sort de l'ensemble, les autres restent servis", async () => {
    const world = makeWorld();
    await world.held(EMETTEUR, AMI);
    await forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI] });
    await world.kv.markSeen(`shared-location-forgotten:{${AMI}}`, ['pas du json'], 60);
    expect(await sharedLocationForgottenFor(world.deps, AMI)).toEqual([{ userId: EMETTEUR, at: AT0 }]);
    expect(world.reported).toHaveLength(1);
    expect(forgottenSet(world, AMI)?.has('pas du json')).toBe(false);
  });
});
