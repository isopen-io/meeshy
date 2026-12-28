import { parsePersonProfileDecor, type PersonProfileDecor, type ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';
import { identityVersion as versionOfIdentity } from '@meeshy/shared/utils/person-identity';

import type { IdentityRef, KnownPeopleStore, ObservedPerson } from './known-people-store';

/**
 * **LES PERSONNES D'UNE CHARGE, ET LA LISTE RÉDUITE RÉSOLUE** (#23240, #23274).
 *
 * `observedPeople` lit, dans n'importe quelle charge décodée, chaque personne
 * ENTIÈRE qu'elle sert : un objet qui porte un `username` et un identifiant
 * (`userId`, sinon `id`). Le contour se lit sur la personne, sinon sur le
 * participant qui la porte (`participant.profileDecor` est celui de son
 * compte, `list-identity-refs.ts`). Une personne servie AVEC sa version est
 * complète : un contour absent est un contour retiré. Une personne réduite
 * (`{ id, identityVersion }`, sans `username`) n'est jamais une observation :
 * elle n'efface rien.
 *
 * `hydratedListRows` rend aux lignes de `GET /conversations` réduites
 * (capacité `identity-ref`) la forme entière, depuis le cache : toute surface
 * en aval lit la même charge qu'avant. Contrat de lecture (#23274) : au niveau
 * participant, `displayName`/`avatar` ABSENT vaut celui du compte, `null`
 * reste `null`.
 */

type Loose = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Loose => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const ringOf = (record: Loose): ServedProfileDecorItem | null => parsePersonProfileDecor(record['profileDecor'])?.avatarRing ?? null;

const MAX_DEPTH = 8;
const MAX_NODES = 40_000;

/**
 * Un PARTICIPANT servi à plat (`userId` à côté de son propre `id`) porte la version de son COMPTE, et parfois un nom ou
 * un avatar propres à la conversation : la passerelle le sert alors entier. Rangé tel quel sous cette version, ce nom
 * local s'afficherait partout ailleurs (#26651) ; seule l'empreinte dit si ce qui est servi est bien le compte.
 */
const carriesLocalIdentity = (record: Loose, version: string | null): boolean =>
  version !== null &&
  text(record['userId']) !== null &&
  version !==
    versionOfIdentity({
      username: text(record['username']),
      displayName: text(record['displayName']),
      avatar: text(record['avatar']),
      profileDecor: isRecord(record['profileDecor']) ? (record['profileDecor'] as PersonProfileDecor) : null,
    });

function personOf(record: Loose, carrierRing: ServedProfileDecorItem | null | undefined): ObservedPerson | null {
  const id = text(record['userId']) ?? text(record['id']);
  const username = text(record['username']);
  if (id === null || username === null) return null;
  if (carriesLocalIdentity(record, text(record['identityVersion']))) return { id, username };
  const identityVersion = text(record['identityVersion']);
  const ring = 'profileDecor' in record ? ringOf(record) : carrierRing;
  const complete = identityVersion !== null;
  return {
    id,
    username,
    ...('displayName' in record ? { displayName: text(record['displayName']) } : {}),
    ...('avatar' in record ? { avatar: text(record['avatar']) } : {}),
    ...(ring !== undefined && (ring !== null || complete) ? { ring } : complete ? { ring: null } : {}),
    ...(complete ? { identityVersion } : {}),
  };
}

export function observedPeople(value: unknown): readonly ObservedPerson[] {
  const found: ObservedPerson[] = [];
  let budget = MAX_NODES;
  const visit = (node: unknown, depth: number, carrierRing: ServedProfileDecorItem | null | undefined): void => {
    if (depth > MAX_DEPTH || budget <= 0) return;
    budget -= 1;
    if (Array.isArray(node)) {
      node.forEach((child) => visit(child, depth + 1, undefined));
      return;
    }
    if (!isRecord(node)) return;
    const person = personOf(node, carrierRing);
    if (person !== null) found.push(person);
    const childRing = isRecord(node['user']) ? ('profileDecor' in node ? ringOf(node) : undefined) : undefined;
    Object.entries(node).forEach(([key, child]) => {
      if (typeof child === 'object' && child !== null) visit(child, depth + 1, key === 'user' ? childRing : undefined);
    });
  };
  visit(value, 0, undefined);
  return found;
}

type ReducedPerson = Loose & { readonly identityVersion: string };

const isReduced = (value: unknown): value is ReducedPerson =>
  isRecord(value) && text(value['identityVersion']) !== null && !('username' in value);

/** Le COMPTE d'abord, comme `personOf` : l'`id` d'un auteur de message est celui de son participant, que `users.identities` ne connaît pas (#26643). */
const refOf = (person: Loose, fallbackId: unknown): IdentityRef | null => {
  const id = text(person['userId']) ?? text(person['id']) ?? text(fallbackId);
  const identityVersion = text(person['identityVersion']);
  return id === null || identityVersion === null ? null : { id, identityVersion };
};

type ListRowShape = { readonly participants?: unknown; readonly lastMessage?: unknown };

const participantsOf = (row: ListRowShape): readonly unknown[] => (Array.isArray(row.participants) ? row.participants : []);
const senderOf = (row: ListRowShape): unknown => (isRecord(row.lastMessage) ? row.lastMessage['sender'] : undefined);

function rowRefs(row: ListRowShape): readonly IdentityRef[] {
  const accounts = participantsOf(row).flatMap((participant) => {
    if (!isRecord(participant) || !isReduced(participant['user'])) return [];
    const ref = refOf(participant['user'], participant['userId']);
    return ref === null ? [] : [ref];
  });
  const sender = senderOf(row);
  const senderRef = isReduced(sender) ? refOf(sender, undefined) : null;
  return senderRef === null ? accounts : [...accounts, senderRef];
}

/** Les personnes réduites d'une page de `GET /conversations` : comptes des participants et auteur du dernier message. */
export function identityRefsOfListRows(rows: readonly ListRowShape[]): readonly IdentityRef[] {
  return rows.flatMap(rowRefs);
}

type Lookup = Pick<KnownPeopleStore, 'person'>;

const resolvedEntry = (lookup: Lookup, ref: IdentityRef | null) => {
  if (ref === null) return null;
  const entry = lookup.person(ref.id);
  return entry !== null && entry.identityVersion === ref.identityVersion ? entry : null;
};

const decorOf = (ring: ServedProfileDecorItem | null) => (ring === null ? {} : { profileDecor: { avatarRing: ring } });

function hydratedParticipant(participant: unknown, lookup: Lookup, unresolved: string[]): unknown {
  if (!isRecord(participant) || !isReduced(participant['user'])) return participant;
  const account = participant['user'];
  const ref = refOf(account, participant['userId']);
  const entry = resolvedEntry(lookup, ref);
  if (entry === null) {
    if (ref !== null) unresolved.push(ref.id);
    return participant;
  }
  const { profileDecor: _ignored, ...rest } = participant;
  return {
    ...rest,
    displayName: 'displayName' in participant ? participant['displayName'] : entry.displayName,
    avatar: 'avatar' in participant ? participant['avatar'] : entry.avatar,
    ...decorOf(entry.ring),
    user: { ...account, username: entry.username, displayName: entry.displayName, avatar: entry.avatar },
  };
}

function hydratedSender(sender: unknown, lookup: Lookup, unresolved: string[]): unknown {
  if (!isReduced(sender)) return sender;
  const ref = refOf(sender, undefined);
  const entry = resolvedEntry(lookup, ref);
  if (entry === null) {
    if (ref !== null) unresolved.push(ref.id);
    return sender;
  }
  return { ...sender, username: entry.username, displayName: entry.displayName, avatar: entry.avatar, ...decorOf(entry.ring) };
}

/**
 * Les lignes réduites rendues entières depuis le cache. `unresolved` nomme les
 * personnes que le cache n'a pas dans leur version : la ligne les garde
 * réduites, et l'appelant relit la page sans la capacité plutôt que de les
 * dessiner sans nom.
 */
export function hydratedListRows<R extends ListRowShape>(rows: readonly R[], lookup: Lookup): { readonly rows: readonly R[]; readonly unresolved: readonly string[] } {
  const unresolved: string[] = [];
  const hydrated = rows.map((row) => {
    if (rowRefs(row).length === 0) return row;
    const sender = senderOf(row);
    return {
      ...row,
      ...(Array.isArray(row.participants) ? { participants: row.participants.map((participant) => hydratedParticipant(participant, lookup, unresolved)) } : {}),
      ...(isReduced(sender) && isRecord(row.lastMessage) ? { lastMessage: { ...row.lastMessage, sender: hydratedSender(sender, lookup, unresolved) } } : {}),
    } as R;
  });
  return { rows: hydrated, unresolved: [...new Set(unresolved)] };
}

const MAX_SURFACE_DEPTH = 16;

const childrenOf = (node: unknown): readonly unknown[] => (Array.isArray(node) ? node : isRecord(node) ? Object.values(node) : []);

/**
 * Les personnes réduites d'une page de messages, de fil ou de commentaires (#26651) : la passerelle réduit à n'importe
 * quelle profondeur (auteur, expéditeur cité, commentaire en aperçu), avec la même clé qu'ici — `userId`, sinon `id`.
 */
export function identityRefsIn(value: unknown, depth = 0): readonly IdentityRef[] {
  if (depth > MAX_SURFACE_DEPTH) return [];
  const own = isReduced(value) ? refOf(value, undefined) : null;
  const nested = childrenOf(value).flatMap((child) => identityRefsIn(child, depth + 1));
  return own === null ? nested : [own, ...nested];
}

const hydratedNode = (node: unknown, lookup: Lookup, unresolved: string[], depth: number): unknown => {
  if (depth > MAX_SURFACE_DEPTH) return node;
  if (Array.isArray(node)) {
    const items = node.map((item) => hydratedNode(item, lookup, unresolved, depth + 1));
    return items.some((item, index) => item !== node[index]) ? items : node;
  }
  if (!isRecord(node)) return node;
  const whole = hydratedSender(node, lookup, unresolved) as Loose;
  const entries = Object.entries(whole).map(([key, child]) => [key, hydratedNode(child, lookup, unresolved, depth + 1)] as const);
  return entries.some(([key, child]) => child !== whole[key]) ? Object.fromEntries(entries) : whole;
};

/** La même page, ses personnes réduites rendues entières ; ce qui n'en porte aucune garde son identité. */
export function hydratedPeople<T>(value: T, lookup: Lookup): { readonly value: T; readonly unresolved: readonly string[] } {
  const unresolved: string[] = [];
  const hydrated = hydratedNode(value, lookup, unresolved, 0) as T;
  return { value: hydrated, unresolved: [...new Set(unresolved)] };
}
