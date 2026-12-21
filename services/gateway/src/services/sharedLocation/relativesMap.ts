/**
 * LA CARTE DE TOUS MES PROCHES EN UN APPEL (#19202) — la composition de
 * `GET /relations/locations?include=blood,ended`.
 *
 * - `items` : les partages temporaires en cours, exactement comme avant ;
 * - `blood` : le dernier point de chaque Sang qui me consent l'historique (`bloodLocationMap.ts`),
 *   seulement si `include` le demande ET que le drapeau de la position du Sang m'admet — sinon le
 *   champ n'existe pas, et rien n'est lu. Un Sang qui partage EN DIRECT (présent dans `items`) n'y
 *   sort pas une seconde fois : une personne = un repère, le partage en cours l'emporte (#24047) ;
 * - `ended` : les partages qui me visaient, terminés depuis moins d'un jour, sans position — moins
 *   ceux dont la personne est déjà sur la carte ;
 * - `known` : la dernière position connue que « Tu es où ? » m'a laissée de chaque ami (#23174), avec
 *   sa date — moins ceux qui sont déjà sur la carte. Une lecture qui échoue OMET le champ : la carte
 *   reste servie, sans rien affirmer ;
 * - `forgotten` : les oublis des sept derniers jours (#24979) — qui et quand, aucune position. Ils
 *   ne retirent rien de la carte servie : le client ne les applique qu'à ce qu'il GARDE.
 *
 * L'emprise filtre les points Sang sur la position servie, comme les partages. Sans `include`, la
 * réponse est celle qu'un ancien client lisait.
 */
import type { LocationKnownItem } from '@meeshy/shared/types/location-ask';
import type {
  SharedLocationBloodItem,
  SharedLocationEndedItem,
  SharedLocationForgottenEventData,
  SharedLocationSnapshot,
  SharedLocationSnapshotIncludes,
} from '@meeshy/shared/types/shared-location';
import { withinBbox, type SharedLocationBbox } from './sharedLocationRelay';

export type RelativesMapSources = {
  readonly snapshot: () => Promise<SharedLocationSnapshot>;
  readonly blood: () => Promise<readonly SharedLocationBloodItem[]>;
  readonly ended: () => Promise<readonly SharedLocationEndedItem[]>;
  /** Absent chez un appelant antérieur : `include=known` n'ajoute alors rien. */
  readonly known?: () => Promise<readonly LocationKnownItem[]>;
  /** Absent chez un appelant antérieur : `include=forgotten` n'ajoute alors rien. */
  readonly forgotten?: () => Promise<readonly SharedLocationForgottenEventData[]>;
  /** Le drapeau de la position du Sang pour le LECTEUR (`bloodLocationEnabledFor`). */
  readonly bloodEnabled: boolean;
};

export async function composeRelativesMap(
  sources: RelativesMapSources,
  options: { readonly bbox?: SharedLocationBbox; readonly include: SharedLocationSnapshotIncludes },
): Promise<SharedLocationSnapshot> {
  const withBlood = options.include.blood && sources.bloodEnabled;
  const readKnown = options.include.known ? sources.known : undefined;
  const readForgotten = options.include.forgotten ? sources.forgotten : undefined;
  const [snapshot, blood, ended, known, forgotten] = await Promise.all([
    sources.snapshot(),
    withBlood ? sources.blood() : Promise.resolve(null),
    options.include.ended ? sources.ended() : Promise.resolve(null),
    readKnown ? readKnown().catch(() => null) : Promise.resolve(null),
    readForgotten ? readForgotten().catch(() => null) : Promise.resolve(null),
  ]);
  const sharingExact = new Set(snapshot.items.filter((item) => item.precision === 'exact').map((item) => item.userId));
  const shownBlood = blood?.filter((point) => !sharingExact.has(point.userId) && withinBbox(point, options.bbox)) ?? null;
  const onMap = new Set([...snapshot.items.map((item) => item.userId), ...(blood ?? []).map((point) => point.userId)]);
  return {
    items: snapshot.items,
    ...(shownBlood === null ? {} : { blood: shownBlood }),
    ...(ended === null ? {} : { ended: ended.filter((entry) => !onMap.has(entry.userId)) }),
    ...(known === null ? {} : { known: known.filter((point) => !onMap.has(point.userId) && withinBbox(point, options.bbox)) }),
    ...(forgotten === null ? {} : { forgotten }),
  };
}
