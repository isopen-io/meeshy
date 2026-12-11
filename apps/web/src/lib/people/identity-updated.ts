import type { QueryClient } from '@tanstack/react-query';

import { repaintProfile } from '@/lib/api/my-portrait';
import type { IdentityResolver } from '@/lib/api/person-identities';

import type { IdentityRef, KnownPeopleStore } from './known-people-store';

/**
 * **UNE IDENTITÉ QUI CHANGE ATTEINT LES LISTES DÉJÀ EN CACHE** (#23311, suite
 * de #23310 ; miroir d'`InterlocutorIdentityRelay` iOS).
 *
 * Le delta de liste du web se règle sur `Conversation.updatedAt`
 * (`conversations-delta.ts`) : une conversation dont SEULE l'identité d'un
 * participant change n'y est jamais resservie. `user:identity-updated` porte
 * `{ userId, identityVersion }` et RIEN d'autre — le client compare la version
 * à celle qu'il garde et ne relit que si elle diffère.
 *
 * **Ce que ce lecteur repeint, et ce qu'il ne repeint pas.** Il écrit le
 * CONTOUR et la PHOTO ; il ne touche pas au NOM, et c'est une décision mesurée,
 * pas un oubli :
 *
 * - le contour n'a **aucun autre porteur** sur le fil. `PUT /me/profile-decor`
 *   n'annonce que cet événement ; `user:updated` (#8889) ne porte que nom et
 *   photo. C'est le défaut exact qu'a constaté #23310 ;
 * - le nom voyage en GROUPE (`displayName`, `firstName`, `lastName`,
 *   `username` — règle d'`UserUpdatedEventData`) et `GET /users/identities` ne
 *   sert ni prénom ni nom. Les passer à `null` les EFFACERAIT du cache, pour
 *   une route qui ne les a jamais lus ; le nom reste donc l'affaire de
 *   `user:updated`, qui part au même instant pour un renommage.
 *
 * **La voie du RETOUR EN LIGNE n'a rien à ajouter ici, et c'est structurel.**
 * Sous la capacité `identity-ref` (#23274, annoncée par défaut), chaque lecture
 * de liste — page ET delta — sert les personnes RÉDUITES à `{ id,
 * identityVersion }`, donc confronte la version servie à celle du cache et
 * relit ce qui diffère. La relecture bornée que le moteur iOS doit programmer
 * est ici PAYÉE PAR LA LECTURE elle-même. Capacité coupée
 * (`VITE_IDENTITY_REF=off`) : la relecture complète de la liste
 * (`FULL_RECONCILE_INTERVAL_MS`, 15 min) la rattrape.
 */

type Plain = Readonly<Record<string, unknown>>;

const isPlain = (value: unknown): value is Plain => typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

/** La référence portée par `user:identity-updated` ; `null` sur toute charge qui ne la nomme pas entière. */
export function identityRefOfUserIdentityUpdated(payload: unknown): IdentityRef | null {
  if (!isPlain(payload)) return null;
  const id = text(payload['userId']);
  const identityVersion = text(payload['identityVersion']);
  return id === null || identityVersion === null ? null : { id, identityVersion };
}

export type IdentityUpdatedDeps = {
  readonly queryClient: QueryClient;
  readonly store: KnownPeopleStore;
  readonly resolver: IdentityResolver;
};

/**
 * `true` quand une identité NEUVE a été servie et repeinte. `false` dès que
 * rien n'est à faire — charge illisible, version DÉJÀ connue (le cas nominal
 * d'un second appareil), route d'identités en échec (`429`, `503`, réseau) : le
 * cache reste tel quel et la surface continue de dessiner ce qu'elle
 * connaissait. Un échec n'est jamais rejoué ici.
 */
export async function applyUserIdentityUpdated(deps: IdentityUpdatedDeps, payload: unknown): Promise<boolean> {
  const ref = identityRefOfUserIdentityUpdated(payload);
  if (ref === null) return false;
  if (deps.store.idsNeedingIdentity([ref]).length === 0) return false;
  if ((await deps.resolver.resolve([ref])) !== null) return false;
  const entry = deps.store.person(ref.id);
  if (entry === null || entry.identityVersion !== ref.identityVersion) return false;
  repaintProfile(deps.queryClient, { userId: ref.id, avatar: entry.avatar, ring: entry.ring });
  return true;
}
