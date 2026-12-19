import * as relationsEndpoints from '@meeshy/shared/api/endpoints/relations';
import { RELATION_RITUAL_SHARES, relationPersonSettingsUpdateSchema, type RelationRitualShare } from '@meeshy/shared/types/relation-person-settings';

import type { DataSource } from '@/lib/api/config';
import type { ApiResult, HttpTransport } from '@/lib/api/http';

/**
 * **LES PRÉFÉRENCES DE RÉCEPTION PAR PERSONNE** — `GET|PUT
 * /relations/:userId/settings` (`packages/shared/types/relation-person-settings.ts`).
 *
 * Une seule lecture sert toute la fiche d'un lien : le Bring (#13936) et le
 * talkie (#16638) et les invitations « ensemble » (#17023) sont des champs du même objet, actifs par défaut, que JE
 * coupe pour une personne ; la catégorie de mon écoute (#16831) est un ACCORD,
 * refusé par défaut, que je donne ou retire. L'écriture est PARTIELLE et
 * STRICTE (un champ à la fois, jamais un champ inconnu) ; la réponse rend
 * l'objet entier.
 *
 * Les quatre partages du rituel (#16864) voyagent dans le même objet : refusés par
 * défaut, ils s'accordent hors rituel entre deux comptes de l'équipe seulement (le
 * serveur juge la paire) et se retirent toujours.
 *
 * Décodé à la main, TOLÉRANT : un champ absent ou illisible se lit à sa valeur
 * par défaut côté serveur — « non coupé », « non accordé ».
 *
 * `newsNotify` (#19434, #23368) n'a PAS de valeur par défaut côté client : c'est
 * l'état EFFECTIF que la passerelle calcule (mon exception, sinon le cran par
 * cercle). Absent d'un serveur antérieur, il se lit `null` et la fiche ne montre
 * pas l'interrupteur — rien n'est promis que le serveur ne tient pas.
 */

export type PersonSettingsDeps = { readonly source: DataSource; readonly transport: HttpTransport };

export const RECEPTION_BLOCKS = ['bringBlocked', 'talkieBlocked', 'togetherBlocked', 'listeningCategoryShared'] as const;
export type ReceptionBlock = (typeof RECEPTION_BLOCKS)[number];

export const TEAM_SHARES = RELATION_RITUAL_SHARES;
export type TeamShare = RelationRitualShare;

/**
 * Les partages que le contrat de `PUT` ACCEPTE d'accorder (`true`) : ceux-là seuls
 * s'offrent. Un contrat qui ne tient que le retrait (`false`) n'en offre aucun — un
 * interrupteur dont chaque accord reviendrait en 400 serait un contrôle sans effet.
 */
export const GRANTABLE_TEAM_SHARES: readonly TeamShare[] = TEAM_SHARES.filter(
  (share) => relationPersonSettingsUpdateSchema.safeParse({ [share]: true }).success,
);

export type PersonSettingField = ReceptionBlock | TeamShare;

export type ReceptionSettings = Readonly<Record<PersonSettingField, boolean>> & { readonly newsNotify: boolean | null };

const FIELDS: readonly PersonSettingField[] = [...RECEPTION_BLOCKS, ...TEAM_SHARES];

const OPEN: ReceptionSettings = { ...decodeFields(null), newsNotify: null };

const objectOf = (raw: unknown): Readonly<Record<string, unknown>> | null =>
  typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Readonly<Record<string, unknown>>) : null;

function decodeFields(wire: Readonly<Record<string, unknown>> | null): Readonly<Record<PersonSettingField, boolean>> {
  return Object.fromEntries(FIELDS.map((field) => [field, wire?.[field] === true])) as Readonly<Record<PersonSettingField, boolean>>;
}

export function decodeReceptionSettings(raw: unknown): ReceptionSettings {
  const wire = objectOf(raw);
  const news = wire?.['newsNotify'];
  return { ...decodeFields(wire), newsNotify: typeof news === 'boolean' ? news : null };
}

export { personSettingsQueryKey } from '@/lib/api/realtime-catch-up-keys';

export async function loadReceptionSettings(deps: PersonSettingsDeps, userId: string, signal?: AbortSignal): Promise<ApiResult<ReceptionSettings>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: OPEN };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: relationsEndpoints.byUserIdSettings(userId), ...(signal === undefined ? {} : { signal }) });
  return result.ok ? { ok: true, data: decodeReceptionSettings(result.data) } : result;
}

export async function setPersonSetting(deps: PersonSettingsDeps, userId: string, field: PersonSettingField, value: boolean): Promise<ApiResult<ReceptionSettings>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: false, status: 0, error: 'Indisponible en démonstration' };
  const result = await deps.transport.request<unknown>({ method: 'PUT', path: relationsEndpoints.byUserIdSettings(userId), body: { [field]: value } });
  return result.ok ? { ok: true, data: decodeReceptionSettings(result.data) } : result;
}

/** « Notifications de ses nouveautés » : l'écriture ne porte que ce champ ; la réponse rend la fiche entière. */
export async function setNewsNotify(deps: PersonSettingsDeps, userId: string, notify: boolean): Promise<ApiResult<ReceptionSettings>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: false, status: 0, error: 'Indisponible en démonstration' };
  const result = await deps.transport.request<unknown>({ method: 'PUT', path: relationsEndpoints.byUserIdSettings(userId), body: { newsNotify: notify } });
  return result.ok ? { ok: true, data: decodeReceptionSettings(result.data) } : result;
}
