import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import {
  forgetSharedLocationBetween,
  forgetSharedLocationFor,
  sharedLocationForgottenFor,
  type SharedLocationForgetDeps,
} from '../../../../services/sharedLocation/sharedLocationForget';

const AMI = '64a000000000000000000001';
const PROCHE = '64a000000000000000000002';
const EMETTEUR = '64a000000000000000000009';
const T0 = Date.parse('2026-12-19T10:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

type Emitted = { readonly room: string; readonly event: string; readonly data: unknown };

function makeWorld(options: { readonly failingStore?: boolean } = {}) {
  let clock = T0;
  const kv = new Map<string, string>();
  const emitted: Emitted[] = [];
  const ttls: number[] = [];
  const reported: unknown[] = [];
  const deps: SharedLocationForgetDeps = {
    store: {
      get: async (key) => {
        if (options.failingStore) throw new Error('redis down');
        return kv.get(key) ?? null;
      },
      set: async (key, value, ttl) => {
        if (options.failingStore) throw new Error('redis down');
        ttls.push(ttl);
        kv.set(key, value);
      },
    },
    io: { to: (room: string) => ({ emit: (event: string, data: unknown) => emitted.push({ room, event, data }) }) } as never,
    now: () => clock,
    report: (error) => reported.push(error),
  };
  return { deps, emitted, ttls, reported, advance: (ms: number) => (clock += ms) };
}

describe("l'oubli d'une position connue (#24979)", () => {
  it("sans `live`, rien ne part vers la room de qui subit le geste : l'oubli se lit au rattrapage", async () => {
    const world = makeWorld();
    await forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI, PROCHE] });
    expect(world.emitted).toEqual([]);
    expect(await sharedLocationForgottenFor(world.deps, PROCHE)).toEqual([{ userId: EMETTEUR, at: '2026-12-19T10:00:00.000Z' }]);
  });

  it('avec `live`, le lecteur reçoit `location:share-forgotten` avec qui et quand, rien de plus', async () => {
    const world = makeWorld();
    await forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI, PROCHE], live: true });
    expect(world.emitted).toEqual([
      { room: `user:${AMI}`, event: SERVER_EVENTS.SHARED_LOCATION_FORGOTTEN, data: { userId: EMETTEUR, at: '2026-12-19T10:00:00.000Z' } },
      { room: `user:${PROCHE}`, event: SERVER_EVENTS.SHARED_LOCATION_FORGOTTEN, data: { userId: EMETTEUR, at: '2026-12-19T10:00:00.000Z' } },
    ]);
  });

  it("l'émetteur ne s'oublie pas lui-même, et un lecteur nommé deux fois n'est prévenu qu'une fois", async () => {
    const world = makeWorld();
    await forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI, AMI.toUpperCase(), EMETTEUR], live: true });
    expect(world.emitted.map((e) => e.room)).toEqual([`user:${AMI}`]);
  });

  it("l'oubli se range chez le lecteur sept jours, pour l'appareil hors ligne au moment du geste", async () => {
    const world = makeWorld();
    await forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI] });
    expect(world.ttls).toEqual([7 * 24 * 60 * 60]);
    world.advance(6 * DAY);
    expect(await sharedLocationForgottenFor(world.deps, AMI)).toEqual([{ userId: EMETTEUR, at: '2026-12-19T10:00:00.000Z' }]);
    expect(await sharedLocationForgottenFor(world.deps, PROCHE)).toEqual([]);
  });

  it("au-delà de sept jours l'oubli ne se sert plus : la trace qu'il visait est déjà partie de l'appareil", async () => {
    const world = makeWorld();
    await forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI] });
    world.advance(7 * DAY);
    expect(await sharedLocationForgottenFor(world.deps, AMI)).toEqual([]);
  });

  it('un second oubli du même émetteur remplace la date, et les autres émetteurs restent', async () => {
    const world = makeWorld();
    await forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI] });
    world.advance(DAY);
    await forgetSharedLocationFor(world.deps, { emitterId: PROCHE, readerIds: [AMI] });
    world.advance(DAY);
    await forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI] });
    expect(await sharedLocationForgottenFor(world.deps, AMI)).toEqual([
      { userId: PROCHE, at: '2026-12-20T10:00:00.000Z' },
      { userId: EMETTEUR, at: '2026-12-21T10:00:00.000Z' },
    ]);
  });

  it("le blocage et la baisse : chacun des deux oublie l'autre, et seul l'auteur l'apprend en direct (RG-07)", async () => {
    const world = makeWorld();
    await forgetSharedLocationBetween(world.deps, { actorId: AMI, otherId: PROCHE });
    expect(world.emitted.map((e) => [e.room, (e.data as { userId: string }).userId])).toEqual([[`user:${AMI}`, PROCHE]]);
    expect(await sharedLocationForgottenFor(world.deps, AMI)).toEqual([{ userId: PROCHE, at: '2026-12-19T10:00:00.000Z' }]);
    expect(await sharedLocationForgottenFor(world.deps, PROCHE)).toEqual([{ userId: AMI, at: '2026-12-19T10:00:00.000Z' }]);
  });

  it("une panne du rangement est rapportée et n'empêche pas l'envoi direct", async () => {
    const world = makeWorld({ failingStore: true });
    await expect(forgetSharedLocationFor(world.deps, { emitterId: EMETTEUR, readerIds: [AMI], live: true })).resolves.toBeUndefined();
    expect(world.emitted).toHaveLength(1);
    expect(world.reported).toHaveLength(1);
  });
});
