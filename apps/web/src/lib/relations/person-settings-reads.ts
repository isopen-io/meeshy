import * as relationsEndpoints from '@meeshy/shared/api/endpoints/relations';
import { RELATION_SETTINGS_DOMAINS } from '@meeshy/shared/types/grouped-settings';

import { createAggregateServer, recordOf, rerouted, type AggregatedAsk, type Block } from '@/lib/api/aggregated-reads';
import type { DataSource } from '@/lib/api/config';
import { apiDeps } from '@/lib/api/deps';
import type { HttpTransport } from '@/lib/api/http';

/**
 * **CE QUE JE RÈGLE POUR UNE PERSONNE, EN UNE RÉPONSE** (#26646) — la fiche d'un Sang ouvre onze rangées qui lisaient
 * chacune leur route ; les détails de sa conversation, neuf. Ouvertes ensemble, elles partagent `GET
 * /relations/:userId/settings?include=…`, dont chaque bloc est la donnée de leur route unitaire. Le modèle est
 * `my-device-settings.ts` (l'écran Moi) ; la règle est celle de `PersonSettingsReader` (iOS, Android).
 *
 * - **La même adresse sert les réglages de base** (Bring, talkie, nouveautés, partages du rituel) avec ou sans blocs :
 *   demandés en même temps, ils arrivent avec eux.
 * - **Un bloc absent n'est pas « éteint »** : absent, nul ou illisible, sa route est relue, et elle seule. Si elle échoue
 *   aussi, l'erreur remonte et l'interrupteur ne se montre pas.
 * - **Une passerelle plus ancienne ignore `include`** et répond 200 SANS `domains` : ses réglages de base servent, chaque
 *   domaine lit sa route, et la question n'est plus posée jusqu'à la fin de l'onglet.
 * - **La lecture commune en 500, ou refusée pour cette personne** (400, 403, 404), laisse les routes unitaires répondre,
 *   cette fois seulement. Réseau coupé, session refusée, limite atteinte ou délai dépassé, l'erreur va à toutes les
 *   rangées, qui rejouent (`query-retry.ts`) puis ne se montrent pas : jamais « éteint ». C'est la règle d'iOS et
 *   d'Android, pour ne pas ajouter onze lectures à une passerelle qui peine. Elle a un prix : un seul bloc lent, ou une
 *   limite propre à cette adresse, prive toutes les rangées, là où chaque route aurait répondu pour la sienne.
 *
 * Rien n'est gardé entre deux ouvertures : une écriture, un évènement ou un retour sur l'onglet relisent toujours.
 */

type SettingsDeps = { readonly source: DataSource; readonly transport: HttpTransport };

/** Les réglages de base, servis par l'adresse elle-même : ils ne se nomment pas dans `include`. */
const BASE = 'person';

const SETTINGS_PATH = new RegExp(`^(${relationsEndpoints.root}/[^/]+)/(?:([^/]+)/)?settings$`, 'u');
const DOMAINS: ReadonlySet<string> = new Set(RELATION_SETTINGS_DOMAINS);

type Asked = { readonly person: string; readonly name: string };

/** De qui et de quoi parle cette route, ou `null` si ce n'est pas un réglage que je pose pour quelqu'un. */
function askedAt(path: string): Asked | null {
  const [, person, domain] = SETTINGS_PATH.exec(path) ?? [];
  if (person === undefined) return null;
  if (domain === undefined) return { person, name: BASE };
  return DOMAINS.has(domain) ? { person, name: domain } : null;
}

const groupedPath = (names: readonly string[], [first]: readonly AggregatedAsk[]): string =>
  `${askedAt(first?.path ?? '')?.person ?? relationsEndpoints.root}/settings?include=${names.filter((name) => name !== BASE).join(',')}`;

const domainsOf = (data: unknown) => recordOf(recordOf(data)?.domains);

const readableBlocks = (data: unknown): Readonly<Record<string, unknown>> =>
  Object.fromEntries(Object.entries({ ...domainsOf(data), [BASE]: data }).filter(([, block]) => recordOf(block) !== null));

/** Les rangées d'une fiche se montrent ensemble : l'instant de les laisser toutes demander. */
const GATHER_MS = 50;

export function createPersonSettingsDeps({
  deps,
  gather = () => new Promise((resolve) => setTimeout(resolve, GATHER_MS)),
}: {
  readonly deps: SettingsDeps;
  readonly gather?: () => Promise<void>;
}): SettingsDeps {
  const { transport } = deps;
  const serve = createAggregateServer({
    transport,
    aggregatePath: groupedPath,
    blocksOf: readableBlocks,
    isGrouped: (data) => domainsOf(data) !== null,
    insists: (_name, { status }) => status === 500,
  });
  const reader = (): string | null => transport.identity?.() ?? null;
  /** Une fiche par personne et par compte : ce qu'elle demande tant qu'elle s'ouvre. */
  const opening = new Map<string, readonly AggregatedAsk[]>();

  const open = async (sheet: string, owner: string | null): Promise<void> => {
    await gather();
    const asked = opening.get(sheet) ?? [];
    opening.delete(sheet);
    /* Le compte a changé pendant l'attente : comme le transport, on ne répond plus à celui qui est parti. */
    if (reader() === owner) await serve(asked);
  };

  const read = (path: string): Promise<Block> | null => {
    const asked = askedAt(path);
    if (asked === null) return null;
    const owner = reader();
    const sheet = `${owner ?? ''} ${asked.person}`;
    return new Promise((resolve) => {
      const already = opening.get(sheet);
      opening.set(sheet, [...(already ?? []), { name: asked.name, path, resolve }]);
      if (already === undefined) void open(sheet, owner);
    });
  };

  return { source: deps.source, transport: rerouted(transport, read) };
}

const held = new WeakMap<SettingsDeps, SettingsDeps>();

/** Les lectures groupées de ces dépendances, les mêmes d'une ouverture à l'autre : ce qu'on sait de la passerelle se retient. */
export function personSettingsDepsOf(deps: SettingsDeps): SettingsDeps {
  const known = held.get(deps);
  if (known !== undefined) return known;
  const created = createPersonSettingsDeps({ deps });
  held.set(deps, created);
  return created;
}

/** Les dépendances des rangées d'une fiche, partagées par l'onglet. */
export const personSettingsDeps = personSettingsDepsOf(apiDeps);
