import * as meEndpoints from '@meeshy/shared/api/endpoints/me';

import { createAggregateServer, recordOf, rerouted, type AggregatedAsk, type Block } from './aggregated-reads';
import type { DataSource } from './config';
import { apiDeps } from './deps';
import type { HttpTransport } from './http';

/**
 * **MES RÉGLAGES D'APPAREIL, EN UNE RÉPONSE** (#26646) — dix panneaux de l'écran Moi lisaient chacun leur route à
 * l'ouverture, et de nouveau à chaque retour sur l'onglet. Ouverts ensemble, ils partagent `GET
 * /me/device/settings?domains=…`, dont chaque bloc est la donnée de leur route unitaire.
 *
 * **Aucune fraîcheur n'est allongée** : trois de ces réglages sont des ACCORDS (sommeil, pas, malaise) qu'un autre
 * appareil peut couper sans qu'aucun événement ne l'annonce. Les relire coûte désormais une requête, pas dix.
 */

const DOMAIN_OF_PATH: Readonly<Record<string, string>> = {
  [meEndpoints.deviceActivitySettings]: 'activity',
  [meEndpoints.deviceBatterySettings]: 'battery',
  [meEndpoints.deviceCallSettings]: 'call',
  [meEndpoints.deviceMotionSettings]: 'motion',
  [meEndpoints.deviceReachabilitySettings]: 'reachability',
  [meEndpoints.deviceSleepSettings]: 'sleep',
  [meEndpoints.deviceTimeZoneSettings]: 'time-zone',
  [meEndpoints.healthFallSettings]: 'fall',
  [meEndpoints.healthUnwellSettings]: 'unwell',
  [meEndpoints.wellnessSettings]: 'wellness',
  [meEndpoints.callAvailability]: 'call-availability',
};

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let settle: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, resolve: (value) => settle(value) };
}

type SettingsDeps = { readonly source: DataSource; readonly transport: HttpTransport };

/** Les panneaux que la section ouvre ensemble : le premier qui demande demande pour tous. */
const TOGETHER: readonly string[] = [
  meEndpoints.deviceBatterySettings,
  meEndpoints.deviceReachabilitySettings,
  meEndpoints.wellnessSettings,
  meEndpoints.deviceCallSettings,
  meEndpoints.deviceTimeZoneSettings,
  meEndpoints.callAvailability,
  meEndpoints.healthUnwellSettings,
  meEndpoints.deviceSleepSettings,
  meEndpoints.deviceMotionSettings,
  meEndpoints.deviceActivitySettings,
];

/** Chaque panneau arrive de son chunk et de son catalogue : l'instant de les laisser demander. */
const GATHER_MS = 80;
/** Un bloc demandé d'avance sert UNE fois, au panneau qui arrive juste derrière ; au-delà, ou après mon geste, il se relit. */
const AHEAD_MS = 5_000;

export function createMyDeviceSettingsDeps({
  deps,
  gather = () => new Promise((resolve) => setTimeout(resolve, GATHER_MS)),
  now = Date.now,
}: {
  readonly deps: SettingsDeps;
  readonly gather?: () => Promise<void>;
  readonly now?: () => number;
}): SettingsDeps {
  const serve = createAggregateServer({
    transport: deps.transport,
    aggregatePath: (domains) => `${meEndpoints.root}/device/settings?domains=${domains.join(',')}`,
    blocksOf: (data) => recordOf(data)?.domains,
  });
  let asked: readonly AggregatedAsk[] = [];
  const ahead = new Map<string, { readonly block: Promise<Block>; readonly until: number }>();

  const takeAhead = (path: string): Promise<Block> | null => {
    const held = ahead.get(path);
    ahead.delete(path);
    return held !== undefined && now() < held.until ? held.block : null;
  };

  /** Les panneaux qui n'ont pas encore demandé, dès que plusieurs s'ouvrent : leur bloc les attend. */
  const askAhead = (together: readonly AggregatedAsk[]): readonly AggregatedAsk[] =>
    together.length < 2
      ? []
      : TOGETHER.filter((path) => together.every((one) => one.path !== path)).map((path) => {
          const { promise, resolve } = deferred<Block>();
          ahead.set(path, { block: promise, until: now() + AHEAD_MS });
          return { name: DOMAIN_OF_PATH[path] ?? path, path, resolve };
        });

  const read = (path: string): Promise<Block> | null => {
    const name = DOMAIN_OF_PATH[path];
    if (name === undefined) return null;
    const early = takeAhead(path);
    if (early !== null) return early;
    return new Promise((resolve) => {
      asked = [...asked, { name, path, resolve }];
      if (asked.length > 1) return;
      void gather().then(() => {
        const together = asked;
        asked = [];
        return serve([...together, ...askAhead(together)]);
      });
    });
  };

  return { source: deps.source, transport: rerouted(deps.transport, read, (path) => void ahead.delete(path)) };
}

/** Les dépendances des panneaux « Mon téléphone », partagées par l'onglet. */
export const myDeviceSettingsDeps = createMyDeviceSettingsDeps({ deps: apiDeps });
